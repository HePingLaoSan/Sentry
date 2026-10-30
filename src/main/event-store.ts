import { app, safeStorage } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { EventPayload, SentryEvent } from '../shared/types';

export class EventStore {
  private readonly root: string;
  private readonly eventsDir: string;
  private readonly metadataFile: string;
  private readonly ownerFile: string;
  private events: SentryEvent[] = [];

  constructor() {
    this.root = path.join(app.getPath('userData'), 'sentry-data');
    this.eventsDir = path.join(this.root, 'events');
    this.metadataFile = path.join(this.root, 'events.json');
    this.ownerFile = path.join(this.root, 'owner-face.bin');
  }

  async initialize(): Promise<void> {
    await fs.mkdir(this.eventsDir, { recursive: true });
    try {
      const content = await fs.readFile(this.metadataFile, 'utf8');
      this.events = JSON.parse(content) as SentryEvent[];
    } catch {
      this.events = [];
    }
    await this.removeExpired();
  }

  list(): SentryEvent[] {
    return [...this.events].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async save(payload: EventPayload): Promise<SentryEvent> {
    const videoFile = `${payload.id}.webm`;
    const thumbnailFile = payload.thumbnail ? `${payload.id}.png` : undefined;
    await fs.writeFile(path.join(this.eventsDir, videoFile), Buffer.from(payload.video));
    if (payload.thumbnail && thumbnailFile) {
      await fs.writeFile(path.join(this.eventsDir, thumbnailFile), Buffer.from(payload.thumbnail));
    }

    const event: SentryEvent = {
      id: payload.id,
      createdAt: payload.createdAt,
      classification: payload.classification,
      confidence: payload.confidence,
      videoFile,
      thumbnailFile
    };
    this.events = [event, ...this.events.filter((item) => item.id !== event.id)];
    await this.persist();
    return event;
  }

  async readVideo(id: string): Promise<Buffer> {
    const event = this.events.find((item) => item.id === id);
    if (!event) throw new Error('Event not found');
    return fs.readFile(path.join(this.eventsDir, event.videoFile));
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

  async delete(id: string): Promise<void> {
    const event = this.events.find((item) => item.id === id);
    if (!event) return;
    await this.removeFile(event.videoFile);
    if (event.thumbnailFile) await this.removeFile(event.thumbnailFile);
    this.events = this.events.filter((item) => item.id !== id);
    await this.persist();
  }

  async deleteAll(): Promise<void> {
    await Promise.all(this.events.flatMap((event) => [
      this.removeFile(event.videoFile),
      event.thumbnailFile ? this.removeFile(event.thumbnailFile) : Promise.resolve()
    ]));
    this.events = [];
    await this.persist();
  }

  async getOwnerDescriptor(): Promise<number[] | null> {
    try {
      const data = await fs.readFile(this.ownerFile);
      const encoded = data.toString('utf8');
      const decoded = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(Buffer.from(encoded, 'base64'))
        : encoded;
      return JSON.parse(decoded) as number[];
    } catch {
      return null;
    }
  }

  async saveOwnerDescriptor(descriptor: number[]): Promise<void> {
    const json = JSON.stringify(descriptor);
    const data = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(json).toString('base64')
      : json;
    await fs.writeFile(this.ownerFile, data, 'utf8');
  }

  async clearOwnerDescriptor(): Promise<void> {
    await this.removeAbsoluteFile(this.ownerFile);
  }

  private async removeExpired(): Promise<void> {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const expired = this.events.filter((event) => Date.parse(event.createdAt) < cutoff);
    if (!expired.length) return;
    await Promise.all(expired.flatMap((event) => [
      this.removeFile(event.videoFile),
      event.thumbnailFile ? this.removeFile(event.thumbnailFile) : Promise.resolve()
    ]));
    this.events = this.events.filter((event) => Date.parse(event.createdAt) >= cutoff);
    await this.persist();
  }

  private async persist(): Promise<void> {
    await fs.writeFile(this.metadataFile, JSON.stringify(this.events, null, 2), 'utf8');
  }

  private async removeFile(file: string): Promise<void> {
    await this.removeAbsoluteFile(path.join(this.eventsDir, file));
  }

  private async removeAbsoluteFile(file: string): Promise<void> {
    try { await fs.unlink(file); } catch { /* already removed */ }
  }
}
