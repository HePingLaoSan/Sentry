import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionDetector } from '../src/renderer/src/motion-detector.ts';

test('long camera monitoring reuses one sampling canvas and still detects changes after reset', () => {
  const oldDocument = globalThis.document;
  let surfaces = 0; let level = 0;
  globalThis.document = { createElement: () => {
    surfaces++;
    return { getContext: () => ({ drawImage() {}, getImageData: () => {
      const pixels = new Uint8ClampedArray(64 * 36 * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels.set([level, level, level, 255], i);
      return { data: pixels };
    } }) };
  } };
  try {
    const detector = new MotionDetector(); const video = { videoWidth: 320, videoHeight: 240 };
    for (let i = 0; i < 1000; i++) assert.equal(detector.score(video), 0);
    level = 255;
    assert.ok(detector.score(video) > detector.threshold);
    detector.reset();
    assert.equal(detector.score(video), 0);
    level = 0;
    assert.ok(detector.score(video) > detector.threshold);
    assert.equal(surfaces, 1);
  } finally { globalThis.document = oldDocument; }
});
