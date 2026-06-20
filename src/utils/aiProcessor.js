/**
 * aiProcessor.js — Cloud Functions processMemo 클라이언트 래퍼
 *
 * ── 아키텍처 변경 (2단계 리팩터) ──
 *   이전: 클라이언트가 OpenRouter를 직접 호출 (VITE_OPENROUTER_API_KEY 번들 노출)
 *   현재: Cloud Functions(processMemo)를 통해 서버 사이드에서 AI 처리
 *
 * 클라이언트 번들에서 OpenRouter 관련 로직이 완전히 제거되었습니다.
 * .env 파일의 VITE_OPENROUTER_* 변수는 이 파일에서 더 이상 참조하지 않습니다.
 * (변수 파일 삭제는 프론트엔드/배포 단계에서 처리)
 *
 * ── 주력 Export ──
 *   processMemo({ audioPath, mimeType })
 *     → Promise<{ transcript, title, summary, body, tags }>
 *
 * ── @frontend 핸드오프 ──
 *   VoiceRecorder.jsx가 다음 흐름으로 변경되어야 합니다:
 *
 *   1. 녹음 완료 후 Blob을 Cloud Storage에 업로드
 *      - 경로: "users/{uid}/memos/{timestamp}.{ext}"
 *      - ref: import { ref, uploadBytes } from 'firebase/storage'
 *      - import { storage } from '../firebase'
 *
 *   2. 업로드된 파일의 Storage 경로(audioPath)를 processMemo에 전달
 *      import { processMemo } from '../utils/aiProcessor';
 *      const result = await processMemo({ audioPath, mimeType });
 *
 *   3. result에서 { transcript, title, summary, body, tags } 사용
 *      (기존 transcribeAudio/summarizeMemo 2단계 호출 → 1회 호출로 통합)
 *
 *   4. 에러 분기:
 *      catch (err) {
 *        if (err.code === 'quota-exceeded') {
 *          // 한도 초과 화면 표시 (월 30회 무료 소진)
 *        } else if (err.code === 'unauthenticated') {
 *          // 재로그인 유도
 *        } else {
 *          // 일반 에러 처리
 *        }
 *      }
 *
 * ── processMemo 상태 단계 매핑 ──
 *   기존: 'transcribing' → 'summarizing' (2단계)
 *   신규: 'processing' 단일 단계 권장
 *   (VoiceRecorder UI를 단일 단계로 단순화하거나,
 *    백엔드가 진행 이벤트를 지원하지 않으므로 단일 로딩 상태로 변경 필요)
 *
 * ── 기존 named export 제거 안내 ──
 *   transcribeAudio, summarizeMemo는 제거되었습니다.
 *   VoiceRecorder.jsx의 import 라인을 아래와 같이 변경하세요:
 *
 *   // 이전
 *   import { transcribeAudio, summarizeMemo } from '../utils/aiProcessor';
 *
 *   // 신규
 *   import { processMemo } from '../utils/aiProcessor';
 */

import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

// ─────────────────────────────────────────────
// Cloud Functions callable 참조
// ─────────────────────────────────────────────

/**
 * processMemo Cloud Function에 대한 callable 참조.
 * 타임아웃은 서버 측 설정(120초)을 따릅니다.
 */
const processMemoCf = httpsCallable(functions, 'processMemo');

// ─────────────────────────────────────────────
// 에러 코드 정규화
// ─────────────────────────────────────────────

/**
 * Firebase Functions 에러를 클라이언트가 식별 가능한 형태로 매핑합니다.
 *
 * @param {unknown} err  catch로 잡은 에러
 * @returns {never}
 */
function mapFunctionsError(err) {
  const code = err && err.code;

  if (code === 'functions/resource-exhausted') {
    // 월 30회 무료 한도 초과
    const mapped = new Error(
      err.message || '이번 달 무료 30회를 모두 사용했어요. Pro 플랜으로 업그레이드하면 무제한으로 사용할 수 있어요.'
    );
    mapped.code = 'quota-exceeded';
    throw mapped;
  }

  if (code === 'functions/unauthenticated') {
    const mapped = new Error(
      err.message || '로그인이 필요합니다. 다시 로그인해 주세요.'
    );
    mapped.code = 'unauthenticated';
    throw mapped;
  }

  if (code === 'functions/permission-denied') {
    const mapped = new Error(
      err.message || '접근 권한이 없습니다.'
    );
    mapped.code = 'permission-denied';
    throw mapped;
  }

  if (code === 'functions/invalid-argument') {
    const mapped = new Error(
      err.message || '잘못된 요청입니다. audioPath와 mimeType을 확인해 주세요.'
    );
    mapped.code = 'invalid-argument';
    throw mapped;
  }

  // 그 외 (internal, unavailable 등) — 원본 에러 그대로 전달
  throw err;
}

// ─────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────

/**
 * Cloud Storage에 업로드된 오디오를 서버 사이드에서 전사·정리합니다.
 *
 * @param {{ audioPath: string, mimeType: string }} params
 *   audioPath — Storage 경로. 예: "users/{uid}/memos/1719000000000.webm"
 *               반드시 "users/{현재uid}/" 로 시작해야 합니다 (서버 보안 검사).
 *   mimeType  — 오디오 MIME 타입. 예: "audio/webm", "audio/mp4"
 *
 * @returns {Promise<{
 *   transcript: string,
 *   title:      string,
 *   summary:    string,
 *   body:       string,
 *   tags:       string[],
 * }>}
 *
 * @throws {Error & { code: 'quota-exceeded' }}
 *   이번 달 무료 30회 한도 초과 시.
 *   err.code === 'quota-exceeded' 로 식별.
 *
 * @throws {Error & { code: 'unauthenticated' }}
 *   로그인하지 않은 상태에서 호출 시.
 *   err.code === 'unauthenticated' 로 식별.
 *
 * @throws {Error}
 *   그 외 서버 에러 (Storage 로드 실패, AI 처리 실패, 네트워크 에러 등).
 */
export async function processMemo({ audioPath, mimeType }) {
  try {
    const result = await processMemoCf({ audioPath, mimeType });
    // result.data가 { transcript, title, summary, body, tags }
    return result.data;
  } catch (err) {
    mapFunctionsError(err);
  }
}

// ─────────────────────────────────────────────
// 하위 호환 shim (빌드 깨짐 방지용 임시 export)
//
// VoiceRecorder.jsx가 아직 transcribeAudio / summarizeMemo를 import하고 있습니다.
// @frontend가 VoiceRecorder를 processMemo 기반으로 재작성하기 전까지
// 빌드 에러를 막기 위해 경고만 출력하는 shim을 유지합니다.
//
// !! 중요 !!
//   이 shim 함수들은 실제로 동작하지 않습니다 (항상 에러를 throw합니다).
//   @frontend는 반드시 VoiceRecorder의 runAIPipeline을 processMemo 기반으로 교체하세요.
//   교체 완료 후 이 shim 블록 전체를 삭제하세요.
// ─────────────────────────────────────────────

/**
 * @deprecated VoiceRecorder를 processMemo 기반으로 재작성하세요.
 *             이 함수는 shim으로만 존재하며 항상 에러를 throw합니다.
 */
export async function transcribeAudio() {
  throw new Error(
    '[aiProcessor] transcribeAudio는 더 이상 클라이언트에서 직접 사용할 수 없습니다. ' +
    'processMemo({ audioPath, mimeType })로 교체하세요. — @frontend 참조'
  );
}

/**
 * @deprecated VoiceRecorder를 processMemo 기반으로 재작성하세요.
 *             이 함수는 shim으로만 존재하며 항상 에러를 throw합니다.
 */
export async function summarizeMemo() {
  throw new Error(
    '[aiProcessor] summarizeMemo는 더 이상 클라이언트에서 직접 사용할 수 없습니다. ' +
    'processMemo({ audioPath, mimeType })로 교체하세요. — @frontend 참조'
  );
}
