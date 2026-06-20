/**
 * Home.jsx — /home 라우트 페이지 (음성 캡처 중심 홈 화면)
 *
 * 변경 이력:
 *   - 하단 탭바를 NavBar 컴포넌트로 교체 (라우팅 통합)
 *   - NavBar가 FAB도 포함하므로 별도 fab-wrapper 제거
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Settings, FileText } from 'lucide-react';
import VoiceRecorder from './VoiceRecorder';
import NavBar from './NavBar';
import '../App.css';

function Home() {
  const navigate = useNavigate();
  const [showRecorder, setShowRecorder] = useState(false);

  const handleOpenRecorder = () => setShowRecorder(true);
  const handleCloseRecorder = () => setShowRecorder(false);

  return (
    <div className="app-container">
      {/* 상단 앱바 */}
      <header className="app-header">
        <h1 className="app-logo">말메 AI</h1>
        <div className="header-actions">
          <button className="icon-btn" aria-label="설정" onClick={() => navigate('/settings')}>
            <Settings size={22} />
          </button>
        </div>
      </header>

      {/* 메인 콘텐츠 — 빈 상태 (Empty State) */}
      <main className="app-main">
        <div className="empty-state">
          <div className="empty-icon">
            <FileText size={56} strokeWidth={1.2} />
          </div>
          <h2 className="empty-title">떠오르는 생각을 말해보세요</h2>
          <p className="empty-desc">
            말메가 당신의 음성을 깔끔하게 정리해 드릴게요.<br />
            아래 마이크 버튼을 눌러 바로 시작하세요.
          </p>
          <button className="start-btn" onClick={handleOpenRecorder}>
            첫 메모 남기기
          </button>
        </div>
      </main>

      {/* 하단 내비게이션 + FAB */}
      <NavBar onOpenRecorder={handleOpenRecorder} />

      {/* 음성 녹음 오버레이 */}
      {showRecorder && (
        <VoiceRecorder onClose={handleCloseRecorder} />
      )}
    </div>
  );
}

export default Home;
