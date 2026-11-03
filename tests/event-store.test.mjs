import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEventMetadata } from '../src/main/event-metadata.ts';

const event = classification => ({ id: 'classification-check', createdAt: '2026-10-30T12:00:00.000Z', classification, videoFile: 'classification-check.mp4' });

test('stored metadata accepts all supported event classifications including legacy WebM', () => {
  for (const classification of ['unknown-person', 'mixed-people', 'motion-without-person', 'camera-anomaly']) {
    const original = event(classification);
    assert.deepEqual(parseEventMetadata([original]), [original]);
    const legacy = { ...original, videoFile: 'classification-check.webm' };
    assert.deepEqual(parseEventMetadata([legacy]), [legacy]);
  }
});

test('owner-only and unrecognized classifications cannot enter the stored event index', () => {
  for (const classification of ['owner-only', '', 'other', null, 123]) {
    assert.throws(() => parseEventMetadata([event(classification)]), /无效/);
  }
});
