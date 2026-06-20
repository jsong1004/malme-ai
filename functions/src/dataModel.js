/**
 * 말메 AI — Firestore / Storage 데이터 모델 정의
 *
 * 이 파일은 런타임 코드가 아닌 스키마 문서용입니다.
 * JSDoc 타입으로 각 컬렉션/문서 구조를 기술합니다.
 *
 * ──────────────────────────────────────────────────────────
 * Firestore 컬렉션 구조
 * ──────────────────────────────────────────────────────────
 *
 * users/{uid}
 *   ├── plan:     'free' | 'pro'           — 구독 플랜. 기본값 'free'
 *   ├── aiUsage:  AiUsage                  — 월별 AI 사용량 추적
 *   │     ├── period: string               — 'YYYY-MM' (현재 청구 월)
 *   │     └── count:  number               — 이번 달 processMemo 호출 횟수
 *   ├── settings: UserSettings             — 사용자 앱 설정 (현재 예약 필드)
 *   │     └── (향후: language, theme, notificationsEnabled 등)
 *   └── createdAt: Timestamp               — 계정 생성 시각 (Auth 연동 시 기록)
 *
 * users/{uid}/memos/{memoId}
 *   ├── transcript: string                 — 원본 전사 텍스트 (맞춤법 교정 포함)
 *   ├── title:      string                 — AI 생성 제목
 *   ├── summary:    string                 — AI 생성 요약 (짧은 메모는 빈 문자열)
 *   ├── body:       string                 — AI 정리 본문 (문어체)
 *   ├── tags:       string[]               — AI 생성 태그 (1~3개)
 *   ├── duration:   number                 — 녹음 시간 (초)
 *   ├── audioUrl:   string | null          — Storage 다운로드 URL (현재 null, 추후 구현)
 *   ├── audioPath:  string | null          — Storage 경로 "users/{uid}/memos/{filename}"
 *   ├── status:     'done' | 'error'       — 처리 상태
 *   ├── createdAt:  Timestamp              — 생성 시각
 *   └── updatedAt:  Timestamp              — 마지막 수정 시각
 *
 * ──────────────────────────────────────────────────────────
 * Cloud Storage 경로 구조
 * ──────────────────────────────────────────────────────────
 *
 * users/{uid}/memos/{timestamp}.{ext}
 *   — 예시: users/abc123/memos/1719000000000.webm
 *   — contentType: audio/webm | audio/mp4
 *   — 최대 크기: 25MB (storage.rules에서 강제)
 *   — 접근: 해당 uid 소유자만 read/write (storage.rules)
 *
 * ──────────────────────────────────────────────────────────
 * 쿼터 정책
 * ──────────────────────────────────────────────────────────
 *
 * - 무료(free) 플랜: 월 30회 (FREE_MONTHLY_LIMIT)
 * - Pro 플랜: 무제한 (plan === 'pro' 인 경우 쿼터 검사 건너뜀)
 * - 월 기준: UTC 기준 'YYYY-MM' 문자열. 월이 바뀌면 count 자동 리셋
 * - 쿼터 초과 시: HttpsError('resource-exhausted') 반환
 */

'use strict';

// ──────────────────────────────────────────────────────────
// JSDoc 타입 정의 (IDE 자동완성 지원)
// ──────────────────────────────────────────────────────────

/**
 * @typedef {Object} AiUsage
 * @property {string} period  - 'YYYY-MM' 형식의 현재 청구 월
 * @property {number} count   - 이번 달 AI 처리 요청 횟수
 */

/**
 * @typedef {Object} UserSettings
 * @property {string} [language]              - 인터페이스 언어 (예약 필드)
 * @property {string} [theme]                 - 테마 설정 (예약 필드)
 * @property {boolean} [notificationsEnabled] - 알림 설정 (예약 필드)
 */

/**
 * @typedef {'free' | 'pro'} PlanType
 */

/**
 * @typedef {Object} UserDocument
 * @property {PlanType}     plan      - 구독 플랜
 * @property {AiUsage}      aiUsage   - 월별 AI 사용량
 * @property {UserSettings} settings  - 사용자 설정
 */

/**
 * @typedef {'done' | 'error'} MemoStatus
 */

/**
 * @typedef {Object} MemoDocument
 * @property {string}      transcript - 전사 텍스트
 * @property {string}      title      - AI 생성 제목
 * @property {string}      summary    - AI 생성 요약
 * @property {string}      body       - AI 정리 본문
 * @property {string[]}    tags       - AI 생성 태그
 * @property {number}      duration   - 녹음 시간 (초)
 * @property {string|null} audioUrl   - Storage 다운로드 URL
 * @property {string|null} audioPath  - Storage 파일 경로
 * @property {MemoStatus}  status     - 처리 상태
 */

/**
 * @typedef {Object} ProcessMemoInput
 * @property {string} audioPath - Storage 파일 경로 (예: "users/{uid}/memos/xxx.webm")
 * @property {string} mimeType  - 오디오 MIME 타입 (예: "audio/webm", "audio/mp4")
 */

/**
 * @typedef {Object} ProcessMemoOutput
 * @property {string}   transcript - 전사 텍스트
 * @property {string}   title      - AI 생성 제목
 * @property {string}   summary    - AI 생성 요약 (짧은 메모는 빈 문자열)
 * @property {string}   body       - AI 정리 본문
 * @property {string[]} tags       - AI 생성 태그 (1~3개)
 */

module.exports = {}; // 타입 전용 모듈 — 런타임 익스포트 없음
