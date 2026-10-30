import type { EventClassification, RecognitionResult, SentryMode } from '../../shared/types';
import { FaceEngine } from './face-engine';
import { MotionDetector } from './motion-detector';

interface MonitorCallbacks {
  onMode: (mode: SentryMode) => void;
  onMotionScore: (score: number) => void;
  onMessage: (message: string) => void;
  onOwnerState: (enrolled: boolean) => void;
  onEventSaved: () => void;
}

interface ActiveEvent {
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  chunks: Blob[];
  endsAt: number;
}

export class CameraMonitor {
  private readonly faceEngine = new FaceEngine();
  private readonly motionDetector = new MotionDetector();
  private readonly callbacks: MonitorCallbacks;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private recorderHeader: Blob | null = null;
  private recentChunks: Blob[] = [];
  private activeEvent: ActiveEvent | null = null;
  private eventTimer: number | null = null;
  private tickHandle: number | null = null;
  private analysisBusy = false;
  private lastAnalysisAt = 0;
  private mode: SentryMode = 'disarmed';

  constructor(callbacks: MonitorCallbacks) {
    this.callbacks = callbacks;
  }

  async start(video: HTMLVideoElement): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false
    });
    video.srcObject = this.stream;
    await video.play();
    await this.faceEngine.load();
    this.callbacks.onOwnerState(this.faceEngine.hasOwner());
    this.startRecorder();
    this.tickHandle = window.setInterval(() => void this.tick(video), 250);
    this.callbacks.onMessage('摄像头已连接');
  }

  stop(): void {
    if (this.tickHandle !== null) window.clearInterval(this.tickHandle);
    this.tickHandle = null;
    this.recorder?.stop();
    this.recorder = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  setMode(mode: SentryMode): void {
    this.mode = mode;
    this.motionDetector.reset();
    this.callbacks.onMode(mode);
  }

  getMode(): SentryMode {
    return this.mode;
  }

  async enrollOwner(video: HTMLVideoElement): Promise<boolean> {
    const descriptor = await this.faceEngine.enroll(video);
    const success = descriptor !== null;
    this.callbacks.onOwnerState(success || this.faceEngine.hasOwner());
    this.callbacks.onMessage(success ? '主人脸录入成功' : '没有检测到清晰人脸');
    return success;
  }

  async clearOwner(): Promise<void> {
    await this.faceEngine.clearOwner();
    this.callbacks.onOwnerState(false);
    this.callbacks.onMessage('已删除主人脸数据');
  }

  private startRecorder(): void {
    if (!this.stream) return;
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(MediaRecorder.isTypeSupported);
    if (!mimeType) throw new Error('当前系统不支持 WebM 录像');
    this.recorder = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: 2_500_000 });
    this.recorder.ondataavailable = (event) => {
      if (!event.data.size) return;
      if (!this.recorderHeader) this.recorderHeader = event.data;
      this.recentChunks.push(event.data);
      while (this.recentChunks.length > 32) this.recentChunks.shift();
      if (this.activeEvent && Date.now() <= this.activeEvent.endsAt) {
        this.activeEvent.chunks.push(event.data);
      }
    };
    this.recorder.onerror = () => this.callbacks.onMessage('录像发生错误');
    this.recorder.start(1000);
  }

  private async tick(video: HTMLVideoElement): Promise<void> {
    const score = this.motionDetector.score(video);
    this.callbacks.onMotionScore(score);
    if (score < this.motionDetector.threshold || this.analysisBusy || Date.now() - this.lastAnalysisAt < 800) return;
    this.lastAnalysisAt = Date.now();
    this.analysisBusy = true;
    try {
      const result = await this.faceEngine.analyze(video);
      if (this.mode !== 'armed' && this.mode !== 'recording') return;
      if (result.faceCount > 0 && result.unknownFaceCount === 0 && result.ownerFaceCount === result.faceCount) {
        this.callbacks.onMessage('检测到主人，已忽略本次变化');
        return;
      }
      const classification: EventClassification = result.faceCount === 0
        ? 'motion-without-person'
        : result.ownerFaceCount > 0 && result.unknownFaceCount > 0
          ? 'mixed-people'
          : 'unknown-person';
      this.beginOrExtendEvent(classification, result.bestDistance);
    } catch {
      this.callbacks.onMessage('人脸分析失败，已按未知事件处理');
      this.beginOrExtendEvent('unknown-person');
    } finally {
      this.analysisBusy = false;
    }
  }

  private beginOrExtendEvent(classification: EventClassification, confidence?: number): void {
    const now = Date.now();
    if (this.activeEvent) {
      this.activeEvent.endsAt = now + 60_000;
      this.scheduleEventFinish(this.activeEvent.id);
      this.setMode('recording');
      return;
    }

    const id = crypto.randomUUID();
    this.activeEvent = {
      id,
      createdAt: new Date().toISOString(),
      classification,
      confidence,
      chunks: [this.recorderHeader, ...this.recentChunks].filter((chunk): chunk is Blob => chunk !== null),
      endsAt: now + 60_000
    };
    this.setMode('recording');
    this.callbacks.onMessage('检测到事件，正在录制');
    this.scheduleEventFinish(id);
  }

  private scheduleEventFinish(id: string): void {
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.eventTimer = window.setTimeout(() => void this.finishEvent(id), 60_100);
  }

  private async finishEvent(id: string): Promise<void> {
    if (!this.activeEvent || this.activeEvent.id !== id) return;
    const event = this.activeEvent;
    this.activeEvent = null;
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.eventTimer = null;
    const blob = new Blob(event.chunks, { type: this.recorder?.mimeType || 'video/webm' });
    const video = await blob.arrayBuffer();
    const thumbnail = await this.captureThumbnail();
    await window.sentry.saveEvent({
      id: event.id,
      createdAt: event.createdAt,
      classification: event.classification,
      confidence: event.confidence,
      video,
      thumbnail
    });
    this.setMode('armed');
    this.callbacks.onMessage('事件已保存');
    this.callbacks.onEventSaved();
  }

  private async captureThumbnail(): Promise<ArrayBuffer | undefined> {
    if (!this.stream) return undefined;
    const video = document.createElement('video');
    video.srcObject = this.stream;
    await video.play().catch(() => undefined);
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    video.pause();
    video.srcObject = null;
    return blob ? blob.arrayBuffer() : undefined;
  }
}
