import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRecognition } from '../src/shared/decision.ts';
import { ChunkBuffer } from '../src/shared/chunk-buffer.ts';

test('owner-only recognition does not trigger', () => {
  assert.deepEqual(decideRecognition({ faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 }), { shouldTrigger: false });
});

test('unknown, mixed, and faceless motion trigger the right event', () => {
  assert.equal(decideRecognition({ faceCount: 1, ownerFaceCount: 0, unknownFaceCount: 1 }).classification, 'unknown-person');
  assert.equal(decideRecognition({ faceCount: 2, ownerFaceCount: 1, unknownFaceCount: 1 }).classification, 'mixed-people');
  assert.equal(decideRecognition({ faceCount: 0, ownerFaceCount: 0, unknownFaceCount: 0 }).classification, 'motion-without-person');
});

test('ring buffer keeps only the latest 30 second window', () => {
  const buffer = new ChunkBuffer(3);
  buffer.push('one');
  buffer.push('two');
  buffer.push('three');
  buffer.push('four');
  assert.deepEqual(buffer.toArray(), ['two', 'three', 'four']);
  assert.equal(buffer.length, 3);
});
