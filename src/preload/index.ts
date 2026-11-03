import { contextBridge, ipcRenderer } from 'electron';
import type { EventPayload, SentryBridge, SentryEvent, SentryMode } from '../shared/types';

const bridge: SentryBridge = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  getSystemStatus: () => ipcRenderer.invoke('system:status'),
  openCameraSettings: () => ipcRenderer.invoke('system:camera-settings'),
  clearAllData: () => ipcRenderer.invoke('data:clear'),
  getEvents: () => ipcRenderer.invoke('events:list'),
  exportEvent: (id: string) => ipcRenderer.invoke('events:export', id),
  readVideo: (id: string) => ipcRenderer.invoke('events:read-video', id),
  readThumbnail: (id: string) => ipcRenderer.invoke('events:read-thumbnail', id),
  saveEvent: (payload: EventPayload) => ipcRenderer.invoke('events:save', payload),
  deleteEvent: (id: string) => ipcRenderer.invoke('events:delete', id),
  deleteAllEvents: () => ipcRenderer.invoke('events:delete-all'),
  deleteEvents: (ids: string[]) => ipcRenderer.invoke('events:delete-many', ids),
  getOwnerDescriptor: () => ipcRenderer.invoke('owner:get'),
  saveOwnerDescriptor: (descriptor: number[]) => ipcRenderer.invoke('owner:save', descriptor),
  clearOwnerDescriptor: () => ipcRenderer.invoke('owner:clear'),
  setMode: (mode: SentryMode) => ipcRenderer.invoke('app:set-mode', mode),
  showWindow: () => ipcRenderer.invoke('app:show-window'),
  onPrepareQuit: (handler) => {
    const listener = async (_event: Electron.IpcRendererEvent, requestId: number) => {
      try {
        await handler();
        ipcRenderer.send('app:quit-prepared', { requestId });
      } catch (error) {
        ipcRenderer.send('app:quit-prepared', { requestId, error: error instanceof Error ? error.message : String(error) });
      }
    };
    ipcRenderer.on('app:prepare-quit', listener);
    ipcRenderer.send('renderer:quit-ready', true);
    return () => {
      ipcRenderer.removeListener('app:prepare-quit', listener);
      ipcRenderer.send('renderer:quit-ready', false);
    };
  },
  quit: () => ipcRenderer.invoke('app:quit')
};

contextBridge.exposeInMainWorld('sentry', bridge);


ipcRenderer.on('tray:toggle', () => {
  window.dispatchEvent(new Event('sentry:tray-toggle'));
});

ipcRenderer.send('renderer:ready');

ipcRenderer.on('settings:changed', (_event, settings) => {
  window.dispatchEvent(new CustomEvent('sentry:settings-changed', { detail: settings }));
});

ipcRenderer.on('events:changed', () => window.dispatchEvent(new Event('sentry:events-changed')));
