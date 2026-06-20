/**
 * MemoList.jsx — 메모 목록 화면
 *
 * 기능:
 *   - Firestore users/{uid}/memos 실시간 구독 (onSnapshot, 최신순)
 *   - 카테고리 필터 탭 (시스템 카테고리: 아이디어, 할 일, 회의/미팅, 학습, 일기/회고, 기타)
 *   - 실시간 키워드 검색 (제목/요약/본문/태그, 클라이언트 사이드)
 *   - 메모 카드 그리드 (모바일 1열 / 태블릿 2열 / PC 3열)
 *   - 메모 상세 모달 (보기 / 편집 / 삭제)
 *   - Firestore updateDoc / deleteDoc
 *
 * 카테고리 처리 방식:
 *   Firestore에 별도 category 필드 없음. tags[] 내에 시스템 카테고리가
 *   반드시 1개 이상 포함되도록 AI 프롬프트가 설계되어 있음(aiProcessor.js).
 *   따라서 SYSTEM_CATEGORIES 목록과 교차하는 첫 번째 태그를 카테고리로 표시.
 *   매칭 없으면 '기타'로 폴백.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Search,
  X,
  Clock,
  Tag,
  Trash2,
  Edit3,
  ChevronDown,
  ChevronUp,
  FileText,
  Mic,
  Check,
  AlertCircle,
  Loader2,
  Play,
  Pause,
} from 'lucide-react';
import { auth, db } from '../firebase';
import './MemoList.css';

// ─────────────────────────────────────────────
// 상수
// ─────────────────────────────────────────────

/** AI 프롬프트가 강제로 포함시키는 시스템 카테고리 목록 */
const SYSTEM_CATEGORIES = ['아이디어', '할 일', '회의/미팅', '학습', '일기/회고', '기타'];

/** AI는 '회의·미팅' 형태로 저장할 수도 있으므로 정규화 매핑 */
const CATEGORY_NORMALIZE = {
  '회의·미팅': '회의/미팅',
  '회의미팅': '회의/미팅',
  '일기·회고': '일기/회고',
  '일기회고': '일기/회고',
  '할일': '할 일',
};

// ─────────────────────────────────────────────
// 헬퍼 함수
// ─────────────────────────────────────────────

/** 태그 배열에서 시스템 카테고리를 추출 (정규화 포함) */
function extractCategory(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return '기타';
  for (const tag of tags) {
    const normalized = CATEGORY_NORMALIZE[tag] ?? tag;
    if (SYSTEM_CATEGORIES.includes(normalized)) return normalized;
  }
  return '기타';
}

/** 초 → MM:SS 형식 */
function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return null;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Firestore Timestamp → 한국어 날짜 문자열 */
function formatDate(timestamp) {
  if (!timestamp) return '';
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  return date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 검색어를 태그 배열로 파싱 (예: "#아이디어 회의" → {tags:['아이디어'], text:'회의'}) */
function parseSearchQuery(query) {
  const tagMatches = [...query.matchAll(/#(\S+)/g)].map((m) => m[1]);
  const text = query.replace(/#\S+/g, '').trim();
  return { tagFilters: tagMatches, text };
}

/**
 * 키워드 하이라이트: 텍스트에서 키워드 부분을 <mark>로 감쌈
 * JSX 배열로 반환
 */
function Highlight({ text, keyword }) {
  if (!keyword || !text) return <span>{text}</span>;
  const parts = text.split(new RegExp(`(${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
  return (
    <span>
      {parts.map((part, i) =>
        part.toLowerCase() === keyword.toLowerCase() ? (
          <mark key={i} className="ml-highlight">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </span>
  );
}

// ─────────────────────────────────────────────
// 카테고리 배지 색상
// ─────────────────────────────────────────────
const CATEGORY_COLORS = {
  '아이디어': '#8B5CF6',
  '할 일': '#EC4899',
  '회의/미팅': '#3B82F6',
  '학습': '#10B981',
  '일기/회고': '#F59E0B',
  '기타': '#6B7280',
};

// ─────────────────────────────────────────────
// 미니 오디오 플레이어
// ─────────────────────────────────────────────
function AudioPlayer({ audioUrl }) {
  const audioRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);

  const formatAudioTime = (sec) => {
    if (!isFinite(sec) || isNaN(sec)) return '00:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
    } else {
      audio.play().catch(() => {});
    }
  };

  const handleSeek = (e) => {
    const audio = audioRef.current;
    if (!audio || !audioDuration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    audio.currentTime = ratio * audioDuration;
  };

  const progress = audioDuration > 0 ? (currentTime / audioDuration) * 100 : 0;

  return (
    <div className="ml-audio-player" aria-label="음성 재생기">
      <audio
        ref={audioRef}
        src={audioUrl}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => { setIsPlaying(false); setCurrentTime(0); }}
        onTimeUpdate={(e) => setCurrentTime(e.target.currentTime)}
        onLoadedMetadata={(e) => setAudioDuration(e.target.duration)}
        preload="metadata"
      />
      <button
        className="ml-audio-play-btn"
        onClick={togglePlay}
        aria-label={isPlaying ? '일시정지' : '재생'}
      >
        {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
      </button>
      <div className="ml-audio-progress-wrap" onClick={handleSeek} role="slider" aria-label="재생 위치">
        <div className="ml-audio-progress-track">
          <div className="ml-audio-progress-fill" style={{ width: `${progress}%` }} />
          <div className="ml-audio-progress-thumb" style={{ left: `${progress}%` }} />
        </div>
      </div>
      <span className="ml-audio-time">
        {formatAudioTime(currentTime)} / {formatAudioTime(audioDuration)}
      </span>
    </div>
  );
}

// ─────────────────────────────────────────────
// 메모 상세/편집 모달
// ─────────────────────────────────────────────
function MemoDetailModal({ memo, onClose, onUpdated, onDeleted }) {
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(memo.title || '');
  const [editBody, setEditBody] = useState(memo.body || '');
  const [editTagsStr, setEditTagsStr] = useState((memo.tags || []).join(', '));
  const [showTranscript, setShowTranscript] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState('');

  const category = extractCategory(memo.tags);
  const categoryColor = CATEGORY_COLORS[category] ?? '#6B7280';
  const duration = formatDuration(memo.duration);
  const dateStr = formatDate(memo.createdAt);

  // 배경 클릭 → 닫기 (편집 중 제외)
  const handleBackdrop = useCallback(
    (e) => {
      if (e.target === e.currentTarget && !isEditing) onClose();
    },
    [isEditing, onClose]
  );

  // 저장
  const handleSave = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    setIsSaving(true);
    setError('');
    try {
      const newTags = editTagsStr
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await updateDoc(doc(db, 'users', uid, 'memos', memo.id), {
        title: editTitle.trim() || '제목 없음',
        body: editBody.trim(),
        tags: newTags,
        updatedAt: serverTimestamp(),
      });

      onUpdated();
      setIsEditing(false);
    } catch (err) {
      console.error('[MemoDetailModal] 수정 실패:', err);
      setError('저장 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSaving(false);
    }
  };

  // 삭제
  const handleDelete = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    setIsDeleting(true);
    setError('');
    try {
      await deleteDoc(doc(db, 'users', uid, 'memos', memo.id));
      onDeleted();
      onClose();
    } catch (err) {
      console.error('[MemoDetailModal] 삭제 실패:', err);
      setError('삭제 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  return (
    <div className="ml-modal-backdrop" onClick={handleBackdrop} role="dialog" aria-modal="true" aria-label="메모 상세">
      <div className="ml-modal">
        {/* 모달 헤더 */}
        <div className="ml-modal-header">
          <span className="ml-modal-category-badge" style={{ background: `${categoryColor}22`, color: categoryColor }}>
            {category}
          </span>
          <div className="ml-modal-header-actions">
            {!isEditing && (
              <>
                <button
                  className="ml-modal-icon-btn"
                  onClick={() => setIsEditing(true)}
                  aria-label="편집"
                >
                  <Edit3 size={16} />
                </button>
                <button
                  className="ml-modal-icon-btn danger"
                  onClick={() => setShowDeleteConfirm(true)}
                  aria-label="삭제"
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
            <button className="ml-modal-icon-btn" onClick={onClose} aria-label="닫기">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* 본문 스크롤 영역 */}
        <div className="ml-modal-body">
          {/* 에러 메시지 */}
          {error && (
            <div className="ml-modal-error">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}

          {/* 제목 */}
          {isEditing ? (
            <input
              className="ml-modal-title-input"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="제목을 입력하세요"
              aria-label="제목 편집"
            />
          ) : (
            <h2 className="ml-modal-title">{memo.title || '제목 없음'}</h2>
          )}

          {/* 날짜 & 녹음 시간 */}
          <div className="ml-modal-meta">
            {dateStr && <span>{dateStr}</span>}
            {duration && (
              <>
                <span className="ml-meta-dot">·</span>
                <span className="ml-meta-duration">
                  <Clock size={12} />
                  {duration}
                </span>
              </>
            )}
          </div>

          {/* 음성 재생 플레이어 (audioUrl이 있는 메모만) */}
          {memo.audioUrl && !isEditing && (
            <div className="ml-modal-section">
              <p className="ml-modal-section-label">음성 녹음</p>
              <AudioPlayer audioUrl={memo.audioUrl} />
            </div>
          )}

          {/* 태그 */}
          {isEditing ? (
            <div className="ml-modal-field">
              <label className="ml-modal-label">
                <Tag size={13} /> 태그 (쉼표로 구분)
              </label>
              <input
                className="ml-modal-tag-input"
                value={editTagsStr}
                onChange={(e) => setEditTagsStr(e.target.value)}
                placeholder="아이디어, 마케팅, 캠페인"
                aria-label="태그 편집"
              />
            </div>
          ) : (
            memo.tags?.length > 0 && (
              <div className="ml-modal-tags">
                {memo.tags.map((tag) => (
                  <span key={tag} className="ml-tag-chip">#{tag}</span>
                ))}
              </div>
            )
          )}

          {/* 요약 */}
          {memo.summary && (
            <div className="ml-modal-section">
              <p className="ml-modal-section-label">요약</p>
              <div className="ml-modal-summary-card">
                <p className="ml-modal-summary-text">{memo.summary}</p>
              </div>
            </div>
          )}

          {/* 본문 */}
          <div className="ml-modal-section">
            <p className="ml-modal-section-label">정리된 내용</p>
            {isEditing ? (
              <textarea
                className="ml-modal-body-textarea"
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                placeholder="내용을 입력하세요"
                rows={8}
                aria-label="본문 편집"
              />
            ) : (
              <p className="ml-modal-body-text">
                {memo.body || memo.summary || '내용이 없어요.'}
              </p>
            )}
          </div>

          {/* 원본 전사 */}
          {memo.transcript && (
            <button
              className="ml-transcript-toggle"
              onClick={() => setShowTranscript((v) => !v)}
              aria-expanded={showTranscript}
            >
              <span>원본 전사 보기</span>
              {showTranscript ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
          {showTranscript && memo.transcript && (
            <div className="ml-transcript-box">
              <p className="ml-transcript-text">{memo.transcript}</p>
            </div>
          )}
        </div>

        {/* 편집 액션 바 */}
        {isEditing && (
          <div className="ml-modal-edit-bar">
            <button
              className="ml-edit-cancel-btn"
              onClick={() => {
                setIsEditing(false);
                setEditTitle(memo.title || '');
                setEditBody(memo.body || '');
                setEditTagsStr((memo.tags || []).join(', '));
                setError('');
              }}
              disabled={isSaving}
            >
              취소
            </button>
            <button
              className="ml-edit-save-btn"
              onClick={handleSave}
              disabled={isSaving}
              aria-label="저장"
            >
              {isSaving ? <Loader2 size={15} className="ml-spin" /> : <Check size={15} />}
              {isSaving ? '저장 중...' : '저장하기'}
            </button>
          </div>
        )}

        {/* 삭제 확인 */}
        {showDeleteConfirm && (
          <div className="ml-delete-confirm">
            <p className="ml-delete-confirm-text">이 메모를 삭제할까요? 복구할 수 없어요.</p>
            <div className="ml-delete-confirm-actions">
              <button
                className="ml-delete-cancel-btn"
                onClick={() => setShowDeleteConfirm(false)}
                disabled={isDeleting}
              >
                취소
              </button>
              <button
                className="ml-delete-confirm-btn"
                onClick={handleDelete}
                disabled={isDeleting}
                aria-label="삭제 확인"
              >
                {isDeleting ? <Loader2 size={14} className="ml-spin" /> : <Trash2 size={14} />}
                {isDeleting ? '삭제 중...' : '삭제하기'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// 메모 카드
// ─────────────────────────────────────────────
function MemoCard({ memo, searchKeyword, onClick }) {
  const category = extractCategory(memo.tags);
  const categoryColor = CATEGORY_COLORS[category] ?? '#6B7280';
  const duration = formatDuration(memo.duration);
  const dateStr = memo.createdAt
    ? (memo.createdAt.toDate ? memo.createdAt.toDate() : new Date(memo.createdAt)).toLocaleDateString('ko-KR', {
        month: 'short',
        day: 'numeric',
      })
    : '';

  // 표시할 미리보기 텍스트 (요약 우선, 없으면 본문 첫 줄)
  const preview = memo.summary
    ? memo.summary
    : memo.body
    ? memo.body.split('\n')[0]
    : '';

  return (
    <button className="ml-card" onClick={onClick} aria-label={`메모: ${memo.title}`}>
      {/* 카드 헤더 */}
      <div className="ml-card-header">
        <span className="ml-card-category" style={{ color: categoryColor }}>
          {category}
        </span>
        <span className="ml-card-date">{dateStr}</span>
      </div>

      {/* 제목 */}
      <h3 className="ml-card-title">
        <Highlight text={memo.title || '제목 없음'} keyword={searchKeyword} />
      </h3>

      {/* 미리보기 */}
      {preview && (
        <p className="ml-card-preview">
          <Highlight text={preview} keyword={searchKeyword} />
        </p>
      )}

      {/* 태그 & 메타 */}
      <div className="ml-card-footer">
        <div className="ml-card-tags">
          {(memo.tags || [])
            .filter((t) => !SYSTEM_CATEGORIES.includes(CATEGORY_NORMALIZE[t] ?? t))
            .slice(0, 3)
            .map((tag) => (
              <span key={tag} className="ml-card-tag">
                <Highlight text={`#${tag}`} keyword={searchKeyword ? `#${searchKeyword}` : ''} />
              </span>
            ))}
        </div>
        {duration && (
          <span className="ml-card-duration">
            <Clock size={11} />
            {duration}
          </span>
        )}
      </div>
    </button>
  );
}

// ─────────────────────────────────────────────
// 메인 컴포넌트: MemoList
// ─────────────────────────────────────────────
function MemoList() {
  const [memos, setMemos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('전체');
  const [selectedMemo, setSelectedMemo] = useState(null);
  const searchInputRef = useRef(null);

  // ─── Firestore 실시간 구독 ───
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setError('로그인이 필요해요.');
      setLoading(false);
      return;
    }

    const q = query(
      collection(db, 'users', uid, 'memos'),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const docs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        setMemos(docs);
        setLoading(false);
        setError('');
      },
      (err) => {
        console.error('[MemoList] Firestore 구독 오류:', err);
        if (err?.code === 'permission-denied') {
          setError(
            '메모를 읽을 권한이 없어요. Firestore 보안 규칙(firestore.rules)이 배포되었는지, ' +
            'Firestore 데이터베이스가 생성되었는지 확인해 주세요.'
          );
        } else {
          setError('메모를 불러오는 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
        }
        setLoading(false);
      }
    );

    return unsubscribe;
  }, []);

  // ─── 자주 쓴 태그 (상위 5개, 시스템 카테고리 제외) ───
  const frequentTags = useMemo(() => {
    const freq = {};
    memos.forEach((memo) => {
      (memo.tags || []).forEach((tag) => {
        const normalized = CATEGORY_NORMALIZE[tag] ?? tag;
        // 시스템 카테고리는 제외
        if (!SYSTEM_CATEGORIES.includes(normalized)) {
          freq[tag] = (freq[tag] || 0) + 1;
        }
      });
    });
    return Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([tag]) => tag);
  }, [memos]);

  // ─── 클라이언트 사이드 필터링 ───
  const filteredMemos = useMemo(() => {
    const { tagFilters, text } = parseSearchQuery(searchQuery);

    return memos.filter((memo) => {
      // 카테고리 필터
      if (activeCategory !== '전체') {
        const cat = extractCategory(memo.tags);
        if (cat !== activeCategory) return false;
      }

      // 태그 필터 (#태그 검색어)
      if (tagFilters.length > 0) {
        const memoTags = (memo.tags || []).map((t) => t.toLowerCase());
        const matched = tagFilters.every((tf) =>
          memoTags.some((mt) => mt.includes(tf.toLowerCase()))
        );
        if (!matched) return false;
      }

      // 텍스트 검색
      if (text) {
        const keyword = text.toLowerCase();
        const searchTargets = [
          memo.title || '',
          memo.summary || '',
          memo.body || '',
          (memo.tags || []).join(' '),
          memo.transcript || '',
        ].join(' ').toLowerCase();
        if (!searchTargets.includes(keyword)) return false;
      }

      return true;
    });
  }, [memos, searchQuery, activeCategory]);

  // 검색 키워드 추출 (하이라이트용)
  const { text: searchKeyword } = useMemo(() => parseSearchQuery(searchQuery), [searchQuery]);

  // ─── 모달 콜백 ───
  const handleMemoUpdated = useCallback(() => {
    // onSnapshot이 자동으로 갱신하므로 별도 처리 불필요
  }, []);

  const handleMemoDeleted = useCallback(() => {
    setSelectedMemo(null);
  }, []);

  // ─── 검색 클리어 ───
  const clearSearch = () => {
    setSearchQuery('');
    searchInputRef.current?.focus();
  };

  // ─────────────────────────────────────────────
  // 렌더링
  // ─────────────────────────────────────────────

  return (
    <div className="ml-container">
      {/* 상단 검색바 */}
      <div className="ml-search-wrap">
        <div className="ml-search-inner">
          <Search size={16} className="ml-search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            className="ml-search-input"
            type="search"
            placeholder="메모 검색... (#태그로 태그 검색)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="메모 검색"
          />
          {searchQuery && (
            <button className="ml-search-clear" onClick={clearSearch} aria-label="검색 초기화">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* 자주 쓴 태그 핀 (5개 이상 메모가 있을 때만 표시) */}
      {frequentTags.length > 0 && (
        <div className="ml-frequent-tags" aria-label="자주 쓴 태그">
          <span className="ml-frequent-tags-label">자주 쓴 태그</span>
          <div className="ml-frequent-tags-list">
            {frequentTags.map((tag) => (
              <button
                key={tag}
                className="ml-frequent-tag-btn"
                onClick={() => setSearchQuery(`#${tag}`)}
                aria-label={`${tag} 태그로 검색`}
              >
                #{tag}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 카테고리 필터 탭 */}
      <div className="ml-category-scroll" role="tablist" aria-label="카테고리 필터">
        {['전체', ...SYSTEM_CATEGORIES].map((cat) => {
          const color = CATEGORY_COLORS[cat];
          const isActive = activeCategory === cat;
          return (
            <button
              key={cat}
              className={`ml-category-tab${isActive ? ' active' : ''}`}
              style={
                isActive && color
                  ? { background: `${color}22`, color: color, borderColor: `${color}55` }
                  : {}
              }
              onClick={() => setActiveCategory(cat)}
              role="tab"
              aria-selected={isActive}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* 콘텐츠 영역 */}
      <main className="ml-main">
        {/* 로딩 */}
        {loading && (
          <div className="ml-status-center" aria-live="polite" aria-label="로딩 중">
            <Loader2 size={32} className="ml-spin ml-loading-icon" />
            <p className="ml-status-text">메모를 불러오고 있어요...</p>
          </div>
        )}

        {/* 에러 */}
        {!loading && error && (
          <div className="ml-status-center ml-error-state">
            <AlertCircle size={40} strokeWidth={1.5} className="ml-error-icon" />
            <p className="ml-status-text">{error}</p>
          </div>
        )}

        {/* 빈 상태: 메모 자체가 없음 */}
        {!loading && !error && memos.length === 0 && (
          <div className="ml-empty-state">
            <div className="ml-empty-icon">
              <FileText size={52} strokeWidth={1.2} />
            </div>
            <h2 className="ml-empty-title">아직 메모가 없어요</h2>
            <p className="ml-empty-desc">
              떠오르는 생각을 바로 말해보세요.<br />
              말메가 깔끔하게 정리해 드릴게요.
            </p>
            <div className="ml-empty-hint">
              <Mic size={14} />
              <span>하단 마이크 버튼을 눌러 첫 메모를 남겨보세요</span>
            </div>
          </div>
        )}

        {/* 빈 상태: 검색/필터 결과 없음 */}
        {!loading && !error && memos.length > 0 && filteredMemos.length === 0 && (
          <div className="ml-empty-state">
            <div className="ml-empty-icon">
              <Search size={40} strokeWidth={1.2} />
            </div>
            <h2 className="ml-empty-title">검색 결과가 없어요</h2>
            <p className="ml-empty-desc">
              {searchQuery
                ? `"${searchQuery}"에 해당하는 메모가 없어요.`
                : `'${activeCategory}' 카테고리의 메모가 없어요.`}
            </p>
            <button
              className="ml-empty-reset-btn"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('전체');
              }}
            >
              필터 초기화
            </button>
          </div>
        )}

        {/* 메모 그리드 */}
        {!loading && !error && filteredMemos.length > 0 && (
          <>
            <p className="ml-result-count">
              {activeCategory !== '전체' || searchQuery
                ? `${filteredMemos.length}개의 메모`
                : `전체 ${filteredMemos.length}개`}
            </p>
            <div className="ml-grid" role="list">
              {filteredMemos.map((memo) => (
                <div key={memo.id} role="listitem">
                  <MemoCard
                    memo={memo}
                    searchKeyword={searchKeyword}
                    onClick={() => setSelectedMemo(memo)}
                  />
                </div>
              ))}
            </div>
          </>
        )}
      </main>

      {/* 메모 상세 모달 */}
      {selectedMemo && (
        <MemoDetailModal
          memo={selectedMemo}
          onClose={() => setSelectedMemo(null)}
          onUpdated={handleMemoUpdated}
          onDeleted={handleMemoDeleted}
        />
      )}
    </div>
  );
}

export default MemoList;
