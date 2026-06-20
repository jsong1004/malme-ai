import { useState, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import Login from './components/Login';
import Home from './components/Home';
import MemosPage from './components/MemosPage';
import Settings from './components/Settings';

/**
 * ProtectedRoute — 인증된 사용자만 접근 허용
 *
 * 상태:
 *   - 인증 확인 중 (loading): 스피너 표시
 *   - 미인증 (user === null): /로 리다이렉트
 *   - 인증됨 (user 존재): children 렌더링
 */
function ProtectedRoute({ children }) {
  const [user, setUser] = useState(undefined); // undefined = 아직 확인 중

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser ?? null);
    });
    return unsubscribe;
  }, []);

  // 인증 상태 확인 중
  if (user === undefined) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100dvh',
          background: '#0f0f0f',
        }}
        aria-live="polite"
        aria-label="인증 확인 중"
      >
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            border: '3px solid #2e2e3e',
            borderTopColor: '#a78bfa',
            animation: 'spin 0.8s linear infinite',
          }}
        />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // 미인증 → 로그인 페이지로
  if (!user) {
    return <Navigate to="/" replace />;
  }

  // 인증됨
  return children;
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<Login />} />
      <Route
        path="/home"
        element={
          <ProtectedRoute>
            <Home />
          </ProtectedRoute>
        }
      />
      <Route
        path="/memos"
        element={
          <ProtectedRoute>
            <MemosPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <Settings />
          </ProtectedRoute>
        }
      />
      {/* 정의되지 않은 경로는 로그인으로 */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
