import type { SentryEvent } from '../shared/types';

const classifications = new Set(['unknown-person', 'mixed-people', 'motion-without-person', 'camera-anomaly']);
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const date = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const nonnegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const asset = (value: unknown, extension: RegExp): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(value) && extension.test(value);

/** Validate before startup recovery can rename or delete any evidence files. */
export function parseEventMetadata(value: unknown): SentryEvent[] {
  if (!Array.isArray(value)) throw new Error('事件索引必须是列表');
  const ids = new Set<string>();
  for (const entry of value) {
    if (!object(entry) || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(entry.id) || ids.has(entry.id)
      || !date(entry.createdAt) || !classifications.has(String(entry.classification))
      || !asset(entry.videoFile, /\.(mp4|webm)$/i)
      || (entry.thumbnailFile !== undefined && !asset(entry.thumbnailFile, /\.png$/i))
      || (entry.recordingStartedAt !== undefined && !date(entry.recordingStartedAt))
      || (entry.durationSeconds !== undefined && !nonnegative(entry.durationSeconds))
      || (entry.confidence !== undefined && !nonnegative(entry.confidence))) throw new Error('事件索引包含无效或重复的记录');
    if (entry.moments !== undefined && (!Array.isArray(entry.moments) || entry.moments.some(moment => !object(moment)
      || !nonnegative(moment.offsetSeconds) || !date(moment.occurredAt) || !classifications.has(String(moment.classification))
      || (moment.kind !== 'trigger' && moment.kind !== 'activity')))) throw new Error('事件关键时刻索引无效');
    if (entry.camera !== undefined && (!object(entry.camera) || typeof entry.camera.label !== 'string'
      || (entry.camera.deviceId !== undefined && typeof entry.camera.deviceId !== 'string')
      || (entry.camera.width !== undefined && !nonnegative(entry.camera.width))
      || (entry.camera.height !== undefined && !nonnegative(entry.camera.height)))) throw new Error('事件摄像头索引无效');
    ids.add(entry.id);
  }
  return value as SentryEvent[];
}
