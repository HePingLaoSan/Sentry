import { useEffect, useRef, useState } from 'react';
import type { EventClassification, SentryEvent } from '../../shared/types';
import { formatVideoTime } from '../../shared/event-timeline';
import { EventThumbnail } from './EventThumbnail';

const labels: Record<EventClassification, string> = {
  'unknown-person': '未知人员', 'mixed-people': '主人和未知人员',
  'motion-without-person': '画面变化', 'camera-anomaly': '摄像头异常'
};
const dateLabel = (value: string) => new Date(value).toLocaleString('zh-CN');

export function HistoryPanel({ events, active, onEventsChanged, retentionDays }: {
  events: SentryEvent[]; active: boolean; retentionDays: number; onEventsChanged: () => Promise<void>;
}) {
  const playback = useRef<HTMLVideoElement>(null);
  const openRequest = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const [selectedEvent, setSelectedEvent] = useState<SentryEvent | null>(null);
  const [videoURL, setVideoURL] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [deletion, setDeletion] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => () => { openRequest.current += 1; }, []);
  useEffect(() => () => { if (videoURL) URL.revokeObjectURL(videoURL); }, [videoURL]);
  useEffect(() => { if (!active) playback.current?.pause(); }, [active, videoURL]);
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = checked.size > 0 && checked.size < events.length;
  }, [checked, events.length, managing]);
  useEffect(() => {
    const existing = new Set(events.map((event) => event.id));
    setChecked((previous) => new Set([...previous].filter((id) => existing.has(id))));
    if (selectedEvent && !existing.has(selectedEvent.id)) resetPlayback();
  }, [events]);
  useEffect(() => {
    if (deletion && !dialog.current?.open) dialog.current?.showModal();
    else if (!deletion) dialog.current?.close();
  }, [deletion]);

  function resetPlayback() {
    openRequest.current += 1;
    playback.current?.pause();
    setSelectedEvent(null);
    setVideoURL(null);
    setVideoError(null);
    setVideoLoading(false);
    setReady(false);
    setCurrentTime(0);
    setDuration(0);
  }

  async function openEvent(event: SentryEvent) {
    const request = ++openRequest.current;
    playback.current?.pause();
    setSelectedEvent(event);
    setVideoURL(null);
    setVideoError(null);
    setVideoLoading(true);
    setReady(false);
    setCurrentTime(0);
    setDuration(event.durationSeconds ?? 0);
    try {
      const buffer = await window.sentry.readVideo(event.id);
      if (request !== openRequest.current) return;
      setVideoURL(URL.createObjectURL(new Blob([buffer], { type: event.videoFile.endsWith('.mp4') ? 'video/mp4' : 'video/webm' })));
    } catch (error) {
      if (request === openRequest.current) setVideoError(`无法读取录像：${error instanceof Error ? error.message : '文件可能已损坏'}`);
    } finally {
      if (request === openRequest.current) setVideoLoading(false);
    }
  }

  function requestDeletion(ids: string[]) {
    if (!ids.length || deleting) return;
    setNotice('');
    // Snapshot the scope: a new recording arriving during confirmation is preserved.
    setDeletion([...ids]);
  }

  async function confirmDeletion() {
    if (!deletion || deleting) return;
    setDeleting(true);
    try {
      await window.sentry.deleteEvents(deletion);
      if (selectedEvent && deletion.includes(selectedEvent.id)) resetPlayback();
      setChecked((previous) => new Set([...previous].filter((id) => !deletion.includes(id))));
      setNotice(`已删除 ${deletion.length} 条事件及其录像、缩略图`);
      setDeletion(null);
    } catch (error) {
      setNotice(`删除失败：${error instanceof Error ? error.message : '请重试'}`);
      setDeletion(null);
    } finally {
      try { await onEventsChanged(); }
      catch { setNotice('无法刷新事件列表，请重新打开应用查看。'); }
      setDeleting(false);
    }
  }

  async function exportSelected() {
    if (!selectedEvent || exporting) return;
    setExporting(true);
    setNotice('');
    try {
      if (await window.sentry.exportEvent(selectedEvent.id)) setNotice('MP4 录像已导出');
    } catch (error) {
      setNotice(`导出失败：${error instanceof Error ? error.message : '请检查保存位置'}`);
    } finally { setExporting(false); }
  }

  function seek(seconds: number) {
    if (!playback.current || !ready || !Number.isFinite(seconds)) return;
    const time = Math.max(0, Math.min(seconds, duration));
    playback.current.currentTime = time;
    setCurrentTime(time);
  }

  function updateDuration() {
    const value = playback.current?.duration;
    if (value && Number.isFinite(value)) setDuration(value);
  }

  const moments = (selectedEvent?.moments ?? []).filter((moment) => Number.isFinite(moment.offsetSeconds) && moment.offsetSeconds >= 0);
  const canSeek = ready && duration > 0 && !videoError;

  return <>
    <div className="history-heading">
      <div><h2>历史事件</h2><p>画面、关键时刻与录像，集中查看。事件保留 {retentionDays} 天。</p></div>
      <div className="history-actions"><span className="event-count">共 {events.length} 条</span><button className="history-action" aria-pressed={managing} disabled={deleting} onClick={() => { setManaging(!managing); setChecked(new Set()); }}>{managing ? '完成管理' : '管理事件'}</button></div>
    </div>
    {notice && <p className="history-notice" role="status">{notice}</p>}
    <div className="history-workspace">
      <section className="history-list-panel" aria-label="历史事件列表">
        <div className="history-list-heading"><strong>事件记录</strong><span>{managing ? `已选 ${checked.size} 条` : '最新在前'}</span></div>
        {managing && <div className="selection-toolbar">
          <label><input ref={selectAll} type="checkbox" aria-label="全选事件" checked={events.length > 0 && checked.size === events.length} disabled={!events.length || deleting} onChange={(e) => setChecked(e.target.checked ? new Set(events.map((event) => event.id)) : new Set())} />全选</label>
          <button className="history-action danger" disabled={!checked.size || deleting} onClick={() => requestDeletion([...checked])}>删除所选</button>
          <button className="history-action danger" disabled={!events.length || deleting} onClick={() => requestDeletion(events.map((event) => event.id))}>清空历史</button>
        </div>}
        <div className="history-list-scroll" tabIndex={0} aria-label="滚动浏览历史事件">
          {events.length === 0 ? <div className="history-list-empty"><strong>暂无哨兵历史</strong><span>触发后的事件会显示在这里。</span></div> : <ul className="event-list">
            {events.map((event) => <li className={`event-row ${selectedEvent?.id === event.id ? 'selected' : ''}`} key={event.id}>
              {managing && <input className="event-checkbox" type="checkbox" aria-label={`选择 ${dateLabel(event.createdAt)} 的事件`} disabled={deleting} checked={checked.has(event.id)} onChange={(e) => { const next = new Set(checked); e.target.checked ? next.add(event.id) : next.delete(event.id); setChecked(next); }} />}
              <button className="event-select" aria-pressed={selectedEvent?.id === event.id} onClick={() => void openEvent(event)}>
                <EventThumbnail event={event} />
                <span className="event-row-info"><strong>{labels[event.classification]}</strong><time dateTime={event.createdAt}>{dateLabel(event.createdAt)}</time><span className="event-meta">{event.durationSeconds ? formatVideoTime(event.durationSeconds) : '录像'}{event.moments?.length ? ` · ${event.moments.length} 个关键时刻` : ''}</span></span>
              </button>
              {!managing && <button className="event-delete" disabled={deleting} aria-label={`删除 ${dateLabel(event.createdAt)} 的${labels[event.classification]}事件`} onClick={() => requestDeletion([event.id])}><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg></button>}
            </li>)}
          </ul>}
        </div>
      </section>
      <section className="history-player" aria-label="事件回放" aria-busy={videoLoading}>
        <div className="history-player-heading"><div><h2>{selectedEvent ? labels[selectedEvent.classification] : '事件回放'}</h2><p>{selectedEvent ? dateLabel(selectedEvent.createdAt) : '选择事件以查看录像'}</p></div><div className="history-actions"><span className="playback-label">本地录像</span>{selectedEvent && <button className="history-action" disabled={exporting || deleting} onClick={() => void exportSelected()}>{exporting ? '正在导出…' : '导出 MP4'}</button>}</div></div>
        <div className="history-video-stage">
          {videoLoading ? <div className="player-placeholder" role="status"><strong>正在加载事件录像…</strong></div>
            : videoError ? <div className="player-placeholder player-error" role="alert"><strong>暂时无法播放</strong><p>{videoError}</p></div>
            : videoURL ? <video key={videoURL} ref={playback} controls autoPlay src={videoURL} aria-label="所选事件录像" onLoadedMetadata={() => { setReady(true); updateDuration(); }} onDurationChange={updateDuration} onTimeUpdate={() => setCurrentTime(playback.current?.currentTime ?? 0)} onError={() => { setReady(false); setVideoError('这条事件视频无法解码，可能是旧版本生成的损坏文件。'); }} />
            : <div className="player-placeholder"><svg className="player-placeholder-symbol" viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="5" y="9" width="38" height="30" rx="6" stroke="currentColor" strokeWidth="2" /><path d="m21 18 10 6-10 6V18Z" fill="currentColor" /></svg><strong>{events.length ? '选择一条事件开始回放' : '等待第一条事件'}</strong><p>点击左侧画面，录像将在这里显示。</p></div>}
        </div>
        {selectedEvent ? <div className="event-timeline" aria-label="事件关键时刻时间轴">
          <div className="timeline-heading"><strong>关键时刻 <span>{moments.length ? `${moments.length} 处` : ''}</span></strong><span>{formatVideoTime(currentTime)} / {formatVideoTime(duration)}</span></div>
          <div className="timeline-rail"><input type="range" min="0" max={duration || 1} step="0.05" value={Math.min(currentTime, duration)} disabled={!canSeek} aria-label="录像播放进度" aria-valuetext={formatVideoTime(currentTime)} onChange={(e) => seek(Number(e.target.value))} />
            <div className="timeline-markers">{duration > 0 && moments.map((moment, index) => <button key={index} className={`timeline-marker ${moment.kind}`} style={{ left: `${Math.min(100, moment.offsetSeconds / duration * 100)}%` }} disabled={!canSeek} title={`${formatVideoTime(moment.offsetSeconds)} ${moment.kind === 'trigger' ? '首次触发' : '后续活动'} · ${labels[moment.classification]}`} aria-label={`跳转到 ${formatVideoTime(moment.offsetSeconds)} ${moment.kind === 'trigger' ? '首次触发' : '后续活动'}`} onClick={() => seek(moment.offsetSeconds)} />)}</div>
          </div>
          {moments.length ? <div className="moment-list" aria-label="关键时刻列表">{moments.map((moment, index) => <button key={index} className={`moment-chip ${moment.kind}`} disabled={!canSeek} onClick={() => seek(moment.offsetSeconds)}><time>{formatVideoTime(moment.offsetSeconds)}</time><span>{moment.kind === 'trigger' ? '首次触发' : '后续活动'} · {labels[moment.classification]}</span></button>)}</div>
            : <p className="timeline-empty">旧事件未记录关键时刻，可通过播放进度浏览录像。</p>}
        </div> : <p className="history-player-footer">列表独立滚动，回放区域始终可见。</p>}
      </section>
    </div>
    <dialog ref={dialog} className="delete-dialog" aria-labelledby="delete-title" aria-describedby="delete-description" onCancel={(e) => { e.preventDefault(); if (!deleting) setDeletion(null); }}>
      <h2 id="delete-title">删除 {deletion?.length ?? 0} 条哨兵事件？</h2><p id="delete-description">所选事件的录像和缩略图也会从本机删除，删除后无法恢复。</p>
      <div className="dialog-actions"><button className="history-action" autoFocus disabled={deleting} onClick={() => setDeletion(null)}>取消</button><button className="history-action danger-solid" disabled={deleting} onClick={() => void confirmDeletion()}>{deleting ? '正在删除…' : '确认删除'}</button></div>
    </dialog>
  </>;
}
