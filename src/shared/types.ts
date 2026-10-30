export type SentryMode = 'disarmed' | 'armed' | 'recording';

export type EventClassification =
  | 'unknown-person'
  | 'mixed-people'
  | 'motion-without-person'
  | 'camera-anomaly';

export interface SentryEvent {
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  videoFile: string;
  thumbnailFile?: string;
}

export interface EventPayload {
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  video: ArrayBuffer;
  thumbnail?: ArrayBuffer;
}

export interface RecognitionResult {
  faceCount: number;
  ownerFaceCount: number;
  unknownFaceCount: number;
  bestDistance?: number;
}

export interface SentryBridge {
  getEvents(): Promise<SentryEvent[]>;
  readVideo(id: string): Promise<ArrayBuffer>;
  readThumbnail(id: string): Promise<ArrayBuffer | null>;
  saveEvent(payload: EventPayload): Promise<SentryEvent>;
  deleteEvent(id: string): Promise<void>;
  deleteAllEvents(): Promise<void>;
  getOwnerDescriptor(): Promise<number[] | null>;
  saveOwnerDescriptor(descriptor: number[]): Promise<void>;
  clearOwnerDescriptor(): Promise<void>;
  setMode(mode: SentryMode): Promise<void>;
  showWindow(): Promise<void>;
  quit(): Promise<void>;
}
