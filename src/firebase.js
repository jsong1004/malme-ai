import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';

const firebaseConfig = {
  apiKey: 'AIzaSyCHVmmEishulytqTcbJc9iSKgK_jKz1JCc',
  authDomain: 'malme-ai-js-74157.firebaseapp.com',
  projectId: 'malme-ai-js-74157',
  storageBucket: 'malme-ai-js-74157.firebasestorage.app',
  messagingSenderId: '563517433924',
  appId: '1:563517433924:web:dc669002165125aec47411',
  measurementId: 'G-EERYGG5NM0',
};

const app = initializeApp(firebaseConfig);

// Firebase Auth
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Firestore DB (영속 오프라인 캐시 — IndexedDB 기반, 멀티탭 지원)
// 데이터 모델: users/{userId}/memos/{memoId}
// - audioUrl, duration, transcript, title, summary, body, tags, status, createdAt, updatedAt
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});

// Cloud Storage (음성 파일 업로드용)
export const storage = getStorage(app);

// Cloud Functions — 서울 리전 (asia-northeast3)
// processMemo 함수가 이 리전에 배포되어 있습니다.
export const functions = getFunctions(app, 'asia-northeast3');

// 개발 환경에서는 Functions 에뮬레이터에 연결합니다.
// `firebase emulators:start --only functions` 실행 후 테스트 가능.
// 참고: VITE_DEV 환경에서 에뮬레이터가 떠 있지 않으면 네트워크 에러 발생.
//       프로덕션 빌드에서는 이 분기가 실행되지 않습니다.
if (import.meta.env.DEV) {
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export default app;
