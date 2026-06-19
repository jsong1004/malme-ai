/**
 * aiProcessor.js — AI 처리 파이프라인 (OpenRouter 연동)
 *
 * ⚠️  보안 경고 (프로덕션 필수 조치):
 *   VITE_ 접두사 환경변수는 Vite 빌드 시 클라이언트 번들에 인라인되어 노출됩니다.
 *   현재 구현은 MVP 클라이언트 직접 호출 방식입니다.
 *   프로덕션 배포 전에 Firebase Cloud Functions(또는 별도 서버)를 프록시로 두어
 *   OpenRouter 호출을 서버 사이드에서 처리하도록 이전하세요. (PRD §6 백엔드 팀 참고)
 *
 * 환경변수 (.env):
 *   VITE_OPENROUTER_API_KEY       — OpenRouter API 키 (필수)
 *   VITE_OPENROUTER_MODEL         — 기본 모델 (default: "google/gemini-2.5-flash")
 *   VITE_OPENROUTER_FALLBACK_1    — 폴백 1   (default: "google/gemini-2.5-pro")
 *   VITE_OPENROUTER_FALLBACK_2    — 폴백 2   (default: "openai/gpt-4o-audio-preview")
 *   VITE_APP_URL                  — HTTP-Referer 헤더용 앱 URL
 *   VITE_APP_NAME                 — X-Title 헤더용 앱 이름
 *
 * 폴백 체인:
 *   google/gemini-2.5-flash  →  google/gemini-2.5-pro  →  openai/gpt-4o-audio-preview
 *   트리거: HTTP 4xx/5xx, 네트워크 에러, 응답 파싱 실패, 타임아웃
 */

// ─────────────────────────────────────────────
// 상수
// ─────────────────────────────────────────────
const API_KEY      = import.meta.env.VITE_OPENROUTER_API_KEY;
const BASE_MODEL   = import.meta.env.VITE_OPENROUTER_MODEL    ?? 'google/gemini-2.5-flash';
const FALLBACK_1   = import.meta.env.VITE_OPENROUTER_FALLBACK_1 ?? 'google/gemini-2.5-pro';
const FALLBACK_2   = import.meta.env.VITE_OPENROUTER_FALLBACK_2 ?? 'openai/gpt-4o-audio-preview';
const APP_URL      = import.meta.env.VITE_APP_URL  ?? 'https://malme.ai';
const APP_NAME     = import.meta.env.VITE_APP_NAME ?? '말메 AI';

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

// 타임아웃 (ms)
const TRANSCRIBE_TIMEOUT_MS = 60_000; // 전사: 1분
const SUMMARIZE_TIMEOUT_MS  = 45_000; // 정리: 45초

// 모델별로 오디오 파트 페이로드 구성이 다릅니다.
// - Gemini 계열: OpenRouter가 input_audio 타입을 지원
// - gpt-4o-audio-preview: input_audio 타입 동일하게 지원 (OpenRouter 표준)
// 따라서 현재는 동일 페이로드 구조를 사용하되,
// 향후 모델별 분기가 필요하면 buildAudioPart() 함수를 수정하세요.
const GEMINI_MODELS = ['google/gemini-2.5-flash', 'google/gemini-2.5-pro'];

// ─────────────────────────────────────────────
// 내부 헬퍼
// ─────────────────────────────────────────────

/**
 * data URL prefix("data:audio/webm;base64,")에서 순수 base64 페이로드와
 * 오디오 포맷 문자열을 추출합니다.
 *
 * @param {string} dataUrl  FileReader.readAsDataURL 결과
 * @param {string} mimeType 원본 mimeType (폴백용)
 * @returns {{ base64Data: string, format: string }}
 */
function parseDataUrl(dataUrl, mimeType) {
  // 예: "data:audio/webm;base64,UklGRiQA..."
  const commaIdx = dataUrl.indexOf(',');
  const base64Data = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  // prefix에서 포맷 추출 (data:audio/webm;base64 → webm)
  let format = 'webm';
  if (commaIdx !== -1) {
    const meta = dataUrl.slice(5, commaIdx); // "audio/webm;base64"
    const slashIdx = meta.indexOf('/');
    const semicolonIdx = meta.indexOf(';');
    if (slashIdx !== -1 && semicolonIdx !== -1) {
      format = meta.slice(slashIdx + 1, semicolonIdx); // "webm" or "mp4"
    }
  } else if (mimeType) {
    // 폴백: mimeType에서 추출 ("audio/webm" → "webm")
    const parts = mimeType.split('/');
    if (parts.length > 1) format = parts[1].split(';')[0];
  }

  return { base64Data, format };
}

/**
 * 모델에 따라 오디오 파트 content 배열을 생성합니다.
 * OpenRouter는 gpt-4o-audio-preview와 Gemini 모두
 * input_audio 타입을 지원하므로 동일 구조를 사용합니다.
 * (향후 모델별 분기 필요 시 이 함수를 수정)
 *
 * @param {string} base64Data  순수 base64 페이로드
 * @param {string} format      'webm' | 'mp4' | etc.
 * @param {string} model       사용 모델 ID
 * @returns {Array}            OpenRouter content 배열
 */
function buildAudioContent(base64Data, format, model) {
  // gpt-4o-audio-preview: input_audio 타입, format은 'wav' | 'mp3' | 'webm' 등
  // Gemini 계열(OpenRouter): inline_data 방식도 있으나
  // OpenRouter 통합 인터페이스에서는 input_audio 타입으로 통일 처리

  const isGpt4oAudio = model.includes('gpt-4o-audio');

  if (isGpt4oAudio) {
    // GPT-4o-Audio: input_audio 타입 사용
    return [
      {
        type: 'input_audio',
        input_audio: {
          data: base64Data,
          format: format === 'mp4' ? 'mp4' : 'webm', // gpt-4o-audio는 mp3/wav/webm/mp4 지원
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

  // Gemini 계열: OpenRouter input_audio 또는 inline_data
  // OpenRouter Gemini 라우팅은 input_audio 타입을 inline_data로 변환합니다.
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

/**
 * OpenRouter 공통 헤더를 생성합니다.
 * @returns {Record<string, string>}
 */
function buildHeaders() {
  // HTTP 헤더 값은 ISO-8859-1만 허용됨. "말메 AI" 같은 비라틴 문자가 들어가면
  // fetch가 "String contains non ISO-8859-1 code point" 에러를 던지므로
  // X-Title은 퍼센트 인코딩해 안전하게 전달한다. (OpenRouter는 인코딩된 값을 그대로 표시)
  return {
    'Authorization': `Bearer ${API_KEY}`,
    'HTTP-Referer': APP_URL,
    'X-Title': encodeURIComponent(APP_NAME),
    'Content-Type': 'application/json',
  };
}

/**
 * AbortController를 이용한 fetch with timeout.
 *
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

/**
 * JSON body를 안전하게 파싱합니다.
 * 코드펜스(```json ... ```)가 포함된 경우도 처리합니다.
 *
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

  // 2차 시도: 코드펜스 제거 (```json\n...\n``` 또는 ```\n...\n```)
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

/**
 * OpenRouter chat completions를 단일 모델로 호출합니다.
 * HTTP 에러, 응답 내 에러, 빈 응답 모두 Error로 throw합니다.
 *
 * @param {string} model
 * @param {Array}  messages
 * @param {number} timeoutMs
 * @param {object} [extraBody]  response_format 등 추가 파라미터
 * @returns {Promise<string>}   choices[0].message.content
 */
async function callOpenRouter(model, messages, timeoutMs, extraBody = {}) {
  const body = JSON.stringify({
    model,
    messages,
    ...extraBody,
  });

  let response;
  try {
    response = await fetchWithTimeout(
      OPENROUTER_ENDPOINT,
      { method: 'POST', headers: buildHeaders(), body },
      timeoutMs
    );
  } catch (err) {
    // 네트워크 에러 또는 AbortError(타임아웃)
    if (err.name === 'AbortError') {
      throw new Error(`[${model}] 타임아웃 (${timeoutMs / 1000}초 초과)`);
    }
    throw new Error(`[${model}] 네트워크 에러: ${err.message}`);
  }

  // HTTP 에러 처리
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

  // 응답 내 에러 처리 (OpenRouter가 200 OK로 에러를 반환하는 경우)
  if (data?.error) {
    throw new Error(`[${model}] API 에러: ${data.error.message ?? JSON.stringify(data.error)}`);
  }

  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error(`[${model}] 빈 응답 (choices[0].message.content 없음)`);
  }

  return content;
}

/**
 * 폴백 체인을 포함한 OpenRouter 호출 헬퍼.
 * BASE_MODEL → FALLBACK_1 → FALLBACK_2 순으로 재시도합니다.
 *
 * @param {(model: string) => Promise<string>} callFn
 *   모델 ID를 받아 API 호출을 수행하는 함수.
 *   실패 시 Error를 throw해야 합니다.
 * @returns {Promise<string>}
 */
async function callWithFallback(callFn) {
  const models = [BASE_MODEL, FALLBACK_1, FALLBACK_2];
  const errors = [];

  for (const model of models) {
    try {
      const result = await callFn(model);
      if (model !== BASE_MODEL) {
        console.info(`[aiProcessor] 폴백 성공: ${model}`);
      }
      return result;
    } catch (err) {
      console.warn(`[aiProcessor] 모델 실패 (${model}):`, err.message);
      errors.push(`${model}: ${err.message}`);
    }
  }

  // 모든 모델 소진
  throw new Error(
    `모든 AI 모델 호출에 실패했습니다.\n${errors.join('\n')}`
  );
}

// ─────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────

/**
 * 오디오를 전사(STT)합니다.
 *
 * @param {string} base64Audio
 *   FileReader.readAsDataURL로 생성된 data URL 문자열.
 *   예: "data:audio/webm;base64,UklGRiQA..."
 *
 * @param {string} mimeType
 *   MediaRecorder가 사용한 mimeType (예: "audio/webm", "audio/mp4").
 *
 * @returns {Promise<string>}
 *   전사 + 맞춤법 교정된 텍스트.
 *
 * @throws {Error}
 *   폴백 체인 전체 소진 시 의미 있는 에러를 throw.
 *   VoiceRecorder.jsx가 catch 후 'error' 상태로 전환합니다.
 */
export async function transcribeAudio(base64Audio, mimeType) {
  if (!API_KEY) {
    throw new Error('VITE_OPENROUTER_API_KEY가 설정되지 않았습니다. .env 파일을 확인하세요.');
  }

  const { base64Data, format } = parseDataUrl(base64Audio, mimeType);

  return callWithFallback(async (model) => {
    const messages = [
      {
        role: 'user',
        content: buildAudioContent(base64Data, format, model),
      },
    ];

    const content = await callOpenRouter(model, messages, TRANSCRIBE_TIMEOUT_MS);
    const trimmed = content.trim();

    if (!trimmed) {
      throw new Error(`[${model}] 전사 결과가 비어 있습니다.`);
    }

    return trimmed;
  });
}

/**
 * 전사 텍스트를 AI로 정리합니다 (제목 / 요약 / 본문 / 태그).
 *
 * @param {string} transcript
 *   transcribeAudio()가 반환한 전사 텍스트.
 *
 * @returns {Promise<{
 *   title: string,
 *   summary: string,
 *   body: string,
 *   tags: string[]
 * }>}
 *
 * @throws {Error}
 *   폴백 체인 전체 소진 또는 JSON 파싱 실패 시 throw.
 */
export async function summarizeMemo(transcript) {
  if (!API_KEY) {
    throw new Error('VITE_OPENROUTER_API_KEY가 설정되지 않았습니다. .env 파일을 확인하세요.');
  }

  if (!transcript || !transcript.trim()) {
    throw new Error('전사 텍스트가 비어 있어 AI 정리를 수행할 수 없습니다.');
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

    // response_format json_object는 Gemini/GPT-4o 모두 지원
    // 단, 일부 모델에서 미지원 시 에러가 발생할 수 있으므로
    // 폴백 루프 안에서 시도하면 다음 모델로 자연스럽게 넘어갑니다.
    const content = await callOpenRouter(
      model,
      messages,
      SUMMARIZE_TIMEOUT_MS,
      { response_format: { type: 'json_object' } }
    );

    return content;
  });

  // 방어적 JSON 파싱
  const parsed = safeParseJson(rawContent);

  if (!parsed) {
    // 파싱 완전 실패 → 사용자에게 의미 있는 에러
    console.error('[aiProcessor] JSON 파싱 실패. raw 응답:', rawContent);
    throw new Error('AI 응답을 처리하는 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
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

  // tags가 비어 있으면 기본값
  if (result.tags.length === 0) {
    result.tags = ['기타'];
  }

  return result;
}
