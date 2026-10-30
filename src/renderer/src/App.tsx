import { useCallback, useEffect, useRef, useState } from 'react';
import type { SentryEvent, SentryMode } from '../../shared/types';
import { CameraMonitor } from './monitor';

const modeLabels: Record<SentryMode, string> = { disarmed: '已撤防', armed: '已布防', recording: '录制中' };
const classificationLabels: Record<SentryEvent['classification'], string> = {
  'unknown-person': '未知人员',
  'mixed-people': '主人和未知人员',
  'motion-without-person': '画面变化',
  'camera-anomaly': '摄像头异常'
};

function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const monitorRef = useRef<CameraMonitor | null>(null);
  const [mode, setMode] = useState<SentryMode>('disarmed');
  const [message, setMessage] = useState('正在连接摄像头…');
  const [motionScore, setMotionScore] = useState(0);
  const [ownerEnrolled, setOwnerEnrolled] = useState(false);
  const [events, setEvents] = useState<SentryEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<SentryEvent | null>(null);
  const [videoURL, setVideoURL] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const openRequestRef = useRef(0);
  const [busy, setBusy] = useState(false);

  const loadEvents = useCallback(async () => setEvents(await window.sentry.getEvents()), []);

  useEffect(() => {
    void loadEvents();
    const monitor = new CameraMonitor({
      onMode: (nextMode) => { setMode(nextMode); void window.sentry.setMode(nextMode); },
      onMotionScore: setMotionScore,
      onMessage: setMessage,
      onOwnerState: setOwnerEnrolled,
      onEventSaved: () => void loadEvents()
    });
    monitorRef.current = monitor;
    const video = videoRef.current;
    if (video) void monitor.start(video).catch((error: Error) => setMessage(`摄像头启动失败：${error.message}`));
    return () => monitor.stop();
  }, [loadEvents]);

  useEffect(() => {
    const onToggle = () => toggleMode();
    window.addEventListener('sentry:tray-toggle', onToggle);
    return () => window.removeEventListener('sentry:tray-toggle', onToggle);
  });

  const toggleMode = () => {
    const nextMode: SentryMode = mode === 'disarmed' ? 'armed' : 'disarmed';
    monitorRef.current?.setMode(nextMode);
  };

  const enrollOwner = async () => {
    if (!videoRef.current) return;
    setBusy(true);
    try { await monitorRef.current?.enrollOwner(videoRef.current); }
    finally { setBusy(false); }
  };

  const clearOwner = async () => {
    await monitorRef.current?.clearOwner();
  };

  const openEvent = async (event: SentryEvent) => {
    const requestId = ++openRequestRef.current;
    setVideoError(null);
    try {
      const buffer = await window.sentry.readVideo(event.id);
      if (requestId !== openRequestRef.current) return;
      const url = URL.createObjectURL(new Blob([buffer], { type: 'video/webm' }));
      if (videoURL) URL.revokeObjectURL(videoURL);
      setVideoURL(url);
      setSelectedEvent(event);
    } catch (error) {
      if (requestId !== openRequestRef.current) return;
      setSelectedEvent(event);
      setVideoURL(null);
      setVideoError(`无法读取这条事件视频：${error instanceof Error ? error.message : '文件可能已损坏'}`);
    }
  };

  const deleteEvent = async (event: SentryEvent) => {
    await window.sentry.deleteEvent(event.id);
    if (selectedEvent?.id === event.id) {
      openRequestRef.current += 1;
      setSelectedEvent(null);
      if (videoURL) URL.revokeObjectURL(videoURL);
      setVideoURL(null);
      setVideoError(null);
    }
    await loadEvents();
  };

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">S</span><span>Sentry</span></div>
      <div className="status-card">
        <div className={`status-dot ${mode}`} />
        <div><strong>{modeLabels[mode]}</strong><span>{message}</span></div>
      </div>
      <button className={`primary-button ${mode === 'armed' ? 'armed' : ''}`} onClick={toggleMode}>
        {mode === 'disarmed' ? '开启哨兵' : '关闭哨兵'}
      </button>
      <section className="control-section">
        <div className="section-heading"><span>主人识别</span><span className={`pill ${ownerEnrolled ? 'pill-green' : ''}`}>{ownerEnrolled ? '已录入' : '未录入'}</span></div>
        <p className="helper">只有确认画面中的所有人都是主人时，系统才会忽略变化。</p>
        <button className="secondary-button" onClick={enrollOwner} disabled={busy}>{busy ? '正在录入…' : '录入主人脸'}</button>
        <button className="text-button" onClick={clearOwner} disabled={!ownerEnrolled}>删除主人脸数据</button>
      </section>
      <section className="control-section metrics">
        <div className="section-heading"><span>实时状态</span></div>
        <div className="metric-row"><span>变化分数</span><strong>{motionScore.toFixed(3)}</strong></div>
        <div className="metric-row"><span>事件数量</span><strong>{events.length}</strong></div>
      </section>
      <div className="sidebar-footer">本地处理 · 不上传视频</div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div><p className="eyebrow">LOCAL SECURITY MONITOR</p><h1>监控总览</h1></div><button className="icon-button" onClick={() => void window.sentry.quit()} aria-label="退出">×</button></header>
      <section className="preview-card"><video ref={videoRef} className="preview" muted playsInline /><div className="preview-overlay"><span className="live-badge"><i /> LIVE</span><span className="camera-label">已接入摄像头</span></div></section>
      <section className="events-section"><div className="section-heading large"><div><h2>最近事件</h2><p>未知人员或无法确认身份的变化会自动保存。</p></div><span className="event-count">{events.length} EVENTS</span></div>
        {events.length === 0 ? <div className="empty-state"><div className="empty-icon">◌</div><strong>还没有事件</strong><span>开启哨兵后，检测到未知人员会显示在这里。</span></div> : <div className="event-grid">{events.map((event) => <article className={`event-card ${selectedEvent?.id === event.id ? 'selected' : ''}`} key={event.id} onClick={() => void openEvent(event)}><div className="event-thumb"><span>{classificationLabels[event.classification]}</span><button onClick={(e) => { e.stopPropagation(); void deleteEvent(event); }}>删除</button></div><div className="event-info"><strong>{classificationLabels[event.classification]}</strong><span>{new Date(event.createdAt).toLocaleString('zh-CN')}</span></div></article>)}</div>}
      </section>
      {selectedEvent && (videoURL || videoError) && <div className="player-panel"><div><strong>{classificationLabels[selectedEvent.classification]}</strong><span>{new Date(selectedEvent.createdAt).toLocaleString('zh-CN')}</span></div>{videoURL ? <video controls autoPlay src={videoURL} onError={() => setVideoError('这条事件视频无法解码，可能是旧版本生成的损坏文件。')} /> : <p className="error-message">{videoError}</p>}</div>}
    </main>
  </div>;
}

export default App;
