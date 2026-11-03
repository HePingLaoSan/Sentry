import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRecognition } from '../src/shared/decision.ts';
const observed = values => ({ personCount: values.faceCount, unverifiedPersonCount: values.unknownFaceCount, ...values });

test('owner-only recognition does not trigger', () => {
  assert.deepEqual(decideRecognition(observed({ faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 })), { shouldTrigger: false });
});

test('unknown, mixed, and faceless motion trigger the right event', () => {
  assert.equal(decideRecognition(observed({ faceCount: 1, ownerFaceCount: 0, unknownFaceCount: 1 })).classification, 'unknown-person');
  assert.equal(decideRecognition(observed({ faceCount: 2, ownerFaceCount: 1, unknownFaceCount: 1 })).classification, 'mixed-people');
  assert.equal(decideRecognition(observed({ faceCount: 0, ownerFaceCount: 0, unknownFaceCount: 0 })).classification, 'motion-without-person');
});


test('faceless people and missing or inconsistent presence evidence always trigger', () => {
  assert.equal(decideRecognition({ faceCount: 0, ownerFaceCount: 0, unknownFaceCount: 0, personCount: 1, unverifiedPersonCount: 1 }).classification, 'unknown-person');
  assert.equal(decideRecognition({ faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0, personCount: 2, unverifiedPersonCount: 1 }).classification, 'mixed-people');
  assert.equal(decideRecognition({ faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 }).shouldTrigger, true);
  for (const personCount of [-1, NaN, Infinity, .5]) {
    assert.equal(decideRecognition({ faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0, personCount, unverifiedPersonCount: 0 }).shouldTrigger, true);
  }
});
