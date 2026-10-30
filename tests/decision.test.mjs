import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRecognition } from '../src/shared/decision.ts';

test('owner-only recognition does not trigger', () => {
  assert.deepEqual(decideRecognition({ faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 }), { shouldTrigger: false });
});

test('unknown, mixed, and faceless motion trigger the right event', () => {
  assert.equal(decideRecognition({ faceCount: 1, ownerFaceCount: 0, unknownFaceCount: 1 }).classification, 'unknown-person');
  assert.equal(decideRecognition({ faceCount: 2, ownerFaceCount: 1, unknownFaceCount: 1 }).classification, 'mixed-people');
  assert.equal(decideRecognition({ faceCount: 0, ownerFaceCount: 0, unknownFaceCount: 0 }).classification, 'motion-without-person');
});
