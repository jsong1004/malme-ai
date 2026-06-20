/**
 * Settings.jsx — 설정 화면 (/settings)
 *
 * 섹션:
 *   1. 계정 — 프로필 사진, 이름, 이메일, 플랜(무료)
 *   2. 구독 — 이번 달 사용량 N/30회, Pro 업그레이드 CTA(비활성)
 *   3. 환경설정 — AI 언어 select, 알림 toggle → users/{uid}.settings 저장
 *   4. 데이터 & 프라이버시 — 계정 삭제(확인 모달)
 *   5. 로그아웃
 */

import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  User,
  Crown,
  Globe,
  Bell,
  Trash2,
  LogOut,
  Sparkles,
  ChevronRight,
  AlertCircle,
  Loader2,
  Check,
} from 'lucide-react';
import { signOut, deleteUser } from 'firebase/auth';
import { doc, getDoc, setDoc, collection, getDocs, deleteDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import './Settings.css';

// ─────────────────────────────────────────────
// 현재 월 키 (YYYY-MM)
// ─────────────────────────────────────────────
function getCurrentPeriod() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

// ─────────────────────────────────────────────
// 토글 스위치
// ─────────────────────────────────────────────
function Toggle({ checked, onChange, id }) {
  return (
    <label className="st-toggle" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="st-toggle-input"
      />
      <span className="st-toggle-track">
        <span className="st-toggle-thumb" />
      </span>
    </label>
  );
}

// ─────────────────────────────────────────────
// 메인 컴포넌트
// ─────────────────────────────────────────────
function Settings() {
  const navigate = useNavigate();
  const user = auth.currentUser;

  // ─── 사용량 ───
  const [usageCount, setUsageCount] = useState(null);
  const [usageLoading, setUsageLoading] = useState(true);

  // ─── 환경 설정 ───
  const [aiLanguage, setAiLanguage] = useState('ko');
  const [notifications, setNotifications] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  // ─── 계정 삭제 모달 ───
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // ─── 로그아웃 ───
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // ─────────────────────────────────────────────
  // 사용량 + 설정 로드
  // ─────────────────────────────────────────────
  useEffect(() => {
    if (!user) return;

    const loadData = async () => {
      try {
        const userDocRef = doc(db, 'users', user.uid);
        const snap = await getDoc(userDocRef);
        const data = snap.data() || {};

        // 사용량: aiUsage.period가 이번 달이면 count, 아니면 0
        const usage = data.aiUsage;
        if (usage && usage.period === getCurrentPeriod()) {
          setUsageCount(usage.count ?? 0);
        } else {
          setUsageCount(0);
        }

        // 설정
        const saved = data.settings || {};
        setAiLanguage(saved.aiLanguage ?? 'ko');
        setNotifications(saved.notifications ?? false);
      } catch (err) {
        console.error('[Settings] 데이터 로드 실패:', err);
        setUsageCount(0);
      } finally {
        setUsageLoading(false);
        setSettingsLoading(false);
      }
    };

    loadData();
  }, [user]);

  // ─────────────────────────────────────────────
  // 설정 저장 (Firestore merge)
  // ─────────────────────────────────────────────
  const saveSettings = async (patch) => {
    if (!user) return;
    setSettingsSaving(true);
    setSettingsSaved(false);
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        { settings: patch },
        { merge: true }
      );
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2000);
    } catch (err) {
      console.error('[Settings] 설정 저장 실패:', err);
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleLanguageChange = (val) => {
    setAiLanguage(val);
    saveSettings({ aiLanguage: val, notifications });
  };

  const handleNotificationsChange = (val) => {
    setNotifications(val);
    saveSettings({ aiLanguage, notifications: val });
  };

  // ─────────────────────────────────────────────
  // 로그아웃
  // ─────────────────────────────────────────────
  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await signOut(auth);
      navigate('/');
    } catch (err) {
      console.error('[Settings] 로그아웃 실패:', err);
      setIsLoggingOut(false);
    }
  };

  // ─────────────────────────────────────────────
  // 계정 삭제
  // ─────────────────────────────────────────────
  const handleDeleteAccount = async () => {
    if (!user) return;
    setIsDeleting(true);
    setDeleteError('');

    try {
      // 1. 메모 삭제
      const memosRef = collection(db, 'users', user.uid, 'memos');
      const memosSnap = await getDocs(memosRef);
      const deleteMemoPromises = memosSnap.docs.map((d) => deleteDoc(d.ref));
      await Promise.all(deleteMemoPromises);

      // 2. 유저 문서 삭제
      await deleteDoc(doc(db, 'users', user.uid));

      // 3. Firebase Auth 계정 삭제
      await deleteUser(user);

      // 삭제 완료 → 로그인 페이지
      navigate('/');
    } catch (err) {
      console.error('[Settings] 계정 삭제 실패:', err);
      if (err.code === 'auth/requires-recent-login') {
        setDeleteError(
          '보안을 위해 최근 로그인이 필요해요. 로그아웃 후 다시 로그인하고 시도해 주세요.'
        );
      } else {
        setDeleteError('계정 삭제 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
      }
    } finally {
      setIsDeleting(false);
    }
  };

  // ─────────────────────────────────────────────
  // 렌더링
  // ─────────────────────────────────────────────
  const usagePercent = usageCount !== null ? Math.min((usageCount / 30) * 100, 100) : 0;

  return (
    <div className="st-container">
      {/* 헤더 */}
      <header className="st-header">
        <button className="st-back-btn" onClick={() => navigate(-1)} aria-label="뒤로 가기">
          <ArrowLeft size={20} />
        </button>
        <h1 className="st-title">설정</h1>
        <div className="st-header-right">
          {settingsSaving && <Loader2 size={16} className="st-save-spin" />}
          {settingsSaved && <Check size={16} className="st-save-check" />}
        </div>
      </header>

      <div className="st-scroll">

        {/* ── 계정 섹션 ── */}
        <section className="st-section">
          <p className="st-section-title">계정</p>
          <div className="st-card st-profile-card">
            {user?.photoURL ? (
              <img
                className="st-avatar"
                src={user.photoURL}
                alt={user.displayName || '프로필'}
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="st-avatar-fallback">
                <User size={28} />
              </div>
            )}
            <div className="st-profile-info">
              <p className="st-profile-name">{user?.displayName || '사용자'}</p>
              <p className="st-profile-email">{user?.email || ''}</p>
              <span className="st-plan-badge">무료 플랜</span>
            </div>
          </div>
        </section>

        {/* ── 구독 섹션 ── */}
        <section className="st-section">
          <p className="st-section-title">구독 & 사용량</p>
          <div className="st-card">
            <div className="st-usage-row">
              <div className="st-usage-label-wrap">
                <Crown size={15} className="st-usage-icon" />
                <span className="st-usage-label">이번 달 사용량</span>
              </div>
              {usageLoading ? (
                <Loader2 size={14} className="st-spin" />
              ) : (
                <span className="st-usage-count">
                  <strong>{usageCount}</strong>
                  <span className="st-usage-max">/30회</span>
                </span>
              )}
            </div>

            {!usageLoading && (
              <div className="st-usage-bar-wrap" aria-label={`사용량 ${usageCount}/30회`}>
                <div className="st-usage-bar-track">
                  <div
                    className={`st-usage-bar-fill${usageCount >= 30 ? ' full' : ''}`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
              </div>
            )}

            <p className="st-usage-desc">
              무료 플랜은 매월 30회까지 AI 메모 정리를 이용할 수 있어요.
            </p>

            <button className="st-upgrade-btn" disabled aria-disabled="true">
              <Sparkles size={15} />
              Pro 업그레이드 (준비 중)
              <ChevronRight size={14} className="st-upgrade-arrow" />
            </button>
          </div>
        </section>

        {/* ── 환경 설정 섹션 ── */}
        <section className="st-section">
          <p className="st-section-title">환경 설정</p>
          <div className="st-card">
            {settingsLoading ? (
              <div className="st-settings-loading">
                <Loader2 size={20} className="st-spin" />
              </div>
            ) : (
              <>
                {/* AI 언어 */}
                <div className="st-setting-row">
                  <div className="st-setting-label-wrap">
                    <Globe size={16} className="st-setting-icon" />
                    <div>
                      <p className="st-setting-label">AI 정리 언어</p>
                      <p className="st-setting-desc">메모 정리 결과의 언어를 설정해요</p>
                    </div>
                  </div>
                  <select
                    className="st-language-select"
                    value={aiLanguage}
                    onChange={(e) => handleLanguageChange(e.target.value)}
                    aria-label="AI 정리 언어 선택"
                  >
                    <option value="ko">한국어</option>
                    <option value="en">English</option>
                    <option value="ja">日本語</option>
                    <option value="zh">中文</option>
                  </select>
                </div>

                <div className="st-divider" />

                {/* 알림 */}
                <div className="st-setting-row">
                  <div className="st-setting-label-wrap">
                    <Bell size={16} className="st-setting-icon" />
                    <div>
                      <p className="st-setting-label">알림</p>
                      <p className="st-setting-desc">메모 처리 완료 알림을 받아요</p>
                    </div>
                  </div>
                  <Toggle
                    id="notifications-toggle"
                    checked={notifications}
                    onChange={handleNotificationsChange}
                  />
                </div>
              </>
            )}
          </div>
        </section>

        {/* ── 데이터 & 프라이버시 섹션 ── */}
        <section className="st-section">
          <p className="st-section-title">데이터 & 프라이버시</p>
          <div className="st-card">
            <p className="st-privacy-desc">
              녹음된 음성과 정리된 메모는 Firebase 서버에 안전하게 저장돼요.
              개인 식별 정보는 AI 처리 이외의 목적으로 사용하지 않아요.
            </p>
            <button
              className="st-danger-btn"
              onClick={() => setShowDeleteModal(true)}
            >
              <Trash2 size={15} />
              계정 삭제
            </button>
          </div>
        </section>

        {/* ── 로그아웃 ── */}
        <section className="st-section">
          <button
            className="st-logout-btn"
            onClick={handleLogout}
            disabled={isLoggingOut}
            aria-label="로그아웃"
          >
            {isLoggingOut ? (
              <Loader2 size={18} className="st-spin" />
            ) : (
              <LogOut size={18} />
            )}
            {isLoggingOut ? '로그아웃 중...' : '로그아웃'}
          </button>
        </section>

        {/* 앱 버전 */}
        <p className="st-version">말메 AI v0.1.0 — 무료 베타</p>

      </div>

      {/* ── 계정 삭제 확인 모달 ── */}
      {showDeleteModal && (
        <div
          className="st-modal-backdrop"
          onClick={(e) => { if (e.target === e.currentTarget) setShowDeleteModal(false); }}
          role="dialog"
          aria-modal="true"
          aria-label="계정 삭제 확인"
        >
          <div className="st-modal">
            <div className="st-modal-icon">
              <AlertCircle size={40} strokeWidth={1.5} />
            </div>
            <h2 className="st-modal-title">정말 계정을 삭제할까요?</h2>
            <p className="st-modal-desc">
              모든 메모와 녹음 파일이 영구적으로 삭제돼요. 이 작업은 되돌릴 수 없어요.
            </p>
            {deleteError && (
              <div className="st-modal-error">
                <AlertCircle size={13} />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="st-modal-actions">
              <button
                className="st-modal-cancel-btn"
                onClick={() => {
                  setShowDeleteModal(false);
                  setDeleteError('');
                }}
                disabled={isDeleting}
              >
                취소
              </button>
              <button
                className="st-modal-delete-btn"
                onClick={handleDeleteAccount}
                disabled={isDeleting}
              >
                {isDeleting ? (
                  <><Loader2 size={15} className="st-spin" /> 삭제 중...</>
                ) : (
                  <><Trash2 size={15} /> 계정 삭제</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Settings;
