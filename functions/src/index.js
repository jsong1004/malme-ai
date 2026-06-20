/**
 * 말메 AI — Cloud Functions 진입점
 *
 * region: asia-northeast3 (서울)
 * runtime: Node 20 / CommonJS
 *
 * ──────────────────────────────────────────────────────────
 * 내보내는 함수:
 *   processMemo  — 콜러블 함수 (onCall v2)
 *                  오디오 전사 → AI 정리 → 사용량 기록
 * ──────────────────────────────────────────────────────────
 */

'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret }       = require('firebase-functions/params');
const admin                  = require('firebase-admin');

// ──────────────────────────────────────────────────────────
// Firebase Admin 초기화 (Cloud Functions 환경에서는 자동 인증)
// ──────────────────────────────────────────────────────────
admin.initializeApp();

const db      = admin.firestore();
const storage = admin.storage();

// ──────────────────────────────────────────────────────────
// Secret 선언
// 배포 전: firebase functions:secrets:set OPENROUTER_API_KEY
// ──────────────────────────────────────────────────────────
const openrouterApiKey = defineSecret('OPENROUTER_API_KEY');

// ──────────────────────────────────────────────────────────
// 상수
// ──────────────────────────────────────────────────────────

/** 무료 플랜 월별 AI 처리 한도 */
const FREE_MONTHLY_LIMIT = 30;

/** OpenRouter 엔드포인트 */
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

/** 앱 정보 (HTTP 헤더용) — 비ASCII 문자 없이 ASCII만 사용 */
const APP_URL  = 'https://malme.ai';
const APP_NAME = 'malme-ai'; // X-Title: 비ASCII 방지 — encodeURIComponent 적용

/** 폴백 모델 체인 */
const BASE_MODEL = 'google/gemini-2.5-flash';
const FALLBACK_1 = 'google/gemini-2.5-pro';
const FALLBACK_2 = 'openai/gpt-4o-audio-preview';

/** 타임아웃 (ms) */
const TRANSCRIBE_TIMEOUT_MS = 60_000; // 전사: 60초
const SUMMARIZE_TIMEOUT_MS  = 45_000; // 정리: 45초

/**
 * 현재 UTC 기준 'YYYY-MM' 문자열 반환.
 * Firestore aiUsage.period 비교에 사용.
 */
function currentPeriod() {
  return new Date().toISOString().slice(0, 7); // "2026-06"
}

// ──────────────────────────────────────────────────────────
// 내부 헬퍼: AbortController 기반 fetch with timeout
// Node 20에는 fetch가 내장되어 있습니다.
// ──────────────────────────────────────────────────────────

/**
 * @param {string} url
 * @param {RequestInit} options
 * @param {number} timeoutMs
 * @returns {Promise<Response>}
 */
async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return response;
  } finally {
    clearTimeout(timerId);
  }
}

// ──────────────────────────────────────────────────────────
// 내부 헬퍼: OpenRouter 공통 헤더 생성
// X-Title은 비ASCII 문자를 방지하기 위해 encodeURIComponent 처리.
// (클라이언트에서 한글 X-Title이 "non ISO-8859-1 code point" 에러를 냈던 이슈와 동일)
// ──────────────────────────────────────────────────────────

/**
 * @param {string} apiKey
 * @returns {Record<string, string>}
 */
function buildHeaders(apiKey) {
  return {
    'Authorization': `Bearer ${apiKey}`,
    'HTTP-Referer': APP_URL,
    'X-Title': encodeURIComponent(APP_NAME),
    'Content-Type': 'application/json',
  };
}

// ──────────────────────────────────────────────────────────
// 내부 헬퍼: 오디오 content 배열 생성 (모델별 분기)
// Gemini 계열과 gpt-4o-audio-preview 모두 input_audio 타입 사용.
// OpenRouter가 Gemini 라우팅 시 inline_data로 변환합니다.
// ──────────────────────────────────────────────────────────

/**
 * @param {string} base64Data  순수 base64 (data URL prefix 없음)
 * @param {string} mimeType    'audio/webm' | 'audio/mp4' 등
 * @param {string} model       사용 모델 ID
 * @returns {Array}            OpenRouter messages[].content 배열
 */
function buildAudioContent(base64Data, mimeType, model) {
  // mimeType에서 포맷 문자열 추출 ("audio/webm" → "webm")
  const format = mimeType.split('/')[1]?.split(';')[0] ?? 'webm';

  const isGpt4oAudio = model.includes('gpt-4o-audio');

  if (isGpt4oAudio) {
    return [
      {
        type: 'input_audio',
        input_audio: {
          data: base64Data,
          format: format === 'mp4' ? 'mp4' : 'webm',
        },
      },
      {
        type: 'text',
        text: [
          '다음 오디오를 한국어로 전사해주세요.',
          '구어체 그대로 출력하되, 맞춤법과 띄어쓰기는 올바르게 교정해주세요.',
          '전사 텍스트만 출력하고, 다른 설명이나 메타 정보는 포함하지 마세요.',
        ].join(' '),
      },
    ];
  }

  // Gemini 계열 (flash / pro)
  return [
    {
      type: 'input_audio',
      input_audio: {
        data: base64Data,
        format: format,
      },
    },
    {
      type: 'text',
      text: [
        '다음 오디오를 한국어로 전사해주세요.',
        '구어체 그대로 출력하되, 맞춤법과 띄어쓰기는 올바르게 교정해주세요.',
        '전사 텍스트만 출력하고, 다른 설명이나 메타 정보는 포함하지 마세요.',
      ].join(' '),
    },
  ];
}

// ──────────────────────────────────────────────────────────
// 내부 헬퍼: OpenRouter 단일 모델 호출
// ──────────────────────────────────────────────────────────

/**
 * OpenRouter chat completions를 단일 모델로 호출합니다.
 * HTTP 에러, 응답 내 에러, 빈 응답 모두 Error로 throw합니다.
 *
 * @param {string} model
 * @param {Array}  messages
 * @param {number} timeoutMs
 * @param {string} apiKey
 * @param {object} [extraBody]  response_format 등 추가 파라미터
 * @returns {Promise<string>}   choices[0].message.content
 */
async function callOpenRouter(model, messages, timeoutMs, apiKey, extraBody) {
  const body = JSON.stringify({
    model,
    messages,
    ...(extraBody || {}),
  });

  let response;
  try {
    response = await fetchWithTimeout(
      OPENROUTER_ENDPOINT,
      { method: 'POST', headers: buildHeaders(apiKey), body },
      timeoutMs
    );
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`[${model}] 타임아웃 (${timeoutMs / 1000}초 초과)`);
    }
    throw new Error(`[${model}] 네트워크 에러: ${err.message}`);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const errJson = await response.json();
      detail = errJson?.error?.message ?? JSON.stringify(errJson);
    } catch (_) {
      detail = await response.text().catch(() => '');
    }
    throw new Error(`[${model}] HTTP ${response.status}: ${detail}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error(`[${model}] 응답 JSON 파싱 실패: ${err.message}`);
  }

  // OpenRouter가 200 OK로 에러를 반환하는 경우
  if (data && data.error) {
    throw new Error(`[${model}] API 에러: ${data.error.message ?? JSON.stringify(data.error)}`);
  }

  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) {
    throw new Error(`[${model}] 빈 응답 (choices[0].message.content 없음)`);
  }

  return content;
}

// ──────────────────────────────────────────────────────────
// 내부 헬퍼: 폴백 체인 호출
// BASE_MODEL → FALLBACK_1 → FALLBACK_2 순으로 재시도합니다.
// ──────────────────────────────────────────────────────────

/**
 * @param {(model: string) => Promise<string>} callFn
 * @returns {Promise<string>}
 */
async function callWithFallback(callFn) {
  const models = [BASE_MODEL, FALLBACK_1, FALLBACK_2];
  const errors = [];

  for (const model of models) {
    try {
      const result = await callFn(model);
      if (model !== BASE_MODEL) {
        console.info(`[processMemo] 폴백 성공: ${model}`);
      }
      return result;
    } catch (err) {
      console.warn(`[processMemo] 모델 실패 (${model}): ${err.message}`);
      errors.push(`${model}: ${err.message}`);
    }
  }

  throw new Error(`모든 AI 모델 호출에 실패했습니다.\n${errors.join('\n')}`);
}

// ──────────────────────────────────────────────────────────
// 내부 헬퍼: 방어적 JSON 파싱
// 코드펜스(```json ... ```) 포함 케이스도 처리합니다.
// ──────────────────────────────────────────────────────────

/**
 * @param {string} raw  LLM이 반환한 raw 문자열
 * @returns {object | null}  파싱 성공 시 객체, 실패 시 null
 */
function safeParseJson(raw) {
  if (!raw || typeof raw !== 'string') return null;

  // 1차 시도: 그대로 파싱
  try {
    return JSON.parse(raw.trim());
  } catch (_) {
    // 무시하고 코드펜스 제거 후 재시도
  }

  // 2차 시도: 코드펜스 제거
  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch (_) {
      // 무시
    }
  }

  // 3차 시도: 첫 번째 { ~ 마지막 } 사이만 추출
  const braceStart = raw.indexOf('{');
  const braceEnd   = raw.lastIndexOf('}');
  if (braceStart !== -1 && braceEnd !== -1 && braceEnd > braceStart) {
    try {
      return JSON.parse(raw.slice(braceStart, braceEnd + 1));
    } catch (_) {
      // 무시
    }
  }

  return null;
}

// ──────────────────────────────────────────────────────────
// 헬퍼: Cloud Storage에서 오디오 로드
// ──────────────────────────────────────────────────────────

/**
 * Cloud Storage에서 오디오 파일을 읽어 base64로 인코딩합니다.
 *
 * @param {string} audioPath  "users/{uid}/memos/{filename}" 형식의 Storage 경로
 * @param {string} mimeType   클라이언트가 전달한 mimeType (메타데이터 폴백용)
 * @returns {Promise<{ base64Data: string, mimeType: string }>}
 */
async function loadAudioFromStorage(audioPath, mimeType) {
  const bucket = storage.bucket(); // 기본 버킷: malme-ai-js-74157.firebasestorage.app
  const file   = bucket.file(audioPath);

  let buffer;
  try {
    const [downloaded] = await file.download();
    buffer = downloaded;
  } catch (err) {
    console.error('[loadAudioFromStorage] 파일 다운로드 실패:', err);
    throw new HttpsError(
      'internal',
      `Storage 파일 다운로드 실패: ${err.message}`
    );
  }

  // contentType은 클라이언트 전달 mimeType 우선, 없으면 Storage 메타데이터에서 읽기
  let resolvedMimeType = mimeType;
  if (!resolvedMimeType) {
    try {
      const [metadata] = await file.getMetadata();
      resolvedMimeType = metadata.contentType || 'audio/webm';
    } catch (_) {
      resolvedMimeType = 'audio/webm';
    }
  }

  return {
    base64Data: buffer.toString('base64'),
    mimeType: resolvedMimeType,
  };
}

// ──────────────────────────────────────────────────────────
// 헬퍼: OpenRouter 전사 호출 (STT)
// ──────────────────────────────────────────────────────────

/**
 * 오디오를 OpenRouter로 전사합니다.
 * 폴백 체인: google/gemini-2.5-flash → google/gemini-2.5-pro → openai/gpt-4o-audio-preview
 *
 * @param {{ base64Data: string, mimeType: string, apiKey: string }} params
 * @returns {Promise<string>}  전사 + 맞춤법 교정 텍스트
 */
async function transcribeAudio({ base64Data, mimeType, apiKey }) {
  const content = await callWithFallback(async (model) => {
    const messages = [
      {
        role: 'user',
        content: buildAudioContent(base64Data, mimeType, model),
      },
    ];

    const raw = await callOpenRouter(model, messages, TRANSCRIBE_TIMEOUT_MS, apiKey);
    const trimmed = raw.trim();

    if (!trimmed) {
      throw new Error(`[${model}] 전사 결과가 비어 있습니다.`);
    }

    return trimmed;
  });

  return content;
}

// ──────────────────────────────────────────────────────────
// 헬퍼: OpenRouter 정리 호출 (제목/요약/본문/태그)
// ──────────────────────────────────────────────────────────

/**
 * 전사 텍스트를 AI로 정리합니다.
 * 폴백 체인 동일 적용.
 *
 * @param {{ transcript: string, apiKey: string }} params
 * @returns {Promise<{ title: string, summary: string, body: string, tags: string[] }>}
 */
async function summarizeMemo({ transcript, apiKey }) {
  if (!transcript || !transcript.trim()) {
    throw new HttpsError('invalid-argument', '전사 텍스트가 비어 있어 AI 정리를 수행할 수 없습니다.');
  }

  // 30초 미만 기준 글자 수: 한국어 평균 발화 속도 약 5~6자/초 → 180자 이하를 '짧은 메모'로 판단
  const isShortMemo = transcript.trim().length < 180;

  const systemPrompt = `당신은 음성 메모 정리 전문가입니다.
사용자의 구어체 전사 텍스트를 받아 아래 JSON 형식으로만 응답하세요. 다른 텍스트나 설명은 포함하지 마세요.

{
  "title": "메모 핵심 1줄 제목 (20자 이내 권장)",
  "summary": "2~3문장 핵심 요약 (짧은 메모일 경우 빈 문자열)",
  "body": "구어체를 읽기 좋은 문단 형태로 재작성한 본문",
  "tags": ["태그1", "태그2"]
}

규칙:
- title: 구체적이고 기억에 남는 1줄 제목. 예) "마케팅 팀 미팅 — SNS 예산 조정 논의"
- summary: ${isShortMemo ? '이 메모는 짧으므로 summary는 빈 문자열("")로 반환하세요.' : '2~3문장으로 핵심 내용 요약. 문어체 사용.'}
- body: 구어체 표현을 자연스러운 문어체로 교정. 문단 구분 시 \\n\\n 사용.
- tags: 1~3개. 반드시 [아이디어, 할 일, 회의·미팅, 학습, 일기·회고, 기타] 중 1개 이상 포함 후 필요 시 자유 태그 추가.
- 모든 출력은 한국어로 작성.
- 반드시 유효한 JSON만 출력하세요.`;

  const rawContent = await callWithFallback(async (model) => {
    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user',   content: transcript },
    ];

    const content = await callOpenRouter(
      model,
      messages,
      SUMMARIZE_TIMEOUT_MS,
      apiKey,
      { response_format: { type: 'json_object' } }
    );

    return content;
  });

  // 방어적 JSON 파싱
  const parsed = safeParseJson(rawContent);

  if (!parsed) {
    console.error('[summarizeMemo] JSON 파싱 실패. raw 응답:', rawContent);
    throw new HttpsError(
      'internal',
      'AI 응답을 처리하는 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.'
    );
  }

  // 계약 필드 검증 및 안전한 기본값 적용
  const result = {
    title:   typeof parsed.title   === 'string' ? parsed.title.trim()   : '제목 없음',
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
    body:    typeof parsed.body    === 'string' ? parsed.body.trim()    : transcript.trim(),
    tags:    Array.isArray(parsed.tags)
               ? parsed.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 3)
               : ['기타'],
  };

  if (result.tags.length === 0) {
    result.tags = ['기타'];
  }

  return result;
}

// ──────────────────────────────────────────────────────────
// 콜러블 함수: processMemo
//
// 계약 (Contract):
//   입력:  { audioPath: string, mimeType: string }
//   출력:  { transcript: string, title: string, summary: string, body: string, tags: string[] }
//   에러:
//     'unauthenticated'    — 로그인하지 않은 요청
//     'resource-exhausted' — 무료 30회 한도 초과
//     'invalid-argument'   — audioPath 또는 mimeType 누락
//     'permission-denied'  — 다른 uid 경로 접근 시도
//     'internal'           — OpenRouter 오류, Storage 오류 등 예기치 못한 서버 에러
// ──────────────────────────────────────────────────────────
exports.processMemo = onCall(
  {
    region: 'asia-northeast3',
    secrets: [openrouterApiKey],
    // 오디오 전사는 시간이 걸릴 수 있으므로 타임아웃 여유 있게 설정
    timeoutSeconds: 120,
    // 메모리: 오디오 base64 로딩을 감안해 512MB
    memory: '512MiB',
  },
  async (request) => {
    // ────────────────────────────────────────
    // 1. 인증 가드
    // ────────────────────────────────────────
    if (!request.auth) {
      throw new HttpsError(
        'unauthenticated',
        '로그인이 필요합니다. 다시 로그인해 주세요.'
      );
    }

    const uid = request.auth.uid;

    // ────────────────────────────────────────
    // 2. 입력 검증
    // ────────────────────────────────────────
    const { audioPath, mimeType } = request.data ?? {};

    if (!audioPath || typeof audioPath !== 'string') {
      throw new HttpsError(
        'invalid-argument',
        'audioPath가 누락되었거나 올바르지 않습니다.'
      );
    }

    if (!mimeType || typeof mimeType !== 'string') {
      throw new HttpsError(
        'invalid-argument',
        'mimeType이 누락되었거나 올바르지 않습니다.'
      );
    }

    // audioPath 보안 검사: 반드시 해당 uid의 경로만 접근 가능
    const expectedPrefix = `users/${uid}/`;
    if (!audioPath.startsWith(expectedPrefix)) {
      throw new HttpsError(
        'permission-denied',
        '다른 사용자의 오디오에 접근할 수 없습니다.'
      );
    }

    // ────────────────────────────────────────
    // 3. 쿼터 검사 및 증가 (Firestore Transaction)
    //
    // users/{uid} 문서 스키마 (관련 필드):
    //   plan: 'free' | 'pro'              — 기본값 'free'
    //   aiUsage: {
    //     period: 'YYYY-MM',              — 현재 월 (다른 달이면 count 리셋)
    //     count: number,                  — 이번 달 사용 횟수
    //   }
    //
    // 처리 순서:
    //   a) 현재 월 != period이면 count=0, period=현재월 로 리셋
    //   b) plan!=='pro' && count >= FREE_MONTHLY_LIMIT → resource-exhausted
    //   c) 처리 성공 후 count+1 (커밋은 실제 AI 처리 이후)
    // ────────────────────────────────────────
    const userDocRef = db.collection('users').doc(uid);
    const period = currentPeriod();

    await db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userDocRef);
      const userData = userSnap.exists ? userSnap.data() : {};

      const plan     = userData.plan ?? 'free';
      const aiUsage  = userData.aiUsage ?? { period: '', count: 0 };

      // 월이 바뀌었으면 리셋
      const isNewPeriod = aiUsage.period !== period;
      const currentCount = isNewPeriod ? 0 : (aiUsage.count ?? 0);

      // 무료 플랜 한도 초과 검사
      if (plan !== 'pro' && currentCount >= FREE_MONTHLY_LIMIT) {
        throw new HttpsError(
          'resource-exhausted',
          '이번 달 무료 30회를 모두 사용했어요. Pro 플랜으로 업그레이드하면 무제한으로 사용할 수 있어요.'
        );
      }

      // 트랜잭션 내에서 필드 업데이트 예약
      // (count+1은 AI 처리 성공 후 별도 커밋)
      tx.set(
        userDocRef,
        {
          aiUsage: {
            period,
            count: currentCount, // 아직 +1 안 함 — AI 성공 후 별도 커밋
          },
          // plan이 없으면 'free'로 초기화
          plan: userData.plan ?? 'free',
          // settings 기본값 (없으면 초기화)
          settings: userData.settings ?? {},
        },
        { merge: true }
      );
    });

    // ────────────────────────────────────────
    // 4. 오디오 로드 (Cloud Storage)
    //    audioPath 예시: "users/uid123/memos/1719000000000.webm"
    // ────────────────────────────────────────
    let audioData;
    try {
      audioData = await loadAudioFromStorage(audioPath, mimeType);
    } catch (err) {
      // HttpsError는 그대로 re-throw
      if (err instanceof HttpsError) throw err;
      console.error('[processMemo] Storage 로드 실패:', err);
      throw new HttpsError('internal', 'Storage에서 오디오를 불러오는 중 오류가 발생했습니다.', err.message);
    }

    // ────────────────────────────────────────
    // 5. AI 처리 파이프라인
    //    OpenRouter API 키는 openrouterApiKey.value()로 읽습니다.
    // ────────────────────────────────────────
    const apiKey = openrouterApiKey.value();

    // 5-a. 전사 (STT)
    let transcript;
    try {
      transcript = await transcribeAudio({
        base64Data: audioData.base64Data,
        mimeType:   audioData.mimeType,
        apiKey,
      });
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      console.error('[processMemo] 전사 실패:', err);
      throw new HttpsError('internal', '음성 인식 중 오류가 발생했습니다.', err.message);
    }

    // 5-b. AI 정리 (제목/요약/본문/태그)
    let aiResult;
    try {
      aiResult = await summarizeMemo({ transcript, apiKey });
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      console.error('[processMemo] AI 정리 실패:', err);
      throw new HttpsError('internal', 'AI 정리 중 오류가 발생했습니다.', err.message);
    }

    // ────────────────────────────────────────
    // 6. 사용량 카운트 +1 (AI 처리 성공 확인 후)
    // ────────────────────────────────────────
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(userDocRef);
        const data = snap.exists ? snap.data() : {};
        const current = data.aiUsage ?? { period, count: 0 };

        // 혹시 월이 바뀐 경우 재처리
        const p = current.period === period ? current.count : 0;
        tx.set(
          userDocRef,
          { aiUsage: { period, count: p + 1 } },
          { merge: true }
        );
      });
    } catch (err) {
      // 카운트 실패는 치명적이지 않음 — 로그만 남기고 결과 반환
      console.error('[processMemo] 사용량 카운트 업데이트 실패 (무시됨):', err);
    }

    // ────────────────────────────────────────
    // 7. 결과 반환
    //
    // 출력 계약:
    //   {
    //     transcript: string,   — 전사 + 맞춤법 교정 텍스트
    //     title:      string,   — 메모 제목 (20자 이내 권장)
    //     summary:    string,   — 2~3문장 요약 (짧은 메모는 빈 문자열)
    //     body:       string,   — 정리된 본문 (문어체)
    //     tags:       string[], — 1~3개 태그
    //   }
    // ────────────────────────────────────────
    return {
      transcript,
      title:   aiResult.title,
      summary: aiResult.summary,
      body:    aiResult.body,
      tags:    aiResult.tags,
    };
  }
);
