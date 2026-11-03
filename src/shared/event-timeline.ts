import type { EventClassification, EventMoment } from './types';

// Sample sustained activity every five seconds, but keep a change of type.
export function appendEventMoment(
  moments: EventMoment[],
  classification: EventClassification,
  offsetSeconds: number,
  occurredAt: string
): EventMoment[] {
  if (!Number.isFinite(offsetSeconds) || offsetSeconds < 0) return moments;
  const last = moments.at(-1);
  if (last && (offsetSeconds < last.offsetSeconds ||
    (classification === last.classification && offsetSeconds - last.offsetSeconds < 5))) return moments;
  return [...moments, { offsetSeconds, occurredAt, classification, kind: last ? 'activity' : 'trigger' }];
}

export function formatVideoTime(seconds: number): string {
  const value = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value % 3600 / 60);
  const rest = String(value % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}
