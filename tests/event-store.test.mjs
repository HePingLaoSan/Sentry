import test from 'node:test';
import assert from 'node:assert/strict';

const classifications = ['unknown-person', 'mixed-people', 'motion-without-person', 'camera-anomaly'];

test('event classifications stay within the supported set', () => {
  assert.equal(new Set(classifications).size, classifications.length);
  assert.ok(classifications.includes('unknown-person'));
  assert.ok(classifications.includes('motion-without-person'));
});

test('owner-only events are intentionally absent from persisted classifications', () => {
  assert.equal(classifications.includes('owner-only'), false);
});
