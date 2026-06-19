/**
 * NavBar.jsx — 하단 탭바 내비게이션
 *
 * - /home: 홈 (VoiceRecorder FAB 중심 화면)
 * - /memos: 메모 목록
 * - FAB: 음성 캡처 버튼 (중앙 강조, 어느 탭에서도 접근 가능)
 * - 현재 경로에 맞는 탭 활성 표시
 * - 모바일 하단 탭바 / 데스크탑도 동일 하단 배치 (max-width 이내 중앙 고정)
 */

import { useNavigate, useLocation } from 'react-router-dom';
import { FileText, List, Mic } from 'lucide-react';
import './NavBar.css';

function NavBar({ onOpenRecorder }) {
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = location.pathname;

  const tabs = [
    {
      path: '/home',
      label: '홈',
      icon: FileText,
    },
    {
      path: '/memos',
      label: '메모',
      icon: List,
    },
  ];

  return (
    <nav className="navbar" aria-label="메인 내비게이션">
      {/* 왼쪽 탭 */}
      <button
        className={`navbar-tab${currentPath === '/home' ? ' active' : ''}`}
        onClick={() => navigate('/home')}
        aria-label="홈"
        aria-current={currentPath === '/home' ? 'page' : undefined}
      >
        <FileText size={20} />
        <span className="navbar-tab-label">홈</span>
      </button>

      {/* 중앙 FAB — 음성 캡처 */}
      <div className="navbar-fab-wrap">
        <button
          className="navbar-fab"
          onClick={onOpenRecorder}
          aria-label="음성 메모 시작"
        >
          <Mic size={28} />
        </button>
      </div>

      {/* 오른쪽 탭 */}
      <button
        className={`navbar-tab${currentPath === '/memos' ? ' active' : ''}`}
        onClick={() => navigate('/memos')}
        aria-label="메모 목록"
        aria-current={currentPath === '/memos' ? 'page' : undefined}
      >
        <List size={20} />
        <span className="navbar-tab-label">메모</span>
      </button>
    </nav>
  );
}

export default NavBar;
