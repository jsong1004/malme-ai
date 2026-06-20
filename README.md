# 말메 AI (Malme AI)

> **떠오르는 순간 말하면, 말메가 생각을 정리해 당신의 두 번째 뇌로 만들어 드립니다.**

말메 AI는 "AI 회의록 도구"가 아니라 **음성으로 쓰는 개인 지식관리 비서(Voice Second Brain)** 입니다.
짧은 생각을 음성으로 즉시 캡처하면, AI가 전사·정리·요약·태깅까지 자동으로 해줍니다.

🔗 **라이브**: https://malme-ai-js-74157.web.app

---

## ✨ 주요 기능 (P0/MVP)

| 기능 | 설명 |
|------|------|
| 🎙️ **원탭 음성 캡처** | MediaRecorder 기반 인앱 녹음(최대 10분), 실시간 파형 |
| 📝 **한국어 전사(STT)** | 오디오 → 텍스트 + 맞춤법/띄어쓰기 교정 |
| 🤖 **AI 자동 정리** | 제목 · 요약 · 정돈된 본문 자동 생성 |
| 🏷️ **자동 태깅 & 분류** | 시스템 카테고리(아이디어/할 일/회의·미팅/학습/일기·회고/기타) 자동 부여 |
| 🔍 **메모 리스트 & 검색** | 실시간 검색·필터, 카드 그리드(반응형), 상세 보기·편집·삭제 |
| 🔊 **음성 재생** | 메모 상세에서 원본 녹음 재생(미니 플레이어) |
| ⚙️ **설정 & 계정** | 프로필·사용량 표시, AI 언어/알림 설정, 로그아웃, 계정 삭제 |
| 💳 **Freemium 쿼터** | 무료: 월 30회 AI 정리(서버 시행) / Pro: 무제한(준비 중) |
| 📱 **PWA** | 설치 가능, 오프라인 셸 캐시, 다크 테마 |

> 보류(외부 선결조건 필요): 카카오 로그인(Kakao 앱), 오프라인 자동 동기화, Ask AI(P1).

---

## 🏗️ 아키텍처

```
[React PWA] ──(1) 오디오 업로드──▶ [Cloud Storage]  users/{uid}/memos/{ts}.webm
     │
     └──(2) httpsCallable ──▶ [Cloud Functions: processMemo]
                                   │  Storage에서 오디오 로드
                                   │  Freemium 쿼터 검사 (Firestore 트랜잭션)
                                   │  OpenRouter 호출 (전사 → 정리)
                                   ▼
                              { transcript, title, summary, body, tags }
     │
     └──(3) 결과 저장 ──▶ [Firestore]  users/{uid}/memos/{memoId}
```

- **OpenRouter API 키는 Cloud Functions에만 존재**합니다(클라이언트 번들 비노출). 모델 폴백 체인:
  `google/gemini-2.5-flash` → `google/gemini-2.5-pro` → `openai/gpt-4o-audio-preview`.
- 쿼터는 서버(Functions 트랜잭션)에서 시행되어 클라이언트 우회가 불가합니다.

---

## 🧰 기술 스택

- **프런트엔드**: React 19 + Vite, React Router v7, lucide-react, `vite-plugin-pwa`
- **백엔드**: Firebase Auth(Google), Cloud Firestore(영속 오프라인 캐시), Cloud Storage, **Cloud Functions v2 (Node 20)**
- **AI**: OpenRouter (멀티모달 오디오 전사 + LLM 정리), 서버 사이드 호출
- **배포/CI**: Firebase Hosting + GitHub Actions(merge/PR 자동 배포)

---

## 📁 프로젝트 구조

```
malme-ai-app/
├── src/
│   ├── components/         # Login, Home, VoiceRecorder, MemoList, MemosPage, Settings, NavBar
│   ├── utils/aiProcessor.js  # Cloud Functions processMemo 클라이언트 래퍼
│   ├── firebase.js        # Firebase 초기화 (auth/db/storage/functions)
│   ├── App.jsx            # 라우팅 + ProtectedRoute
│   └── main.jsx
├── functions/             # Cloud Functions (processMemo: 전사·정리·쿼터)
│   └── src/{index.js, dataModel.js}
├── firestore.rules        # 사용자별 소유 데이터 접근 규칙
├── storage.rules          # 오디오 업로드 규칙(본인 경로, audio/*, <25MB)
├── firebase.json          # hosting / functions / firestore / storage
└── .github/workflows/     # firebase-hosting-merge.yml, -pull-request.yml
```

### Firestore 데이터 모델
```
users/{uid}
  ├─ plan: 'free' | 'pro'
  ├─ aiUsage: { period: 'YYYY-MM', count: number }   # 월 30회 무료 한도
  ├─ settings: { aiLanguage: 'ko', notifications: boolean }
  └─ memos/{memoId}: { transcript, title, summary, body, tags[], duration, audioUrl, audioPath, status, createdAt, updatedAt }
```

---

## 🚀 로컬 개발

```bash
npm install
npm run dev          # http://localhost:5173

# AI 기능(Cloud Functions)을 로컬에서 쓰려면 에뮬레이터를 함께 실행
cd functions && npm install && cd ..
firebase emulators:start --only functions,firestore,storage,auth
```

> DEV 모드에서는 `src/firebase.js`가 Functions 에뮬레이터(127.0.0.1:5001)에 연결됩니다.

### 환경 변수 (`.env`, 커밋 금지)
```
VITE_APP_URL=http://localhost:5173
VITE_APP_NAME=말메 AI
```
> OpenRouter 키는 더 이상 클라이언트 `.env`에 두지 않습니다 — Cloud Functions 시크릿으로 관리합니다.

---

## ☁️ 배포

Cloud Functions / Storage는 **Firebase Blaze(종량제) 플랜**이 필요합니다.

```bash
# 1) Blaze 플랜 활성화 (Firebase 콘솔)
# 2) OpenRouter 키를 Functions 시크릿으로 등록
firebase functions:secrets:set OPENROUTER_API_KEY
# 3) 규칙 + Functions 배포
firebase deploy --only functions,firestore,storage
# 4) Hosting은 main 브랜치 push 시 GitHub Actions가 자동 배포
```

**배포 후 체크리스트**
- Firebase Auth → 승인된 도메인에 `malme-ai-js-74157.web.app` 포함
- GitHub Secret의 `VITE_OPENROUTER_API_KEY`는 더 이상 불필요(제거 권장)

---

## 🔒 보안 노트

- OpenRouter 키는 서버(Functions)에만 존재 — 클라이언트 노출 없음.
- Firestore/Storage는 `request.auth.uid` 기반 소유자 규칙으로 보호.
- Freemium 한도는 서버 트랜잭션으로 시행.

## 📌 로드맵
- 카카오 로그인, Ask AI(메모 전체 질의, RAG), 액션아이템 추출, 포맷 변환, 오프라인 자동 동기화

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
