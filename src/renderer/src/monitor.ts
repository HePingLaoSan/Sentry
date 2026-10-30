import type { EventClassification, SentryMode } from '../../shared/types';
import { decideRecognition } from '../../shared/decision';
import { FaceEngine } from './face-engine';
import { MotionDetector } from './motion-detector';

interface MonitorCallbacks {
  onMode: (mode: SentryMode) => void;
  onMotionScore: (score: number) => void;
  onMessage: (message: string) => void;
  onOwnerState: (enrolled: boolean) => void;
  onEventSaved: () => void;
}

interface RecorderSession {
  recorder: MediaRecorder;
  chunks: Blob[];
  rotationTimer: number | null;
}

interface ActiveEvent {
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  endsAt: number;
}

const RECORDER_SESSION_MS = 30_000;
const EVENT_EXTENSION_MS = 60_000;

export class CameraMonitor {
  private readonly faceEngine = new FaceEngine();
  private readonly motionDetector = new MotionDetector();
  private readonly callbacks: MonitorCallbacks;
  private stream: MediaStream | null = null;
  private recorderSession: RecorderSession | null = null;
  private activeEvent: ActiveEvent | null = null;
  private eventTimer: number | null = null;
  private tickHandle: number | null = null;
  private analysisBusy = false;
  private lastAnalysisAt = 0;
  private finalizingEvent = false;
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
    this.clearRecorderRotation(this.recorderSession);
    if (this.recorderSession?.recorder.state === 'recording') this.recorderSession.recorder.stop();
    this.recorderSession = null;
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
    if (!this.stream || this.recorderSession) return;
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(MediaRecorder.isTypeSupported);
    if (!mimeType) throw new Error('当前系统不支持 WebM 录像');

    const recorder = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: 2_500_000 });
    const session: RecorderSession = { recorder, chunks: [], rotationTimer: null };
    this.recorderSession = session;
    recorder.ondataavailable = (event) => {
      if (event.data.size) session.chunks.push(event.data);
    };
    recorder.onerror = () => this.callbacks.onMessage('录像发生错误');
    // Do not use a timeslice here. Individual MediaRecorder chunks are not
    // guaranteed to be independently concatenable into a valid WebM file.
    // The complete session Blob is emitted when the recorder stops.
    recorder.start();
    this.scheduleRecorderRotation(session);
  }

  private scheduleRecorderRotation(session: RecorderSession): void {
    this.clearRecorderRotation(session);
    session.rotationTimer = window.setTimeout(() => {
      if (this.recorderSession !== session || this.activeEvent || this.finalizingEvent) return;
      void this.rotateRecorder(session);
    }, RECORDER_SESSION_MS);
  }

  private async rotateRecorder(session: RecorderSession): Promise<void> {
    if (this.recorderSession !== session || this.activeEvent || this.finalizingEvent) return;
    await this.stopRecorder(session);
    if (this.stream && !this.recorderSession) this.startRecorder();
  }

  private clearRecorderRotation(session: RecorderSession | null): void {
    if (session?.rotationTimer !== null && session?.rotationTimer !== undefined) {
      window.clearTimeout(session.rotationTimer);
      session.rotationTimer = null;
    }
  }

  private stopRecorder(session: RecorderSession | null): Promise<Blob | null> {
    if (!session) return Promise.resolve(null);
    this.clearRecorderRotation(session);
    if (this.recorderSession === session) this.recorderSession = null;
    if (session.recorder.state === 'inactive') {
      return Promise.resolve(session.chunks.length ? new Blob(session.chunks, { type: session.recorder.mimeType }) : null);
    }
    return new Promise((resolve) => {
      session.recorder.addEventListener('stop', () => {
        resolve(session.chunks.length ? new Blob(session.chunks, { type: session.recorder.mimeType }) : null);
      }, { once: true });
      session.recorder.stop();
    });
  }

  private async tick(video: HTMLVideoElement): Promise<void> {
    const score = this.motionDetector.score(video);
    this.callbacks.onMotionScore(score);
    if (score < this.motionDetector.threshold || this.analysisBusy || this.finalizingEvent || Date.now() - this.lastAnalysisAt < 800) return;
    this.lastAnalysisAt = Date.now();
    this.analysisBusy = true;
    try {
      const result = await this.faceEngine.analyze(video);
      if (this.mode !== 'armed' && this.mode !== 'recording') return;
      const decision = decideRecognition(result);
      if (!decision.shouldTrigger) {
        this.callbacks.onMessage('检测到主人，已忽略本次变化');
        return;
      }
      this.beginOrExtendEvent(decision.classification ?? 'unknown-person', result.bestDistance);
    } catch {
      this.callbacks.onMessage('人脸分析失败，已按未知事件处理');
      this.beginOrExtendEvent('unknown-person');
    } finally {
      this.analysisBusy = false;
    }
  }

  private beginOrExtendEvent(classification: EventClassification, confidence?: number): void {
    if (this.finalizingEvent) return;
    const now = Date.now();
    if (this.activeEvent) {
      this.activeEvent.endsAt = now + EVENT_EXTENSION_MS;
      this.scheduleEventFinish(this.activeEvent.id);
      this.setMode('recording');
      return;
    }

    // A rotation can briefly leave no active session. Start a fresh, valid
    // recording instead of constructing a file from unrelated MediaRecorder
    // fragments.
    this.startRecorder();
    const id = crypto.randomUUID();
    this.activeEvent = {
      id,
      createdAt: new Date().toISOString(),
      classification,
      confidence,
      endsAt: now + EVENT_EXTENSION_MS
    };
    this.clearRecorderRotation(this.recorderSession);
    this.setMode('recording');
    this.callbacks.onMessage('检测到事件，正在录制');
    this.scheduleEventFinish(id);
  }

  private scheduleEventFinish(id: string): void {
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.eventTimer = window.setTimeout(() => void this.finishEvent(id), EVENT_EXTENSION_MS + 100);
  }

  private async finishEvent(id: string): Promise<void> {
    if (!this.activeEvent || this.activeEvent.id !== id || this.finalizingEvent) return;
    const event = this.activeEvent;
    this.finalizingEvent = true;
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.eventTimer = null;

    try {
      const session = this.recorderSession;
      const blob = await this.stopRecorder(session);
      if (!blob) throw new Error('录像为空');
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
      this.callbacks.onMessage('事件已保存');
      this.callbacks.onEventSaved();
    } catch (error) {
      this.callbacks.onMessage(`事件保存失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      this.activeEvent = null;
      this.finalizingEvent = false;
      if (this.stream) this.startRecorder();
      this.setMode('armed');
    }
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
