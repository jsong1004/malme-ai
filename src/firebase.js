import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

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

export default app;
