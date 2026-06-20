/**
 * VoiceRecorder.jsx — 음성 녹음 & AI 처리 화면
 *
 * 상태 머신 (신규):
 *   idle → recording → uploading → processing → done
 *              ↘──────────────────────────────→ error
 *              ↘──────────────────────────────→ limit (쿼터 초과)
 *
 * 변경 이력:
 *   - 2단계(transcribing→summarizing) → 1단계(uploading→processing)로 단순화
 *   - Storage 업로드 후 processMemo Cloud Function 호출
 *   - 에러 분기: quota-exceeded → limit 화면, unauthenticated → 재로그인 안내
 *   - saveMemo: audioUrl(downloadURL) + audioPath 함께 저장
 *
 * Props:
 *   onClose: () => void  — 닫기 / 저장 완료 후 홈으로 돌아가는 콜백
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Mic,
  Square,
  X,
  CheckCircle,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Save,
  Sparkles,
  Loader2,
  Upload,
  Zap,
  Crown,
} from 'lucide-react';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { auth, db, storage } from '../firebase';
import { processMemo } from '../utils/aiProcessor';
import './VoiceRecorder.css';

// 녹음 최대 시간 (10분)
const MAX_DURATION_SEC = 600;

// 파형 바 개수
const WAVE_BAR_COUNT = 12;

// ─────────────────────────────────────────────
// 헬퍼: 초 → MM:SS 형식
// ─────────────────────────────────────────────
function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ─────────────────────────────────────────────
// 실시간 파형 시각화
// ─────────────────────────────────────────────
function WaveformBars({ isRecording, analyserRef }) {
  const [heights, setHeights] = useState(Array(WAVE_BAR_COUNT).fill(8));
  const rafRef = useRef(null);

  useEffect(() => {
    if (!isRecording) {
      cancelAnimationFrame(rafRef.current);
      setHeights(Array(WAVE_BAR_COUNT).fill(8));
      return;
    }

    const tick = () => {
      const analyser = analyserRef.current;
      if (analyser) {
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        const step = Math.floor(data.length / WAVE_BAR_COUNT);
        setHeights(
          Array.from({ length: WAVE_BAR_COUNT }, (_, i) =>
            Math.max(6, Math.round((data[i * step] / 255) * 44))
          )
        );
      } else {
        // Web Audio API 미지원 → 랜덤 폴백
        setHeights((prev) =>
          prev.map((h) => Math.min(44, Math.max(6, h + (Math.random() - 0.5) * 16)))
        );
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isRecording, analyserRef]);

  return (
    <div className="vr-waveform" aria-hidden="true">
      {heights.map((h, i) => (
        <div
          key={i}
          className={`vr-wave-bar${isRecording ? ' active' : ''}`}
          style={{ height: isRecording ? `${h}px` : '8px' }}
        />
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────
// 처리 단계 정의 (uploading / processing)
// ─────────────────────────────────────────────
const STEPS = [
  {
    id: 'uploading',
    label: '업로드 중...',
    desc: '음성 파일을 안전하게 전송하고 있어요',
    doneLabel: '업로드 완료',
  },
  {
    id: 'processing',
    label: 'AI 처리 중...',
    desc: '음성 인식 후 제목·요약·본문을 생성하고 있어요',
    doneLabel: 'AI 처리 완료',
  },
];

function getStepStatus(currentPhase, stepId) {
  const order = ['uploading', 'processing', 'done'];
  const cur = order.indexOf(currentPhase);
  const pos = order.indexOf(stepId);
  if (cur < pos) return 'pending';
  if (cur === pos) return 'active';
  return 'done';
}

// ─────────────────────────────────────────────
// 메인 컴포넌트
// ─────────────────────────────────────────────
function VoiceRecorder({ onClose }) {
  // 'idle' | 'recording' | 'uploading' | 'processing' | 'done' | 'error' | 'limit'
  const [phase, setPhase] = useState('idle');
  const [elapsed, setElapsed] = useState(0);       // 경과 시간(초)
  const [duration, setDuration] = useState(0);     // 최종 녹음 시간(초)
  const [transcript, setTranscript] = useState('');
  const [result, setResult] = useState(null);      // { title, summary, body, tags }
  const [errorMsg, setErrorMsg] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showToast, setShowToast] = useState(false);

  // Storage 업로드 결과 보관 (saveMemo에서 사용)
  const audioUrlRef = useRef(null);
  const audioPathRef = useRef(null);

  // Refs
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const analyserRef = useRef(null);
  const audioCtxRef = useRef(null);
  const timerRef = useRef(null);
  const elapsedRef = useRef(0); // stopRecording 클로저에서 최신 elapsed 참조용

  // elapsed 동기화
  useEffect(() => {
    elapsedRef.current = elapsed;
  }, [elapsed]);

  // 언마운트 시 정리
  useEffect(() => {
    return () => {
      clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close();
    };
  }, []);

  // ─── 마이크 / AudioContext 정리 ───
  const cleanupStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    analyserRef.current = null;
    audioCtxRef.current?.close();
    audioCtxRef.current = null;
  }, []);

  // ─── AI 파이프라인 (Storage 업로드 → processMemo) ───
  const runAIPipeline = useCallback(async (blob, mimeType) => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setErrorMsg('로그인이 필요해요. 다시 로그인해 주세요.');
      setPhase('error');
      return;
    }

    // 1단계: Cloud Storage 업로드
    setPhase('uploading');

    // 확장자 결정
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const audioPath = `users/${uid}/memos/${Date.now()}.${ext}`;
    const storageRef = ref(storage, audioPath);

    let downloadURL;
    try {
      await uploadBytes(storageRef, blob, { contentType: mimeType });
      downloadURL = await getDownloadURL(storageRef);
      audioUrlRef.current = downloadURL;
      audioPathRef.current = audioPath;
    } catch (err) {
      console.error('[VoiceRecorder] Storage 업로드 실패:', err);
      setErrorMsg('음성 파일 업로드 중 문제가 발생했어요. 네트워크를 확인하고 다시 시도해 주세요.');
      setPhase('error');
      return;
    }

    // 2단계: Cloud Function processMemo 호출
    setPhase('processing');
    try {
      const aiResult = await processMemo({ audioPath, mimeType });
      setTranscript(aiResult.transcript || '');
      setResult({
        title: aiResult.title,
        summary: aiResult.summary,
        body: aiResult.body,
        tags: aiResult.tags,
      });
      setPhase('done');
    } catch (err) {
      console.error('[VoiceRecorder] processMemo 실패:', err);
      if (err.code === 'quota-exceeded') {
        setPhase('limit');
      } else if (err.code === 'unauthenticated') {
        setErrorMsg('로그인 세션이 만료됐어요. 앱을 닫고 다시 로그인해 주세요.');
        setPhase('error');
      } else {
        setErrorMsg(err.message || 'AI 처리 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
        setPhase('error');
      }
    }
  }, []);

  // ─── 녹음 데이터 처리 ───
  const processRecording = useCallback(
    async (actualMimeType) => {
      const chunks = chunksRef.current;
      if (chunks.length === 0) {
        setErrorMsg('녹음된 내용이 없어요. 다시 시도해 주세요.');
        setPhase('error');
        return;
      }

      const blob = new Blob(chunks, { type: actualMimeType });
      await runAIPipeline(blob, actualMimeType);
    },
    [runAIPipeline]
  );

  // ─── 녹음 시작 ───
  const startRecording = async () => {
    setErrorMsg('');
    audioUrlRef.current = null;
    audioPathRef.current = null;

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('이 브라우저는 마이크 녹음을 지원하지 않아요.');
      setPhase('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Web Audio API — 실시간 파형용 (실패해도 녹음 계속)
      try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyserRef.current = analyser;
      } catch (_) {
        // 무시 — 파형만 랜덤 폴백으로 동작
      }

      // mimeType 결정
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        processRecording(recorder.mimeType || mimeType || 'audio/webm');
      };

      recorder.start(200); // 200ms 단위 chunk
      setPhase('recording');
      setElapsed(0);

      timerRef.current = setInterval(() => {
        setElapsed((prev) => {
          if (prev + 1 >= MAX_DURATION_SEC) {
            stopRecording();
            return MAX_DURATION_SEC;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      console.error('[VoiceRecorder] 마이크 접근 오류:', err);
      const messages = {
        NotAllowedError: '마이크 권한이 거부되었어요. 브라우저 설정에서 마이크를 허용해 주세요.',
        PermissionDeniedError: '마이크 권한이 거부되었어요. 브라우저 설정에서 마이크를 허용해 주세요.',
        NotFoundError: '연결된 마이크를 찾을 수 없어요.',
      };
      setErrorMsg(messages[err.name] ?? '마이크에 접근할 수 없어요. 잠시 후 다시 시도해 주세요.');
      setPhase('error');
      cleanupStream();
    }
  };

  // ─── 녹음 정지 ───
  const stopRecording = useCallback(() => {
    clearInterval(timerRef.current);
    timerRef.current = null;
    setDuration(elapsedRef.current);

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop(); // → onstop → processRecording
    }
    cleanupStream();
  }, [cleanupStream]);

  // ─── 녹음 취소 (홈으로) ───
  const cancelRecording = useCallback(() => {
    clearInterval(timerRef.current);
    timerRef.current = null;

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null; // AI 파이프라인 실행 방지
      recorder.stop();
    }
    cleanupStream();
    onClose();
  }, [cleanupStream, onClose]);

  // ─── Firestore 저장 ───
  const saveMemo = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setErrorMsg('로그인이 필요해요. 다시 로그인해 주세요.');
      return;
    }
    if (!result) return;

    setIsSaving(true);
    try {
      await addDoc(collection(db, 'users', uid, 'memos'), {
        transcript: transcript || '',
        title: result.title || '',
        summary: result.summary || '',
        body: result.body || '',
        tags: result.tags || [],
        duration: duration,
        audioUrl: audioUrlRef.current || null,
        audioPath: audioPathRef.current || null,
        status: 'done',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setShowToast(true);
      setTimeout(() => {
        setShowToast(false);
        onClose();
      }, 2000);
    } catch (err) {
      console.error('[VoiceRecorder] Firestore 저장 실패:', err);
      setErrorMsg('저장 중 문제가 발생했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSaving(false);
    }
  };

  // ─── 다시 시도 (idle 리셋) ───
  const handleRetry = () => {
    setPhase('idle');
    setElapsed(0);
    setTranscript('');
    setResult(null);
    setErrorMsg('');
    audioUrlRef.current = null;
    audioPathRef.current = null;
    chunksRef.current = [];
  };

  // ─────────────────────────────────────────────
  // 렌더링
  // ─────────────────────────────────────────────
  const isProcessing = phase === 'uploading' || phase === 'processing';

  return (
    <div className="vr-overlay" role="dialog" aria-modal="true" aria-label="음성 메모 녹음">
      {/* 닫기 버튼 */}
      {phase !== 'recording' && !isProcessing && (
        <button className="vr-close-btn" onClick={onClose} aria-label="닫기">
          <X size={20} />
        </button>
      )}
      {/* 녹음 중 취소 버튼 */}
      {phase === 'recording' && (
        <button className="vr-close-btn" onClick={cancelRecording} aria-label="녹음 취소">
          <X size={20} />
        </button>
      )}

      {/* ── IDLE 화면 ── */}
      {phase === 'idle' && (
        <div className="vr-record-screen">
          <p className="vr-status-label">준비됨</p>
          <WaveformBars isRecording={false} analyserRef={analyserRef} />
          <p className="vr-timer">00:00</p>
          <div className="vr-main-btn-wrap">
            <button
              className="vr-main-btn idle"
              onClick={startRecording}
              aria-label="녹음 시작"
            >
              <Mic size={36} />
            </button>
          </div>
          <p className="vr-btn-hint">탭하면 바로 녹음을 시작해요</p>
        </div>
      )}

      {/* ── RECORDING 화면 ── */}
      {phase === 'recording' && (
        <div className="vr-record-screen">
          <p className="vr-status-label recording">녹음 중</p>
          <WaveformBars isRecording={true} analyserRef={analyserRef} />
          <p className="vr-timer recording">{formatTime(elapsed)}</p>
          <div className="vr-main-btn-wrap">
            <div className="vr-pulse-ring" aria-hidden="true" />
            <div className="vr-pulse-ring" aria-hidden="true" />
            <div className="vr-pulse-ring" aria-hidden="true" />
            <button
              className="vr-main-btn recording"
              onClick={stopRecording}
              aria-label="녹음 정지"
            >
              <Square size={28} fill="currentColor" />
            </button>
          </div>
          <p className="vr-btn-hint">탭하면 녹음을 종료하고 AI 정리를 시작해요</p>
        </div>
      )}

      {/* ── PROCESSING 화면 (uploading / processing) ── */}
      {isProcessing && (
        <div className="vr-processing-screen">
          <div className="vr-step-indicator" role="status" aria-live="polite">
            {STEPS.map((step) => {
              const status = getStepStatus(phase, step.id);
              return (
                <div key={step.id} className={`vr-step-item ${status}`}>
                  <div className="vr-step-icon">
                    {status === 'pending' && (
                      phase === 'uploading' && step.id === 'processing'
                        ? <Zap size={16} />
                        : <Upload size={16} />
                    )}
                    {status === 'active' && <div className="vr-spinner" />}
                    {status === 'done' && <CheckCircle size={16} />}
                  </div>
                  <div className="vr-step-text">
                    <p className="vr-step-label">
                      {status === 'done' ? step.doneLabel : step.label}
                    </p>
                    {status === 'active' && (
                      <p className="vr-step-desc">{step.desc}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <p className="vr-estimated-time">
            {phase === 'uploading'
              ? '음성 파일을 전송하고 있어요...'
              : 'AI가 메모를 분석하고 정리하는 중이에요...'}
          </p>
        </div>
      )}

      {/* ── DONE 화면 ── */}
      {phase === 'done' && result && (
        <div className="vr-result-screen">
          <div className="vr-result-header">
            <div className="vr-result-badge">
              <Sparkles size={12} />
              AI 정리 완료
            </div>
          </div>

          <h2 className="vr-result-title">{result.title}</h2>
          <p className="vr-result-meta">{formatTime(duration)} 녹음 · 방금 전</p>

          {result.tags?.length > 0 && (
            <div className="vr-tags" role="list" aria-label="태그">
              {result.tags.map((tag) => (
                <span key={tag} className="vr-tag-chip" role="listitem">
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {result.summary && (
            <div className="vr-summary-card">
              <p className="vr-section-label">요약</p>
              <p className="vr-summary-text">{result.summary}</p>
            </div>
          )}

          {result.body && (
            <div className="vr-body-card">
              <p className="vr-section-label">정리된 내용</p>
              <p className="vr-body-text">{result.body}</p>
            </div>
          )}

          {transcript && (
            <button
              className="vr-transcript-toggle"
              onClick={() => setShowTranscript((v) => !v)}
              aria-expanded={showTranscript}
            >
              <span>원본 전사 보기</span>
              {showTranscript ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              {showTranscript && (
                <p
                  className="vr-transcript-full"
                  onClick={(e) => e.stopPropagation()}
                >
                  {transcript}
                </p>
              )}
            </button>
          )}

          <div className="vr-save-bar">
            <button
              className="vr-save-btn"
              onClick={saveMemo}
              disabled={isSaving}
              aria-label="메모 저장"
            >
              {isSaving ? <Loader2 size={20} /> : <Save size={20} />}
              {isSaving ? '저장 중...' : '저장하기'}
            </button>
          </div>
        </div>
      )}

      {/* ── LIMIT 화면 (쿼터 초과) ── */}
      {phase === 'limit' && (
        <div className="vr-limit-screen">
          <div className="vr-limit-icon" aria-hidden="true">
            <Crown size={52} strokeWidth={1.5} />
          </div>
          <h2 className="vr-limit-title">이번 달 무료 사용을 다 썼어요</h2>
          <p className="vr-limit-desc">
            무료 플랜은 매월 30회까지 AI 메모 정리를 이용할 수 있어요.
            <br />
            다음 달 1일에 자동으로 초기화돼요.
          </p>
          <button className="vr-limit-upgrade-btn" disabled aria-disabled="true">
            <Sparkles size={16} />
            Pro 업그레이드 (준비 중)
          </button>
          <button className="vr-limit-close-btn" onClick={onClose}>
            닫기
          </button>
        </div>
      )}

      {/* ── ERROR 화면 ── */}
      {phase === 'error' && (
        <div className="vr-error-screen">
          <div className="vr-error-icon">
            <AlertCircle size={52} strokeWidth={1.5} />
          </div>
          <h2 className="vr-error-title">문제가 발생했어요</h2>
          <p className="vr-error-msg">{errorMsg || '알 수 없는 오류가 발생했어요.'}</p>
          <button className="vr-retry-btn" onClick={handleRetry}>
            다시 시도하기
          </button>
        </div>
      )}

      {/* 저장 완료 토스트 */}
      {showToast && (
        <div className="vr-toast" role="status" aria-live="polite">
          메모가 저장되었어요
        </div>
      )}
    </div>
  );
}

export default VoiceRecorder;
