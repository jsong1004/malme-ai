/**
 * MemosPage.jsx — /memos 라우트 페이지
 *
 * MemoList + NavBar + VoiceRecorder를 통합한 페이지 컴포넌트.
 * Home.jsx와 동일한 FAB / NavBar 구조를 공유.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Settings, Search } from 'lucide-react';
import MemoList from './MemoList';
import NavBar from './NavBar';
import VoiceRecorder from './VoiceRecorder';

function MemosPage() {
  const navigate = useNavigate();
  const [showRecorder, setShowRecorder] = useState(false);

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

      {/* 메모 목록 */}
      <MemoList />

      {/* 하단 내비게이션 + FAB */}
      <NavBar onOpenRecorder={() => setShowRecorder(true)} />

      {/* 음성 녹음 오버레이 */}
      {showRecorder && (
        <VoiceRecorder onClose={() => setShowRecorder(false)} />
      )}
    </div>
  );
}

export default MemosPage;
