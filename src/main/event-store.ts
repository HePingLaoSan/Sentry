import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { EventVideoProcessor } from './video-processor';
import { parseEventMetadata } from './event-metadata.ts';
import { randomUUID } from 'node:crypto';
import type { EventPayload, SentryEvent } from '../shared/types';

interface EncryptionStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

interface StorageHooks {
  availableBytes?: () => Promise<number>;
  clearCache?: () => Promise<void>;
}

export class EventStore {
  private readonly root: string;
  private readonly eventsDir: string;
  private readonly metadataFile: string;
  private readonly ownerFile: string;
  private events: SentryEvent[] = [];
  private mutationQueue: Promise<unknown> = Promise.resolve();
  private readonly encryption: EncryptionStorage;
  private readonly videoProcessor?: EventVideoProcessor;
  private readonly retentionDays: () => number | null;
  private readonly storageHooks: StorageHooks;

  constructor(root: string, encryption: EncryptionStorage, videoProcessor?: EventVideoProcessor, retentionDays: () => number | null = () => 7, storageHooks: StorageHooks = {}) {
    this.root = root;
    this.encryption = encryption;
    this.videoProcessor = videoProcessor;
    this.retentionDays = retentionDays;
    this.storageHooks = storageHooks;
    this.eventsDir = path.join(this.root, 'events');
    this.metadataFile = path.join(this.root, 'events.json');
    this.ownerFile = path.join(this.root, 'owner-face.bin');
  }

  async initialize(): Promise<void> {
    await fs.mkdir(this.eventsDir, { recursive: true });
    try {
      const content = await fs.readFile(this.metadataFile, 'utf8');
      this.events = parseEventMetadata(JSON.parse(content));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('无法读取本地事件索引，已保留原文件并停止自动清理。请恢复 events.json 后重新打开应用。', { cause: error });
      }
      if ((await fs.readdir(this.eventsDir)).length > 0) {
        throw new Error('本地事件索引缺失，但录像目录中仍有文件，已停止自动清理。请恢复 events.json 后重新打开应用。');
      }
      this.events = [];
    }
    await this.recoverPendingDeletes();
    await this.cleanupExpired();
  }

  list(): SentryEvent[] {
    return [...this.events].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  save(payload: EventPayload): Promise<SentryEvent> {
    return this.mutate(() => this.saveEvent(payload));
  }

  private async saveEvent(payload: EventPayload): Promise<SentryEvent> {
    if (!/^[a-zA-Z0-9_-]+$/.test(payload.id)) throw new Error('Invalid event ID');
    await this.ensureStorage(payload.video.byteLength * (this.videoProcessor ? 3 : 1) + (payload.thumbnail?.byteLength ?? 0) + 1024 * 1024);
    const trimStartSeconds = payload.trimStartSeconds ?? 0;
    if (!Number.isFinite(trimStartSeconds) || trimStartSeconds < 0) throw new Error('Invalid trim duration');
    const rawExtension = payload.videoMimeType === 'video/mp4' ? 'mp4' : 'webm';
    const videoFile = `${payload.id}.${this.videoProcessor ? 'mp4' : rawExtension}`;
    const thumbnailFile = payload.thumbnail ? `${payload.id}.png` : undefined;
    if (this.videoProcessor) {
      const raw = path.join(this.eventsDir, `${payload.id}.source.${rawExtension}`);
      const converted = path.join(this.eventsDir, `${payload.id}.pending-write.mp4`);
      try {
        await fs.writeFile(raw, Buffer.from(payload.video));
        await this.videoProcessor.toMP4(raw, converted, trimStartSeconds);
        await fs.rename(converted, path.join(this.eventsDir, videoFile));
      } finally {
        await fs.rm(raw, { force: true });
        await fs.rm(converted, { force: true });
      }
    } else {
      await fs.writeFile(path.join(this.eventsDir, videoFile), Buffer.from(payload.video));
    }
    if (payload.thumbnail && thumbnailFile) {
      await fs.writeFile(path.join(this.eventsDir, thumbnailFile), Buffer.from(payload.thumbnail));
    }

    const event: SentryEvent = {
      id: payload.id,
      createdAt: payload.createdAt,
      classification: payload.classification,
      confidence: payload.confidence,
      camera: payload.camera,
      recordingStartedAt: payload.recordingStartedAt && this.videoProcessor
        ? new Date(Date.parse(payload.recordingStartedAt) + trimStartSeconds * 1000).toISOString() : payload.recordingStartedAt,
      durationSeconds: payload.durationSeconds === undefined ? undefined : Math.max(0, payload.durationSeconds - (this.videoProcessor ? trimStartSeconds : 0)),
      moments: payload.moments?.map((moment) => ({ ...moment,
        offsetSeconds: Math.max(0, moment.offsetSeconds - (this.videoProcessor ? trimStartSeconds : 0))
      })),
      videoFile,
      thumbnailFile
    };
    const next = [event, ...this.events.filter((item) => item.id !== event.id)];
    await this.persist(next);
    this.events = next;
    return event;
  }

  async readVideo(id: string): Promise<Buffer> {
    const event = this.events.find((item) => item.id === id);
    if (!event) throw new Error('Event not found');
    return fs.readFile(path.join(this.eventsDir, event.videoFile));
  }

  exportVideo(id: string, destination: string): Promise<void> {
    // Serialize with deletion so an export always reads the complete selected recording.
    return this.mutate(async () => {
      const event = this.events.find((item) => item.id === id);
      if (!event) throw new Error('事件不存在');
      const original = path.join(this.eventsDir, event.videoFile);
      if (path.resolve(original) === path.resolve(destination)) throw new Error('请选择原始录像以外的导出位置');
      const temporary = path.join(path.dirname(destination), `.sentry-export-${randomUUID()}.mp4`);
      try {
        if (event.videoFile.endsWith('.mp4')) await fs.copyFile(original, temporary);
        else if (this.videoProcessor) await this.videoProcessor.toMP4(original, temporary);
        else throw new Error('缺少 MP4 视频处理程序');
        await fs.rename(temporary, destination);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    });
  }

  async readThumbnail(id: string): Promise<Buffer | null> {
    const event = this.events.find((item) => item.id === id);
    if (!event?.thumbnailFile) return null;
    try {
      return await fs.readFile(path.join(this.eventsDir, event.thumbnailFile));
    } catch {
      return null;
    }
  }

  delete(id: string): Promise<void> {
    return this.deleteMany([id]);
  }

  deleteMany(ids: string[]): Promise<void> {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      return Promise.reject(new Error('Invalid event IDs'));
    }
    // Take a snapshot so callers cannot change a queued deletion's scope.
    const selected = new Set(ids);
    return this.mutate(() => this.removeEvents(selected));
  }

  deleteAll(): Promise<void> {
    return this.mutate(() => this.removeEvents(new Set(this.events.map((event) => event.id))));
  }

  private async removeEvents(ids: Set<string>): Promise<void> {
    const targets = this.events.filter((event) => ids.has(event.id));
    if (!targets.length) return;
    const staged: { original: string; pending: string }[] = [];
    const next = this.events.filter((event) => !ids.has(event.id));
    try {
      // Stage assets first, so failed metadata writes can restore the recordings.
      for (const event of targets) {
        for (const file of [event.videoFile, event.thumbnailFile]) {
          if (!file) continue;
          const original = path.join(this.eventsDir, file);
          const pending = `${original}.pending-delete`;
          try {
            await fs.rename(original, pending);
            staged.push({ original, pending });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
      }
      await this.persist(next);
    } catch (error) {
      for (const file of staged.reverse()) await fs.rename(file.pending, file.original);
      throw error;
    }
    this.events = next;
    for (const file of staged) await this.removeAbsoluteFile(file.pending);
  }

  private async recoverPendingDeletes(): Promise<void> {
    const referenced = new Set(this.events.flatMap((event) => [event.videoFile, event.thumbnailFile]));
    for (const file of await fs.readdir(this.eventsDir)) {
      if (!file.endsWith('.pending-delete')) continue;
      const original = file.slice(0, -'.pending-delete'.length);
      if (referenced.has(original)) {
        await fs.rename(path.join(this.eventsDir, file), path.join(this.eventsDir, original));
      } else {
        await this.removeAbsoluteFile(path.join(this.eventsDir, file));
      }
    }
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation);
    // An unsuccessful operation must not block later saves or deletions.
    this.mutationQueue = next.catch(() => undefined);
    return next;
  }

  async getOwnerDescriptor(): Promise<number[] | null> {
    try {
      const data = await fs.readFile(this.ownerFile);
      const encoded = data.toString('utf8');
      if (!this.encryption.isEncryptionAvailable()) return null;
      const decoded: unknown = JSON.parse(this.encryption.decryptString(Buffer.from(encoded, 'base64')));
      return this.isOwnerDescriptor(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }

  private isOwnerDescriptor(value: unknown): value is number[] {
    return Array.isArray(value) && value.length === 128 && value.every((item) => typeof item === 'number' && Number.isFinite(item));
  }

  saveOwnerDescriptor(descriptor: number[]): Promise<void> {
    if (!this.isOwnerDescriptor(descriptor)) return Promise.reject(new Error('主人脸特征无效，请重新录入'));
    const snapshot = [...descriptor];
    return this.mutate(async () => {
      if (!this.encryption.isEncryptionAvailable()) throw new Error('系统加密当前不可用，未保存主人脸。请稍后重试。');
      const data = this.encryption.encryptString(JSON.stringify(snapshot)).toString('base64');
      const temporary = `${this.ownerFile}.tmp`;
      try {
        await fs.writeFile(temporary, data, { encoding: 'utf8', mode: 0o600 });
        await fs.rename(temporary, this.ownerFile);
      } finally {
        await fs.rm(temporary, { force: true }).catch(() => undefined);
      }
    });
  }

  clearOwnerDescriptor(): Promise<void> {
    return this.mutate(() => this.removeAbsoluteFile(this.ownerFile));
  }

  clearAllData(): Promise<void> {
    return this.mutate(async () => {
      await this.removeEvents(new Set(this.events.map((event) => event.id)));
      await this.removeAbsoluteFile(this.ownerFile);
    });
  }

  cleanupExpired(): Promise<void> {
    return this.mutate(async () => {
      const retentionDays = this.retentionDays();
      if (retentionDays === null) return;
      if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) throw new Error('保存期限无效，已停止过期清理');
      const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
      const expired = this.events.filter((event) => Date.parse(event.createdAt) < cutoff);
      await this.removeEvents(new Set(expired.map((event) => event.id)));
    });
  }

  async storageStatus(): Promise<{ availableBytes: number; eventBytes: number; lowStorage: boolean }> {
    let eventBytes = 0;
    for (const event of this.list()) {
      for (const file of [event.videoFile, event.thumbnailFile]) {
        if (!file) continue;
        try { eventBytes += (await fs.stat(path.join(this.eventsDir, file))).size; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
    }
    const availableBytes = await this.availableBytes();
    return { availableBytes, eventBytes, lowStorage: availableBytes < 500 * 1024 * 1024 };
  }

  private async availableBytes(): Promise<number> {
    if (this.storageHooks.availableBytes) return this.storageHooks.availableBytes();
    const volume = await fs.statfs(this.root);
    return volume.bavail * volume.bsize;
  }

  private async ensureStorage(requiredBytes: number): Promise<void> {
    let available = await this.availableBytes();
    if (available < 500 * 1024 * 1024 && this.storageHooks.clearCache) {
      // Only clear Chromium's rebuildable cache; never delete event evidence to make room.
      await this.storageHooks.clearCache().catch(() => undefined);
      available = await this.availableBytes();
    }
    if (available < requiredBytes) throw new Error('本机可用空间不足，清理缓存后仍无法保存录像。请导出事件并释放空间。');
  }

  private async persist(events: SentryEvent[]): Promise<void> {
    const temporaryFile = `${this.metadataFile}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(events, null, 2), 'utf8');
    await fs.rename(temporaryFile, this.metadataFile);
  }

  private async removeAbsoluteFile(file: string): Promise<void> {
    try {
      await fs.unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}
