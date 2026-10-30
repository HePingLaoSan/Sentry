import { contextBridge, ipcRenderer } from 'electron';
import type { EventPayload, SentryBridge, SentryEvent, SentryMode } from '../shared/types';

const bridge: SentryBridge = {
  getEvents: () => ipcRenderer.invoke('events:list'),
  readVideo: (id: string) => ipcRenderer.invoke('events:read-video', id),
  readThumbnail: (id: string) => ipcRenderer.invoke('events:read-thumbnail', id),
  saveEvent: (payload: EventPayload) => ipcRenderer.invoke('events:save', payload),
  deleteEvent: (id: string) => ipcRenderer.invoke('events:delete', id),
  deleteAllEvents: () => ipcRenderer.invoke('events:delete-all'),
  getOwnerDescriptor: () => ipcRenderer.invoke('owner:get'),
  saveOwnerDescriptor: (descriptor: number[]) => ipcRenderer.invoke('owner:save', descriptor),
  clearOwnerDescriptor: () => ipcRenderer.invoke('owner:clear'),
  setMode: (mode: SentryMode) => ipcRenderer.invoke('app:set-mode', mode),
  showWindow: () => ipcRenderer.invoke('app:show-window'),
  quit: () => ipcRenderer.invoke('app:quit')
};

contextBridge.exposeInMainWorld('sentry', bridge);


ipcRenderer.on('tray:toggle', () => {
  window.dispatchEvent(new Event('sentry:tray-toggle'));
});

ipcRenderer.send('renderer:ready');
