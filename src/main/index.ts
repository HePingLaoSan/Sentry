import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, Notification, powerSaveBlocker, protocol, safeStorage, shell, systemPreferences, Tray } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { EventStore } from './event-store';
import { VideoProcessor } from './video-processor';
import { SettingsStore } from './settings-store';
import { QuitCoordinator } from './quit-coordinator';
import type { EventPayload, SentryMode } from '../shared/types';

const mainDir = __dirname;
const rendererDir = path.resolve(mainDir, '../renderer');
protocol.registerSchemesAsPrivileged([
  { scheme: 'sentry', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'sentry-model', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let quitPreparationReady = false;
let quitRequestId = 0;
const quitCoordinator = new QuitCoordinator();
let monitoringPowerBlocker: number | null = null;
let currentMode: SentryMode = 'disarmed';
let eventStore: EventStore;
let settingsStore: SettingsStore;
let cleanupTimer: ReturnType<typeof setInterval> | null = null;
const trayIconDataURL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKUlEQVR42mOQV9f4TwlmABFP398hCw9iA05+zcOKRw0YWQYMwaRMCQYABQYO9ppq/o4AAAAASUVORK5CYII=';

function registerAppProtocol(): void {
  protocol.handle('sentry', async (request) => {
    const requestURL = new URL(request.url);
    const requestedPath = decodeURIComponent(requestURL.pathname === '/' ? '/index.html' : requestURL.pathname);
    const filePath = path.resolve(rendererDir, `.${requestedPath}`);
    if (filePath !== rendererDir && !filePath.startsWith(`${rendererDir}${path.sep}`)) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  protocol.handle('sentry-model', async (request) => {
    const requestURL = new URL(request.url);
    const requestedPath = decodeURIComponent(requestURL.pathname);
    const filePath = path.resolve(rendererDir, `.${requestedPath}`);
    if (filePath !== rendererDir && !filePath.startsWith(`${rendererDir}${path.sep}`)) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'Sentry',
    webPreferences: {
      preload: path.join(mainDir, '../preload/index.mjs'),
      contextIsolation: true,
      // Camera analysis and event timers must continue while the window is hidden.
      backgroundThrottling: false,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      window.hide();
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(path.join(mainDir, '../renderer/index.html'));
  }
  return window;
}

function updateTray(): void {
  if (!tray) return;
  const label = currentMode === 'armed' ? '已布防' : currentMode === 'recording' ? '录制中' : '已撤防';
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Sentry · ${label}`, enabled: false },
    { type: 'separator' },
    { label: currentMode === 'disarmed' ? '开启哨兵' : '关闭哨兵', click: () => mainWindow?.webContents.send('tray:toggle') },
    { label: '打开主窗口', click: () => showWindow() },
    { type: 'separator' },
    { label: '退出 Sentry', click: () => app.quit() }
  ]));
}

function showWindow(): void {
  mainWindow?.show();
  mainWindow?.focus();
}

function registerIpc(): void {
  ipcMain.handle('settings:get', () => settingsStore.get());
  ipcMain.handle('settings:save', async (_event, input: unknown) => {
    const settings = await settingsStore.save(input);
    mainWindow?.webContents.send('settings:changed', settings);
    try {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, args: ['--hidden'] });
      await eventStore.cleanupExpired();
      mainWindow?.webContents.send('events:changed');
    } catch (error) {
      settingsStore.warning = `设置已保存，但系统应用或过期清理失败：${error instanceof Error ? error.message : '请重试'}`;
    }
    return settings;
  });
  ipcMain.handle('system:status', async () => ({
    cameraPermission: systemPreferences.getMediaAccessStatus('camera'),
    loginAtStartup: app.getLoginItemSettings().openAtLogin,
    packaged: app.isPackaged,
    notificationsSupported: Notification.isSupported(),
    ...(await eventStore.storageStatus()),
    retentionCleanupPaused: settingsStore.retentionDaysForCleanup() === null, settingsWarning: settingsStore.warning
  }));
  ipcMain.handle('system:camera-settings', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Camera'));
  ipcMain.handle('data:clear', () => eventStore.clearAllData());
  ipcMain.handle('events:list', () => eventStore.list());
  ipcMain.handle('events:read-video', async (_event, id: string) => {
    const data = await eventStore.readVideo(id);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  });
  ipcMain.handle('events:export', async (_request, id: string) => {
    const event = eventStore.list().find((item) => item.id === id);
    if (!event) throw new Error('事件不存在');
    const date = event.createdAt.replace(/[:.]/g, '-');
    const options = { title: '导出哨兵事件', defaultPath: path.join(app.getPath('downloads'), `Sentry-${date}.mp4`),
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }], properties: ['createDirectory', 'showOverwriteConfirmation'] as ('createDirectory' | 'showOverwriteConfirmation')[] };
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    await eventStore.exportVideo(id, result.filePath);
    return true;
  });
  ipcMain.handle('events:read-thumbnail', async (_event, id: string) => {
    const data = await eventStore.readThumbnail(id);
    return data ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : null;
  });
  ipcMain.handle('events:save', async (_event, payload: EventPayload) => {
    const event = await eventStore.save(payload);
    const settings = settingsStore.get();
    if (settings.notificationsEnabled && Notification.isSupported()) {
      new Notification({ title: 'Sentry 检测到事件', silent: !settings.notificationSoundEnabled, body: event.classification === 'motion-without-person' ? '检测到画面变化' : '检测到未知人员' }).show();
    }
    return event;
  });
  ipcMain.handle('events:delete', (_event, id: string) => eventStore.delete(id));
  ipcMain.handle('events:delete-all', () => eventStore.deleteAll());
  ipcMain.handle('events:delete-many', (_event, ids: string[]) => eventStore.deleteMany(ids));
  ipcMain.handle('owner:get', () => eventStore.getOwnerDescriptor());
  ipcMain.handle('owner:save', (_event, descriptor: number[]) => eventStore.saveOwnerDescriptor(descriptor));
  ipcMain.handle('owner:clear', () => eventStore.clearOwnerDescriptor());
  ipcMain.handle('app:set-mode', (_event, mode: SentryMode) => {
    currentMode = mode;
    if (mode !== 'disarmed' && monitoringPowerBlocker === null) {
      monitoringPowerBlocker = powerSaveBlocker.start('prevent-app-suspension');
    } else if (mode === 'disarmed' && monitoringPowerBlocker !== null) {
      powerSaveBlocker.stop(monitoringPowerBlocker);
      monitoringPowerBlocker = null;
    }
    updateTray();
  });
  ipcMain.handle('app:show-window', () => showWindow());
  ipcMain.handle('app:quit', () => { app.quit(); });
  ipcMain.on('renderer:quit-ready', (event, ready: boolean) => {
    if (event.sender === mainWindow?.webContents) quitPreparationReady = ready;
  });
  ipcMain.on('renderer:ready', () => mainWindow?.webContents.send('app:mode', currentMode));
}

app.whenReady().then(async () => {
  // Accessory apps keep their windows and menu bar entry without a Dock icon.
  if (process.platform === 'darwin') app.setActivationPolicy('accessory');
  const dataRoot = path.join(app.getPath('userData'), 'sentry-data');
  settingsStore = new SettingsStore(dataRoot);
  await settingsStore.initialize();
  eventStore = new EventStore(dataRoot, safeStorage, new VideoProcessor(), () => settingsStore.retentionDaysForCleanup(), { clearCache: async () => { await mainWindow?.webContents.session.clearCache(); } });
  await eventStore.initialize();
  registerAppProtocol();
  registerIpc();
  mainWindow = createWindow();
  tray = new Tray(nativeImage.createFromDataURL(trayIconDataURL));
  tray.setToolTip('Sentry');
  updateTray();
  if (!process.argv.includes('--hidden')) showWindow();

  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: settingsStore.get().launchAtLogin, args: ['--hidden'] });
  }

  cleanupTimer = setInterval(() => {
    void eventStore.cleanupExpired().then(() => { mainWindow?.webContents.send('events:changed'); }).catch((error: Error) => { settingsStore.warning = `过期清理失败：${error.message}`; });
  }, 60 * 60 * 1000);
  app.on('activate', showWindow);
}).catch(async (error: Error) => {
  await dialog.showMessageBox({ type: 'error', title: 'Sentry 启动失败', message: '无法安全打开本地数据，应用已停止启动。', detail: error.message, buttons: ['退出'] });
  quitting = true;
  app.quit();
});

app.on('window-all-closed', () => { /* Keep the tray process alive. */ });

function prepareRendererForQuit(): Promise<void> {
  const contents = mainWindow?.webContents;
  if (!contents || contents.isDestroyed() || !quitPreparationReady) return Promise.resolve();
  const requestId = ++quitRequestId;
  return new Promise((resolve, reject) => {
    const done = (error?: string) => {
      clearTimeout(timeout);
      ipcMain.removeListener('app:quit-prepared', receive);
      error ? reject(new Error(error)) : resolve();
    };
    const receive = (event: Electron.IpcMainEvent, result: { requestId: number; error?: string }) => {
      if (event.sender === contents && result.requestId === requestId) done(result.error);
    };
    const timeout = setTimeout(() => done('等待当前录像保存超时，应用保持打开。'), 120_000);
    ipcMain.on('app:quit-prepared', receive);
    contents.send('app:prepare-quit', requestId);
  });
}

app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  void quitCoordinator.request(prepareRendererForQuit, () => {
    quitting = true;
    if (monitoringPowerBlocker !== null) powerSaveBlocker.stop(monitoringPowerBlocker);
    if (cleanupTimer) clearInterval(cleanupTimer);
    app.quit();
  }).catch(async (error: Error) => {
    showWindow();
    await dialog.showMessageBox({ type: 'error', title: '暂时无法退出', message: '当前事件保存失败，应用保持打开。', detail: error.message, buttons: ['返回应用'] });
  });
});
