import test from 'node:test';
import assert from 'node:assert/strict';
import { appendEventMoment, formatVideoTime } from '../src/shared/event-timeline.ts';

test('trigger offset retains pre-trigger recording, repeated activity is sampled, classification changes retained', () => {
  let moments = appendEventMoment([], 'unknown-person', 23.5, '2026-11-02T00:00:23.500Z');
  assert.equal(moments[0].kind, 'trigger');
  assert.equal(moments[0].offsetSeconds, 23.5);
  assert.equal(appendEventMoment(moments, 'unknown-person', 24, 'later'), moments);
  moments = appendEventMoment(moments, 'unknown-person', 28.5, 'later');
  moments = appendEventMoment(moments, 'mixed-people', 29, 'later');
  assert.equal(moments.length, 3);
  assert.deepEqual(moments.map((moment) => moment.kind), ['trigger', 'activity', 'activity']);
  for (const offset of [-1, NaN, Infinity, 20]) {
    assert.equal(appendEventMoment(moments, 'unknown-person', offset, 'invalid'), moments);
  }
});

test('video times support minutes and hours, and guard invalid input', () => {
  assert.equal(formatVideoTime(0), '0:00');
  assert.equal(formatVideoTime(65.9), '1:05');
  assert.equal(formatVideoTime(3661), '1:01:01');
  assert.equal(formatVideoTime(NaN), '0:00');
  assert.equal(formatVideoTime(-1), '0:00');
});
