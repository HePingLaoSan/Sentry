import type { SentrySettings } from './settings';
export type SentryMode = 'disarmed' | 'armed' | 'recording';

export type EventClassification =
  | 'unknown-person'
  | 'mixed-people'
  | 'motion-without-person'
  | 'camera-anomaly';

export interface EventMoment {
  /** Seconds from the start of this recording, including pre-trigger footage. */
  offsetSeconds: number;
  occurredAt: string;
  classification: EventClassification;
  kind: 'trigger' | 'activity';
}

export interface EventTimeline {
  recordingStartedAt?: string;
  durationSeconds?: number;
  moments?: EventMoment[];
}

export interface CameraInfo {
  label: string;
  deviceId?: string;
  width?: number;
  height?: number;
}

export interface SystemStatus {
  cameraPermission: string;
  loginAtStartup: boolean;
  packaged: boolean;
  notificationsSupported: boolean;
  availableBytes: number;
  eventBytes: number;
  lowStorage: boolean;
  retentionCleanupPaused: boolean;
  settingsWarning: string | null;
}

export interface SentryEvent extends EventTimeline {
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  camera?: CameraInfo;
  videoFile: string;
  thumbnailFile?: string;
}

export interface EventPayload extends EventTimeline {
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  camera?: CameraInfo;
  video: ArrayBuffer;
  /** Raw recorder data; main process converts new recordings to MP4. */
  videoMimeType?: 'video/webm' | 'video/mp4';
  trimStartSeconds?: number;
  thumbnail?: ArrayBuffer;
}

export interface RecognitionResult {
  personCount: number;
  unverifiedPersonCount: number;
  faceCount: number;
  ownerFaceCount: number;
  unknownFaceCount: number;
  bestDistance?: number;
}

export interface SentryBridge {
  getSettings(): Promise<SentrySettings>;
  saveSettings(settings: SentrySettings): Promise<SentrySettings>;
  getSystemStatus(): Promise<SystemStatus>;
  openCameraSettings(): Promise<void>;
  clearAllData(): Promise<void>;
  getEvents(): Promise<SentryEvent[]>;
  readVideo(id: string): Promise<ArrayBuffer>;
  exportEvent(id: string): Promise<boolean>;
  readThumbnail(id: string): Promise<ArrayBuffer | null>;
  saveEvent(payload: EventPayload): Promise<SentryEvent>;
  deleteEvent(id: string): Promise<void>;
  deleteAllEvents(): Promise<void>;
  deleteEvents(ids: string[]): Promise<void>;
  getOwnerDescriptor(): Promise<number[] | null>;
  saveOwnerDescriptor(descriptor: number[]): Promise<void>;
  clearOwnerDescriptor(): Promise<void>;
  setMode(mode: SentryMode): Promise<void>;
  showWindow(): Promise<void>;
  onPrepareQuit(handler: () => Promise<void>): () => void;
  quit(): Promise<void>;
}
