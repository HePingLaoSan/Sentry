import type { CameraInfo, EventClassification, EventMoment, EventPayload, SentryMode } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import type { SentrySettings } from '../../shared/settings';
import { appendEventMoment } from '../../shared/event-timeline';
import { decideRecognition } from '../../shared/decision';
import { FaceEngine } from './face-engine';
import { MotionDetector } from './motion-detector';
import { describeSaveError } from './monitor-errors';

interface MonitorCallbacks {
  onMode: (mode: SentryMode) => void;
  onMotionScore: (score: number) => void;
  onMessage: (message: string) => void;
  onOwnerState: (enrolled: boolean) => void;
  onEventSaved: () => void;
  onConnection?: (connected: boolean) => void;
  onBufferSeconds?: (seconds: number) => void;
  onPendingSave?: (pending: boolean) => void;
}

interface RecorderSession {
  recorder: MediaRecorder;
  chunks: Blob[];
  completion: Promise<Blob | null>;
  rotationTimer: number | null;
  startedAt: string;
  startedAtMonotonic: number;
}

interface FrameObservation {
  at: number;
  monotonic: number;
  frame: HTMLCanvasElement;
}

interface PendingRecording {
  id: string;
  payload: EventPayload | null;
  ready: Promise<EventPayload>;
}

interface ActiveEvent {
  session: RecorderSession;
  id: string;
  createdAt: string;
  classification: EventClassification;
  confidence?: number;
  endsAt: number;
  minimumEndsAt: number;
  camera?: CameraInfo;
  recordingStartedAt: string;
  startedAtMonotonic: number;
  moments: EventMoment[];
  thumbnail: Promise<ArrayBuffer | undefined>;
}

const RECORDER_SESSION_MS = 30_000;
const QUIET_WINDOW_MS = 30_000;

export class CameraMonitor {
  private readonly faceEngine = new FaceEngine();
  private readonly motionDetector = new MotionDetector();
  private readonly callbacks: MonitorCallbacks;
  private stream: MediaStream | null = null;
  private previewVideo: HTMLVideoElement | null = null;
  private lifecycle = 0;
  private modeRevision = 0;
  private armed = false;
  private recorderSession: RecorderSession | null = null;
  private previousSession: RecorderSession | null = null;
  private settings: SentrySettings = { ...DEFAULT_SETTINGS };
  private finalization: Promise<void> | null = null;
  private saveError: Error | null = null;
  private pendingRecordings: PendingRecording[] = [];

  private get pendingSave(): EventPayload | null { return this.pendingRecordings[0]?.payload ?? null; }
  private activeEvent: ActiveEvent | null = null;
  private eventTimer: number | null = null;
  private tickHandle: number | null = null;
  private analysisBusy = false;
  private pendingObservations: FrameObservation[] = [];
  private activeObservation: FrameObservation | null = null;
  private lastAnalysisAt = 0;
  private mode: SentryMode = 'disarmed';

  constructor(callbacks: MonitorCallbacks) {
    this.callbacks = callbacks;
  }

  async start(video: HTMLVideoElement): Promise<void> {
    const armed = this.armed;
    this.stop();
    this.armed = armed;
    const lifecycle = this.lifecycle;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false
      });
      if (lifecycle !== this.lifecycle) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (lifecycle !== this.lifecycle) return;
        this.callbacks.onConnection?.(false);
        if (this.armed) this.beginOrExtendEvent(video, 'camera-anomaly');
        void this.disarmAndFlush().then(() => {
          if (lifecycle !== this.lifecycle) return;
          this.stop();
          this.publishMode('disarmed');
          this.callbacks.onMessage('摄像头连接已中断，已撤防。请重新连接后重启应用。');
        }, () => {
          if (lifecycle !== this.lifecycle) return;
          this.stop();
          this.publishMode('disarmed');
          this.callbacks.onMessage(`摄像头已断开，事件尚未保存：${describeSaveError(this.saveError)}。请先重试保存。`);
        });
      }, { once: true });
      this.previewVideo = video;
      video.srcObject = stream;
      await video.play();
      if (lifecycle !== this.lifecycle) return;
      await this.faceEngine.load();
      if (lifecycle !== this.lifecycle) return;
      this.callbacks.onOwnerState(this.faceEngine.hasOwner());
      this.startRecorder();
      this.tickHandle = window.setInterval(() => void this.tick(video), 250);
      this.publishMode(this.armed ? 'armed' : 'disarmed');
      this.callbacks.onConnection?.(true);
      this.callbacks.onMessage('摄像头已连接');
    } catch (error) {
      if (lifecycle !== this.lifecycle) return;
      this.stop();
      this.publishMode('disarmed');
      throw error;
    }
  }

  stop(): void {
    this.lifecycle += 1;
    this.modeRevision += 1;
    this.armed = false;
    this.mode = 'disarmed';
    this.callbacks.onConnection?.(false);
    this.callbacks.onBufferSeconds?.(0);
    if (this.tickHandle !== null) window.clearInterval(this.tickHandle);
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.tickHandle = null;
    this.eventTimer = null;
    const activeSession = this.activeEvent?.session;
    this.activeEvent = null;
    if (activeSession?.recorder.state === 'recording') activeSession.recorder.stop();
    this.analysisBusy = false;
    this.clearPendingObservations();
    this.activeObservation = null;
    this.lastAnalysisAt = 0;
    this.clearRecorderRotation(this.recorderSession);
    this.clearRecorderRotation(this.previousSession);
    if (this.previousSession?.recorder.state === 'recording') this.previousSession.recorder.stop();
    this.previousSession = null;
    if (this.recorderSession?.recorder.state === 'recording') this.recorderSession.recorder.stop();
    this.recorderSession = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.previewVideo) {
      this.previewVideo.pause();
      this.previewVideo.srcObject = null;
      this.previewVideo = null;
    }
  }

  setMode(mode: SentryMode): void {
    if (mode !== 'disarmed' && (this.saveError || this.pendingRecordings.length >= 2)) {
      this.callbacks.onMessage('有尚未保存的事件，请先重试保存后再开启哨兵。');
      return;
    }
    this.modeRevision += 1;
    this.clearPendingObservations();
    this.activeObservation = null;
    this.armed = mode !== 'disarmed';
    this.motionDetector.reset();
    this.publishMode(this.armed ? (this.activeEvent ? 'recording' : 'armed') : 'disarmed');
    // An explicit disarm saves the current clip, but must stay disarmed after it finishes.
    if (!this.armed && this.activeEvent) void this.finishEvent(this.activeEvent.id);
  }

  configure(settings: SentrySettings): void {
    this.settings = { ...settings };
  }

  async disarmAndFlush(): Promise<void> {
    const existingFailure = this.saveError !== null;
    this.setMode('disarmed');
    if (existingFailure && !this.finalization) await this.retrySave();
    else await this.finalization;
    if (this.saveError) throw this.saveError;
  }

  retrySave(): Promise<void> {
    if (this.finalization) return this.finalization;
    if (!this.pendingRecordings.length) return this.saveError ? Promise.reject(this.saveError) : Promise.resolve();
    this.saveError = null;
    return this.writePendingRecordings();
  }

  private writePendingRecordings(): Promise<void> {
    if (this.finalization) return this.finalization;
    if (this.saveError) return Promise.reject(this.saveError);
    const task = this.persistPendingRecordings();
    this.finalization = task;
    const clear = () => { if (this.finalization === task) this.finalization = null; };
    void task.then(clear, clear);
    return task;
  }

  private async persistPendingRecordings(): Promise<void> {
    const lifecycle = this.lifecycle;
    try {
      while (this.pendingRecordings.length) {
        const pending = this.pendingRecordings[0];
        const payload = await pending.ready;
        pending.payload = payload;
        await window.sentry.saveEvent(payload);
        if (this.pendingRecordings[0] === pending) this.pendingRecordings.shift();
        if (lifecycle === this.lifecycle) this.callbacks.onEventSaved();
      }
      this.saveError = null;
      if (lifecycle !== this.lifecycle) return;
      this.callbacks.onPendingSave?.(false);
      this.callbacks.onMessage('事件已保存');
    } catch (error) {
      this.saveError = error instanceof Error ? error : new Error('未知错误');
      if (lifecycle === this.lifecycle) {
        // Closing a newer in-progress event appends it after the failed clip.
        // Neither event is overwritten while storage is unavailable.
        this.setMode('disarmed');
        this.callbacks.onPendingSave?.(true);
        this.callbacks.onMessage(`事件保存失败：${describeSaveError(this.saveError)}。录像暂存内存，请保持应用打开并重试保存。`);
      }
      throw this.saveError;
    }
  }

  private publishMode(mode: SentryMode): void {
    this.mode = mode;
    this.callbacks.onMode(mode);
  }

  getMode(): SentryMode {
    return this.mode;
  }

  async enrollOwner(video: HTMLVideoElement): Promise<boolean> {
    try {
      const descriptor = await this.faceEngine.enroll(video);
      const success = descriptor !== null;
      this.callbacks.onOwnerState(success || this.faceEngine.hasOwner());
      this.callbacks.onMessage(success ? '主人脸录入成功' : '没有检测到清晰人脸');
      return success;
    } catch (error) {
      this.callbacks.onOwnerState(this.faceEngine.hasOwner());
      this.callbacks.onMessage(`主人脸录入失败：${error instanceof Error ? error.message : '请重试'}`);
      return false;
    }
  }

  async clearOwner(): Promise<void> {
    try {
      await this.faceEngine.clearOwner();
      this.callbacks.onOwnerState(false);
      this.callbacks.onMessage('已删除主人脸数据');
    } catch (error) {
      this.callbacks.onMessage(`删除主人脸失败：${error instanceof Error ? error.message : '请重试'}`);
      throw error;
    }
  }

  private startRecorder(): void {
    if (!this.stream || this.stream.getVideoTracks().every((track) => track.readyState === 'ended') || this.recorderSession) return;
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(MediaRecorder.isTypeSupported);
    if (!mimeType) throw new Error('当前系统不支持 WebM 录像');

    const recorder = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: 2_500_000 });
    let complete!: (blob: Blob | null) => void;
    const completion = new Promise<Blob | null>((resolve) => { complete = resolve; });
    const session: RecorderSession = { recorder, chunks: [], completion, rotationTimer: null,
      startedAt: new Date().toISOString(), startedAtMonotonic: performance.now() };
    this.recorderSession = session;
    recorder.ondataavailable = (event) => {
      if (event.data.size) session.chunks.push(event.data);
    };
    recorder.addEventListener('stop', () => {
      complete(session.chunks.length ? new Blob(session.chunks, { type: recorder.mimeType }) : null);
    }, { once: true });
    recorder.onerror = () => {
      if (this.recorderSession === session || this.previousSession === session || this.activeEvent?.session === session) this.callbacks.onMessage('录像发生错误');
    };
    // Do not use a timeslice here. Individual MediaRecorder chunks are not
    // guaranteed to be independently concatenable into a valid WebM file.
    // The complete session Blob is emitted when the recorder stops.
    recorder.start();
    this.scheduleRecorderRotation(session);
  }

  private scheduleRecorderRotation(session: RecorderSession, delay = RECORDER_SESSION_MS): void {
    this.clearRecorderRotation(session);
    session.rotationTimer = window.setTimeout(() => {
      if (this.recorderSession !== session) return;
      if (this.analysisBusy) { this.scheduleRecorderRotation(session, 250); return; }
      void this.rotateRecorder(session);
    }, delay);
  }

  private async rotateRecorder(session: RecorderSession): Promise<void> {
    if (this.recorderSession !== session) return;
    const discarded = this.previousSession;
    this.clearRecorderRotation(session);
    this.previousSession = session;
    this.recorderSession = null;
    // Keep the preceding complete session alive until the next rotation. On a
    // trigger it always covers the last 30 seconds, including the boundary.
    this.startRecorder();
    await this.stopRecorder(discarded);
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
    if (session.recorder.state !== 'inactive') session.recorder.stop();
    // The recorder may turn inactive before its final dataavailable/stop events.
    // Always await the original completion promise, including automatic stops.
    return session.completion;
  }

  private async tick(video: HTMLVideoElement): Promise<void> {
    if (!this.stream) return;
    const oldest = this.previousSession ?? this.recorderSession;
    this.callbacks.onBufferSeconds?.(oldest ? Math.min(30, Math.floor((performance.now() - oldest.startedAtMonotonic) / 1000)) : 0);
    const lifecycle = this.lifecycle;
    const modeRevision = this.modeRevision;
    const score = this.motionDetector.score(video);
    this.callbacks.onMotionScore(score);
    if (!this.armed) return;
    if (score >= this.motionDetector.threshold) {
      const observed: FrameObservation = { at: Date.now(), monotonic: performance.now(), frame: this.captureFrame(video) };
      if (this.pendingObservations.length < 8) this.pendingObservations.push(observed);
      else {
        // When inference cannot keep up, uncertainty must not become an owner
        // exemption. Preserve the earliest pending evidence and bound memory.
        if (!this.activeEvent) this.beginOrExtendEvent(video, 'unknown-person', undefined, this.activeObservation ?? this.pendingObservations[0]);
        this.beginOrExtendEvent(video, 'unknown-person', undefined, observed);
        observed.frame.width = 0;
        observed.frame.height = 0;
        this.callbacks.onMessage('画面变化较快，已按未知事件记录');
      }
    }
    if (this.analysisBusy || Date.now() - this.lastAnalysisAt < 250) return;
    const observation = this.pendingObservations.shift();
    if (!observation) return;
    this.activeObservation = observation;
    this.lastAnalysisAt = Date.now();
    this.analysisBusy = true;
    try {
      const result = await this.faceEngine.analyze(observation.frame);
      if (lifecycle !== this.lifecycle || modeRevision !== this.modeRevision || !this.armed) return;
      const decision = decideRecognition(result);
      if (!decision.shouldTrigger) {
        this.callbacks.onMessage('检测到主人，已忽略本次变化');
        return;
      }
      this.beginOrExtendEvent(video, decision.classification ?? 'unknown-person', result.bestDistance, observation);
    } catch {
      if (lifecycle !== this.lifecycle || modeRevision !== this.modeRevision || !this.armed) return;
      this.callbacks.onMessage('人脸分析失败，已按未知事件处理');
      if (this.mode === 'armed' || this.mode === 'recording') this.beginOrExtendEvent(video, 'unknown-person', undefined, observation);
    } finally {
      // Release the snapshot's backing surface after analysis and synchronous
      // thumbnail copying, rather than waiting for detached-canvas collection.
      observation.frame.width = 0;
      observation.frame.height = 0;
      if (this.activeObservation === observation) this.activeObservation = null;
      if (lifecycle === this.lifecycle) this.analysisBusy = false;
    }
  }

  private clearPendingObservations(): void {
    for (const observation of this.pendingObservations) { observation.frame.width = 0; observation.frame.height = 0; }
    this.pendingObservations = [];
  }

  private beginOrExtendEvent(video: HTMLVideoElement, classification: EventClassification, confidence?: number, observation?: FrameObservation): void {
    if (!this.armed || !this.stream) return;
    const now = observation?.at ?? Date.now();
    const observedMonotonic = observation?.monotonic ?? performance.now();
    if (this.activeEvent) {
      this.activeEvent.moments = appendEventMoment(this.activeEvent.moments, classification,
        (observedMonotonic - this.activeEvent.startedAtMonotonic) / 1000, new Date(now).toISOString());
      this.activeEvent.endsAt = Math.max(this.activeEvent.endsAt, this.activeEvent.minimumEndsAt, now + QUIET_WINDOW_MS);
      this.scheduleEventFinish(this.activeEvent.id);
      this.publishMode('recording');
      return;
    }

    // Lend the oldest full session to this event; the independent rolling
    // pair keeps capturing the next event's pre-roll throughout recording,
    // encoding and disk writes.
    this.startRecorder();
    const session = this.previousSession ?? this.recorderSession;
    if (!session) return;
    if (this.previousSession === session) this.previousSession = null;
    if (this.recorderSession === session) this.recorderSession = null;
    this.clearRecorderRotation(session);
    this.startRecorder();
    const id = crypto.randomUUID();
    this.activeEvent = {
      session,
      id,
      createdAt: new Date(now).toISOString(),
      classification,
      confidence,
      camera: this.stream.getVideoTracks()[0] ? {
        label: this.stream.getVideoTracks()[0].label || '已接入摄像头',
        ...(({ deviceId, width, height }) => ({ deviceId, width, height }))(this.stream.getVideoTracks()[0].getSettings())
      } : undefined,
      minimumEndsAt: now + this.settings.postTriggerSeconds * 1000,
      recordingStartedAt: session.startedAt,
      startedAtMonotonic: session.startedAtMonotonic,
      moments: appendEventMoment([], classification, (observedMonotonic - session.startedAtMonotonic) / 1000, new Date(now).toISOString()),
      thumbnail: this.captureThumbnail(observation?.frame ?? this.captureFrame(video)).catch(() => undefined),
      endsAt: now + Math.max(this.settings.postTriggerSeconds * 1000, QUIET_WINDOW_MS)
    };
    this.publishMode('recording');
    this.callbacks.onMessage('检测到事件，正在录制');
    this.scheduleEventFinish(id);
  }

  private scheduleEventFinish(id: string): void {
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    if (!this.activeEvent || this.activeEvent.id !== id) return;
    this.eventTimer = window.setTimeout(() => void this.finishEvent(id), Math.max(0, this.activeEvent.endsAt - Date.now()) + 100);
  }

  private finishEvent(id: string): Promise<void> {
    if (!this.activeEvent || this.activeEvent.id !== id) return this.finalization ?? Promise.resolve();
    const event = this.activeEvent;
    this.activeEvent = null;
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.eventTimer = null;
    const pending: PendingRecording = { id: event.id, payload: null, ready: this.prepareRecording(event) };
    void pending.ready.catch(() => undefined);
    // Store the slot before preparing its Blob so completion order cannot
    // reorder events. The writer retains failed slots for an explicit retry.
    this.pendingRecordings.push(pending);
    this.publishMode(this.armed ? 'armed' : 'disarmed');
    if (this.pendingRecordings.length >= 2 && this.armed) {
      // At most two closed clips await storage. Stop accepting new events
      // explicitly rather than growing an unbounded in-memory video queue.
      this.setMode('disarmed');
      this.callbacks.onMessage('录像保存较慢，已暂停布防。保存完成后可重新开启哨兵。');
    }
    // Timer/UI callers receive a settled completion; quit checks saveError
    // and manual retries receive the actual storage rejection.
    return this.writePendingRecordings().catch(() => undefined);
  }

  private async prepareRecording(event: ActiveEvent): Promise<EventPayload> {
    const durationSeconds = (performance.now() - event.startedAtMonotonic) / 1000;
    const blob = await this.stopRecorder(event.session);
    if (!blob) throw new Error('录像为空');
    return {
      id: event.id,
      createdAt: event.createdAt,
      classification: event.classification,
      confidence: event.confidence,
      camera: event.camera,
      videoMimeType: event.session.recorder.mimeType.includes('mp4') ? 'video/mp4' : 'video/webm',
      trimStartSeconds: Math.max(0, (event.moments[0]?.offsetSeconds ?? 0) - RECORDER_SESSION_MS / 1000),
      recordingStartedAt: event.recordingStartedAt,
      durationSeconds,
      moments: event.moments,
      video: await blob.arrayBuffer(),
      thumbnail: await event.thumbnail
    };
  }

  private captureFrame(video: HTMLVideoElement): HTMLCanvasElement {
    const frame = document.createElement('canvas');
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext('2d')?.drawImage(video, 0, 0);
    return frame;
  }

  private async captureThumbnail(frame: HTMLCanvasElement): Promise<ArrayBuffer | undefined> {
    if (!frame.width || !frame.height) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(640, frame.width);
    canvas.height = Math.round(canvas.width * frame.height / frame.width);
    canvas.getContext('2d')?.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? blob.arrayBuffer() : undefined;
  }
}
