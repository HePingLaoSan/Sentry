import { app, BrowserWindow, ipcMain, Menu, nativeImage, net, Notification, protocol, Tray } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { EventStore } from './event-store';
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
let currentMode: SentryMode = 'disarmed';
let eventStore: EventStore;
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
    { label: '退出 Sentry', click: () => { quitting = true; app.quit(); } }
  ]));
}

function showWindow(): void {
  mainWindow?.show();
  mainWindow?.focus();
}

function registerIpc(): void {
  ipcMain.handle('events:list', () => eventStore.list());
  ipcMain.handle('events:read-video', async (_event, id: string) => {
    const data = await eventStore.readVideo(id);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  });
  ipcMain.handle('events:read-thumbnail', async (_event, id: string) => {
    const data = await eventStore.readThumbnail(id);
    return data ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : null;
  });
  ipcMain.handle('events:save', async (_event, payload: EventPayload) => {
    const event = await eventStore.save(payload);
    if (Notification.isSupported()) {
      new Notification({ title: 'Sentry 检测到事件', body: event.classification === 'motion-without-person' ? '检测到画面变化' : '检测到未知人员' }).show();
    }
    return event;
  });
  ipcMain.handle('events:delete', (_event, id: string) => eventStore.delete(id));
  ipcMain.handle('events:delete-all', () => eventStore.deleteAll());
  ipcMain.handle('owner:get', () => eventStore.getOwnerDescriptor());
  ipcMain.handle('owner:save', (_event, descriptor: number[]) => eventStore.saveOwnerDescriptor(descriptor));
  ipcMain.handle('owner:clear', () => eventStore.clearOwnerDescriptor());
  ipcMain.handle('app:set-mode', (_event, mode: SentryMode) => {
    currentMode = mode;
    updateTray();
  });
  ipcMain.handle('app:show-window', () => showWindow());
  ipcMain.handle('app:quit', () => { quitting = true; app.quit(); });
  ipcMain.on('renderer:ready', () => mainWindow?.webContents.send('app:mode', currentMode));
}

app.whenReady().then(async () => {
  eventStore = new EventStore();
  await eventStore.initialize();
  registerAppProtocol();
  registerIpc();
  mainWindow = createWindow();
  tray = new Tray(nativeImage.createFromDataURL(trayIconDataURL));
  tray.setToolTip('Sentry');
  updateTray();
  if (!process.argv.includes('--hidden')) showWindow();

  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
  }

  app.on('activate', showWindow);
});

app.on('window-all-closed', () => { /* Keep the tray process alive. */ });
