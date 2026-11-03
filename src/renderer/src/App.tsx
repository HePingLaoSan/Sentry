import { useCallback, useEffect, useRef, useState } from 'react';
import type { SentryEvent, SentryMode } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import type { SentrySettings } from '../../shared/settings';
import { SettingsPanel } from './SettingsPanel';
import { HistoryPanel } from './HistoryPanel';
import { describeStartError } from './monitor-errors';
import { CameraMonitor } from './monitor';

type AppTab = 'overview' | 'history' | 'settings';

const modeLabels: Record<SentryMode, string> = { disarmed: '已撤防', armed: '已布防', recording: '录制中' };

function App() {
  const [settings, setSettings] = useState<SentrySettings>({ ...DEFAULT_SETTINGS });
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const videoRef = useRef<HTMLVideoElement>(null);
  const monitorRef = useRef<CameraMonitor | null>(null);
  const [bufferSeconds, setBufferSeconds] = useState(0);
  const [cameraConnected, setCameraConnected] = useState(false);
  const [mode, setMode] = useState<SentryMode>('disarmed');
  const [message, setMessage] = useState('正在连接摄像头…');
  const [motionScore, setMotionScore] = useState(0);
  const [ownerEnrolled, setOwnerEnrolled] = useState(false);
  const [events, setEvents] = useState<SentryEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);

  const loadEvents = useCallback(async () => setEvents(await window.sentry.getEvents()), []);

  useEffect(() => {
    void loadEvents();
    let disposed = false;
    const monitor = new CameraMonitor({
      onMode: (nextMode) => { setMode(nextMode); void window.sentry.setMode(nextMode); },
      onMotionScore: setMotionScore,
      onConnection: setCameraConnected,
      onBufferSeconds: setBufferSeconds,
      onPendingSave: setPendingSave,
      onMessage: setMessage,
      onOwnerState: setOwnerEnrolled,
      onEventSaved: () => void loadEvents()
    });
    monitorRef.current = monitor;
    const removeQuitHandler = window.sentry.onPrepareQuit(async () => {
      setBusy(true);
      setMessage('正在保存当前事件并退出…');
      try { await monitor.disarmAndFlush(); monitor.stop(); }
      catch (error) { setBusy(false); throw error; }
    });
    const video = videoRef.current;
    const onSettings = (event: Event) => {
      const next = (event as CustomEvent<SentrySettings>).detail;
      monitor.configure(next);
      setSettings(next);
      void loadEvents();
    };
    const onEventsChanged = () => void loadEvents();
    window.addEventListener('sentry:events-changed', onEventsChanged);
    window.addEventListener('sentry:settings-changed', onSettings);
    if (video) void window.sentry.getSettings().then(async (next) => {
      if (disposed) return;
      monitor.configure(next);
      setSettings(next);
      await monitor.start(video);
    }).catch((error: Error) => { if (!disposed) setMessage(describeStartError(error)); });
    return () => {
      disposed = true;
      removeQuitHandler();
      window.removeEventListener('sentry:settings-changed', onSettings);
      window.removeEventListener('sentry:events-changed', onEventsChanged);
      monitor.stop();
    };
  }, [loadEvents]);

  useEffect(() => {
    const onToggle = () => toggleMode();
    window.addEventListener('sentry:tray-toggle', onToggle);
    return () => window.removeEventListener('sentry:tray-toggle', onToggle);
  });

  const selectTab = (tab: AppTab) => {
    setActiveTab(tab);
  };

  const toggleMode = () => {
    const nextMode: SentryMode = mode === 'disarmed' ? 'armed' : 'disarmed';
    monitorRef.current?.setMode(nextMode);
  };

  const retrySave = async () => {
    setBusy(true);
    try { await monitorRef.current?.retrySave(); }
    catch { /* The monitor retains the clip and displays the storage failure. */ }
    finally { setBusy(false); }
  };

  const enrollOwner = async () => {
    if (!videoRef.current) return;
    setBusy(true);
    try { await monitorRef.current?.enrollOwner(videoRef.current); }
    finally { setBusy(false); }
  };

  const clearOwner = async () => {
    try { await monitorRef.current?.clearOwner(); }
    catch { /* The monitor has already displayed the storage failure. */ }
  };

  const clearAllData = async () => {
    setBusy(true);
    try {
      await monitorRef.current?.disarmAndFlush();
      await window.sentry.clearAllData();
      await monitorRef.current?.clearOwner();
      await loadEvents();
      setMessage('所有本地人脸和哨兵事件已清除');
    } finally { try { await loadEvents(); } finally { setBusy(false); } }
  };

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">S</span><span>Sentry</span></div>
      <div className="status-card">
        <div className={`status-dot ${mode}`} />
        <div><strong>{modeLabels[mode]}</strong><span>{message}</span></div>
      </div>
      <button className={`primary-button ${mode !== 'disarmed' ? 'armed' : ''}`} disabled={busy || pendingSave} onClick={toggleMode}>
        {mode === 'disarmed' ? '开启哨兵' : '关闭哨兵'}
      </button>
      {pendingSave && <button className="secondary-button" disabled={busy} onClick={() => void retrySave()}>重试保存事件</button>}
      <section className="control-section">
        <div className="section-heading"><span>主人识别</span><span className={`pill ${ownerEnrolled ? 'pill-green' : ''}`}>{ownerEnrolled ? '已录入' : '未录入'}</span></div>
        <p className="helper">只有确认画面中的所有人都是主人时，系统才会忽略变化。</p>
        <button className="secondary-button" onClick={enrollOwner} disabled={busy}>{busy ? '正在录入…' : '录入主人脸'}</button>
        <button className="text-button" onClick={clearOwner} disabled={busy || !ownerEnrolled}>删除主人脸数据</button>
      </section>
      <section className="control-section metrics">
        <div className="section-heading"><span>实时状态</span></div>
        <div className="metric-row"><span>变化分数</span><strong>{motionScore.toFixed(3)}</strong></div>
        <div className="metric-row"><span>前置录像</span><strong>{cameraConnected ? bufferSeconds >= 30 ? '30 秒就绪' : `${bufferSeconds}/30 秒` : '等待摄像头'}</strong></div>
        <div className="metric-row"><span>事件数量</span><strong>{events.length}</strong></div>
      </section>
      <div className="sidebar-footer">本地处理 · 不上传视频</div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div><p className="eyebrow">LOCAL SECURITY MONITOR</p><h1>{activeTab === 'overview' ? '监控总览' : activeTab === 'history' ? '哨兵历史' : '设置'}</h1></div><button className="icon-button" onClick={() => void window.sentry.quit()} aria-label="退出">×</button></header>
      <div className="page-tabs" role="tablist" aria-label="哨兵页面" onKeyDown={(event) => {
        const tabs: AppTab[] = ['overview', 'history', 'settings'];
        let nextTab: AppTab;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          nextTab = tabs[(tabs.indexOf(activeTab) + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        } else if (event.key === 'Home') nextTab = 'overview';
        else if (event.key === 'End') nextTab = 'settings';
        else return;
        event.preventDefault();
        selectTab(nextTab);
        document.getElementById(`tab-${nextTab}`)?.focus();
      }}>
        <button id="tab-overview" role="tab" aria-selected={activeTab === 'overview'} aria-controls="panel-overview" tabIndex={activeTab === 'overview' ? 0 : -1} onClick={() => selectTab('overview')}>监控总览</button>
        <button id="tab-history" role="tab" aria-selected={activeTab === 'history'} aria-controls="panel-history" tabIndex={activeTab === 'history' ? 0 : -1} onClick={() => selectTab('history')}>哨兵历史<span className="tab-count" aria-label={`${events.length} 条事件`}>{events.length}</span></button>
        <button id="tab-settings" role="tab" aria-selected={activeTab === 'settings'} aria-controls="panel-settings" tabIndex={activeTab === 'settings' ? 0 : -1} onClick={() => selectTab('settings')}>设置</button>
      </div>
      {/* Keep the camera element mounted so tab changes never stop monitoring. */}
      <div id="panel-overview" className="overview-panel" role="tabpanel" aria-labelledby="tab-overview" hidden={activeTab !== 'overview'}>
        <section className="preview-card"><video ref={videoRef} className="preview" muted playsInline /><div className="preview-overlay"><span className="live-badge"><i /> LIVE</span><span className="camera-label">已接入摄像头</span></div></section>
      </div>
      <div id="panel-history" className="history-panel" role="tabpanel" aria-labelledby="tab-history" hidden={activeTab !== 'history'}>
        <HistoryPanel retentionDays={settings.retentionDays} events={events} active={activeTab === 'history'} onEventsChanged={loadEvents} />
      </div>
      <div id="panel-settings" className="settings-panel" role="tabpanel" aria-labelledby="tab-settings" hidden={activeTab !== 'settings'}>
        <SettingsPanel cameraConnected={cameraConnected} active={activeTab === 'settings'} settings={settings} disabled={busy} onClearData={clearAllData} />
      </div>
    </main>
  </div>;
}

export default App;
