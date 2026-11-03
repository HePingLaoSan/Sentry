import { useEffect, useRef, useState } from 'react';
import type { SystemStatus } from '../../shared/types';
import type { SentrySettings } from '../../shared/settings';

const sizeLabel = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
const permissionLabels: Record<string, string> = { granted: '已授权', denied: '未授权', restricted: '受系统限制', 'not-determined': '尚未授权', unknown: '未知' };

export function SettingsPanel({ active, settings, disabled, cameraConnected, onClearData }: {
  active: boolean; settings: SentrySettings; disabled: boolean; cameraConnected: boolean; onClearData: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(settings);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const [confirmation, setConfirmation] = useState<'retention' | 'clear' | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const refresh = () => void window.sentry.getSystemStatus().then((next) => { if (!disposed) setStatus(next); }).catch(() => { if (!disposed) setNotice('无法读取系统状态，请稍后重试。'); });
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [active]);
  useEffect(() => {
    if (confirmation && !dialog.current?.open) dialog.current?.showModal();
    else if (!confirmation) dialog.current?.close();
  }, [confirmation]);

  async function requestSave() {
    setWorking(true);
    setNotice('');
    try {
      const latest = await window.sentry.getSystemStatus();
      setStatus(latest);
      if (latest.retentionCleanupPaused || draft.retentionDays < settings.retentionDays) setConfirmation('retention');
      else await save();
    } catch { setNotice('无法确认当前保存期限，尚未保存设置，请稍后重试。'); }
    finally { setWorking(false); }
  }

  async function save() {
    setWorking(true);
    setNotice('');
    setConfirmation(null);
    try {
      setDraft(await window.sentry.saveSettings(draft));
      setStatus(await window.sentry.getSystemStatus());
      setNotice('设置已保存，录制时长用于之后新触发的事件。');
    } catch (error) { setNotice(`设置保存失败：${error instanceof Error ? error.message : '请重试'}`); }
    finally { setWorking(false); }
  }

  async function clear() {
    setWorking(true);
    try {
      await onClearData();
      setStatus(await window.sentry.getSystemStatus());
      setNotice('本地主人人脸和全部事件已清除，哨兵保持撤防。');
    } catch (error) { setNotice(`清除失败：${error instanceof Error ? error.message : '请重试'}`); }
    finally { setWorking(false); setConfirmation(null); }
  }

  const locked = disabled || working;
  return <div className="settings-content">
    <section className="settings-card">
      <div className="settings-card-heading"><h2>监控与保存</h2><span>仅存储在本机</span></div>
      <form onSubmit={(event) => { event.preventDefault(); void requestSave(); }}>
        <fieldset disabled={locked} className="settings-fields">
          <label className="setting-row"><span><strong>事件通知</strong><small>事件保存后发送 macOS 通知。</small></span><input type="checkbox" checked={draft.notificationsEnabled} onChange={(event) => setDraft({ ...draft, notificationsEnabled: event.target.checked })} /></label>
          <label className="setting-row"><span><strong>通知提示音</strong><small>通知开启时可播放系统提示音。</small></span><input type="checkbox" checked={draft.notificationSoundEnabled} disabled={!draft.notificationsEnabled} onChange={(event) => setDraft({ ...draft, notificationSoundEnabled: event.target.checked })} /></label>
          <label className="setting-row"><span><strong>登录后自动启动</strong><small>关闭窗口后继续运行，可通过菜单栏重新打开。</small></span><input type="checkbox" checked={draft.launchAtLogin} onChange={(event) => setDraft({ ...draft, launchAtLogin: event.target.checked })} /></label>
          <label className="setting-row"><span><strong>最短后录制时长</strong><small>首次触发后至少录制所选时长；持续活动后安静约 30 秒再结束。主动撤防会立即保存。</small></span><span className="setting-number"><input aria-label="最短后录制时长" type="number" required min="30" max="600" step="1" value={draft.postTriggerSeconds} onChange={(event) => setDraft({ ...draft, postTriggerSeconds: Number(event.target.value) })} />秒</span></label>
          <label className="setting-row"><span><strong>事件保存期限</strong><small>到期后自动删除录像与缩略图，重要事件请先导出。</small></span><span className="setting-number"><input aria-label="事件保存期限" type="number" required min="1" max="365" step="1" value={draft.retentionDays} onChange={(event) => setDraft({ ...draft, retentionDays: Number(event.target.value) })} />天</span></label>
        </fieldset>
        <div className="settings-save"><button className="history-action" type="button" disabled={locked} onClick={() => setDraft(settings)}>还原未保存更改</button><button className="primary-button" type="submit" disabled={locked}>{working ? '正在处理…' : '保存设置'}</button></div>
      </form>
    </section>
    {notice && <p className="history-notice settings-notice" role="status">{notice}</p>}
    {status?.settingsWarning && <p className="history-notice settings-notice" role="alert">{status.settingsWarning}</p>}
    <section className="settings-card">
      <div className="settings-card-heading"><h2>设备、权限与存储</h2><span>每 5 秒更新</span></div>
      <dl className="settings-status-grid">
        <div><dt>摄像头连接</dt><dd>{cameraConnected ? '已连接' : '未连接'}</dd></div>
        <div><dt>摄像头权限</dt><dd>{status ? permissionLabels[status.cameraPermission] ?? status.cameraPermission : '正在读取…'}</dd></div>
        <div><dt>登录后台启动</dt><dd>{status ? !status.packaged ? '开发模式' : status.loginAtStartup ? '已启用' : '未启用' : '正在读取…'}</dd></div>
        <div><dt>本机可用空间</dt><dd className={status?.lowStorage ? 'storage-warning' : ''}>{status ? sizeLabel(status.availableBytes) : '正在读取…'}</dd></div>
        <div><dt>事件占用空间</dt><dd>{status ? sizeLabel(status.eventBytes) : '正在读取…'}</dd></div>
        <div><dt>系统通知能力</dt><dd>{status ? status.notificationsSupported ? '系统支持' : '系统不支持' : '正在读取…'}</dd></div>
      </dl>
      {status?.lowStorage && <p className="settings-help storage-warning" role="alert">可用空间不足 500 MB，请导出录像并释放空间。系统不会为腾空间而删除未到期的事件。</p>}
      <p className="settings-help">摄像头授权和登录后台权限由 macOS 管理。系统通知是否允许显示，可在系统设置中查看。</p>
      <button className="history-action" onClick={() => void window.sentry.openCameraSettings().catch(() => setNotice('无法打开系统设置，请手动前往“隐私与安全性 → 摄像头”。'))}>打开摄像头权限设置</button>
    </section>
    <section className="settings-card">
      <div className="settings-card-heading"><h2>清除本地数据</h2></div>
      <p className="settings-help">清除主人人脸特征及全部哨兵事件。操作前会撤防并保存正在录制的片段，再一并清除。已导出的副本和应用设置会保留。</p>
      <button className="history-action danger" disabled={locked} onClick={() => setConfirmation('clear')}>清除所有人脸与事件</button>
    </section>
    <dialog ref={dialog} className="delete-dialog" aria-labelledby="settings-confirm-title" onCancel={(event) => { event.preventDefault(); if (!working) setConfirmation(null); }}>
      <h2 id="settings-confirm-title">{confirmation === 'clear' ? '清除所有本地人脸与事件？' : status?.retentionCleanupPaused ? `按 ${draft.retentionDays} 天恢复过期清理？` : `将事件保存期限缩短为 ${draft.retentionDays} 天？`}</h2>
      <p>{confirmation === 'clear' ? '主人人脸特征、全部录像和缩略图将永久删除，哨兵会保持撤防。此操作无法恢复。' : status?.retentionCleanupPaused ? '无法确认原来的保存期限。恢复后，超出当前期限的事件将自动删除。请先取消并导出需要保留的录像。' : '超出新期限的事件将自动删除。请先取消并导出需要保留的录像。'}</p>
      <div className="dialog-actions"><button className="history-action" autoFocus disabled={working} onClick={() => setConfirmation(null)}>取消</button><button className="history-action danger-solid" disabled={working} onClick={() => confirmation === 'clear' ? void clear() : void save()}>{working ? '正在处理…' : confirmation === 'clear' ? '确认清除' : '确认保存'}</button></div>
    </dialog>
  </div>;
}
