import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { Mic, Sparkles } from 'lucide-react';
import './Login.css';

function Login() {
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleGoogleLogin = async () => {
    setIsLoading(true);
    setErrorMsg('');

    try {
      await signInWithPopup(auth, googleProvider);
      navigate('/home');
    } catch (error) {
      const errorMessages = {
        'auth/popup-closed-by-user': '로그인 창이 닫혔어요. 다시 시도해 주세요.',
        'auth/popup-blocked': '팝업이 차단되었어요. 브라우저 설정을 확인해 주세요.',
        'auth/cancelled-popup-request': '로그인이 취소되었어요.',
        'auth/network-request-failed': '네트워크 연결을 확인해 주세요.',
        'auth/too-many-requests': '잠시 후 다시 시도해 주세요.',
      };

      const message =
        errorMessages[error.code] ||
        '로그인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
      setErrorMsg(message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-page">
      {/* 배경 그라데이션 오브 */}
      <div className="login-bg-orb login-bg-orb--1" aria-hidden="true" />
      <div className="login-bg-orb login-bg-orb--2" aria-hidden="true" />

      <div className="login-card">
        {/* 앱 아이콘 */}
        <div className="login-icon-wrap">
          <div className="login-icon-ring login-icon-ring--outer" />
          <div className="login-icon-ring login-icon-ring--inner" />
          <div className="login-icon-core">
            <Mic size={32} strokeWidth={2} />
          </div>
        </div>

        {/* 헤더 */}
        <div className="login-header">
          <h1 className="login-title">말메 AI</h1>
          <p className="login-tagline">
            떠오르는 순간 말하면,<br />
            말메가 정리해 드려요
          </p>
        </div>

        {/* 기능 소개 칩 */}
        <ul className="login-features" aria-label="주요 기능">
          <li className="login-feature-chip">
            <Sparkles size={13} />
            음성 즉시 캡처
          </li>
          <li className="login-feature-chip">
            <Sparkles size={13} />
            AI 자동 정리
          </li>
          <li className="login-feature-chip">
            <Sparkles size={13} />
            나만의 두 번째 뇌
          </li>
        </ul>

        {/* 에러 메시지 */}
        {errorMsg && (
          <p className="login-error" role="alert">
            {errorMsg}
          </p>
        )}

        {/* Google 로그인 버튼 */}
        <button
          className="login-google-btn"
          onClick={handleGoogleLogin}
          disabled={isLoading}
          aria-label="Google 계정으로 시작하기"
        >
          {isLoading ? (
            <span className="login-spinner" aria-hidden="true" />
          ) : (
            <GoogleIcon />
          )}
          <span>{isLoading ? '로그인 중...' : 'Google로 시작하기'}</span>
        </button>

        <p className="login-privacy">
          로그인 시 <span>이용약관</span> 및 <span>개인정보처리방침</span>에<br />
          동의하는 것으로 간주합니다.
        </p>
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg
      className="login-google-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  );
}

export default Login;
