import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { countUnverifiedPeople } from '../src/shared/person-detection.ts';
import { decideRecognition } from '../src/shared/decision.ts';

const source = stripTypeScriptTypes(readFileSync(new URL('../src/renderer/src/face-engine.ts', import.meta.url), 'utf8'))
  .replace(/^import .*;$/gm, '').replace('export class FaceEngine', 'class FaceEngine') + '\nmodule.exports = { FaceEngine };';
const descriptor = value => new Float32Array(128).fill(value);
function deferred() { let resolve; let reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function harness(owner = null) {
  let detections = [];
  let people = [{ x: 0, y: 0, width: 1, height: 1, score: .9 }];
  const frame = { videoWidth: 100, videoHeight: 100 };
  const writes = []; let clears = 0;
  const bridge = { getOwnerDescriptor: async () => owner, saveOwnerDescriptor: async value => { writes.push(value); }, clearOwnerDescriptor: async () => { clears++; } };
  const net = { loadFromUri: async () => {} };
  const faceapi = { tf: { setBackend: async () => true, ready: async () => {} },
    nets: { tinyFaceDetector: net, faceLandmark68TinyNet: net, faceRecognitionNet: net },
    TinyFaceDetectorOptions: class {},
    euclideanDistance: (a, b) => Math.hypot(...Array.from(a, (value, i) => value - b[i])),
    detectAllFaces: () => ({ withFaceLandmarks: () => ({ withFaceDescriptors: async () => detections }) }) };
  class PersonEngine { load = async () => {}; detect = async () => people; }
  const document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }) }) };
  const module = { exports: {} };
  vm.runInNewContext(source, { module, faceapi, PersonEngine, initializeInference: async () => {}, countUnverifiedPeople, document, Float32Array, Error, window: { sentry: bridge } });
  const engine = new module.exports.FaceEngine(); await engine.load();
  return { engine, bridge, frame, writes, clears: () => clears, people: value => { people = value; }, faces: (...values) => {
    detections = values.map((value, index) => ({ descriptor: descriptor(value), detection: { box: { x: 15 + index * 50, y: 10, width: 20, height: 25 } } }));
  } };
}

test('owner enrollment rejects multiple faces without choosing the largest person', async () => {
  const h = await harness(); h.faces(0, 1);
  await assert.rejects(h.engine.enroll(h.frame), /只有你一人/);
  assert.equal(h.engine.hasOwner(), false); assert.equal(h.writes.length, 0);
  h.faces(); assert.equal(await h.engine.enroll(h.frame), null);
});

test('pending or failed owner replacement keeps the previous identity active until persistence succeeds', async () => {
  const h = await harness(Array.from(descriptor(0))); h.faces(1);
  const save = deferred(); h.bridge.saveOwnerDescriptor = () => save.promise;
  const replacement = h.engine.enroll(h.frame);
  await Promise.resolve(); await Promise.resolve();
  h.faces(0); assert.equal((await h.engine.analyze(h.frame)).ownerFaceCount, 1);
  save.reject(new Error('disk full')); await assert.rejects(replacement, /disk full/);
  assert.equal((await h.engine.analyze(h.frame)).ownerFaceCount, 1);
  h.faces(1); h.bridge.saveOwnerDescriptor = async () => {};
  await h.engine.enroll(h.frame); assert.equal((await h.engine.analyze(h.frame)).ownerFaceCount, 1);
  h.faces(0); assert.equal((await h.engine.analyze(h.frame)).unknownFaceCount, 1);
});

test('failed owner deletion preserves active identity; successful deletion clears it', async () => {
  const h = await harness(Array.from(descriptor(0))); h.faces(0);
  h.bridge.clearOwnerDescriptor = async () => { throw new Error('permission denied'); };
  await assert.rejects(h.engine.clearOwner(), /permission denied/);
  assert.equal(h.engine.hasOwner(), true); assert.equal((await h.engine.analyze(h.frame)).ownerFaceCount, 1);
  h.bridge.clearOwnerDescriptor = async () => {};
  await h.engine.clearOwner(); assert.equal(h.engine.hasOwner(), false);
  assert.equal((await h.engine.analyze(h.frame)).unknownFaceCount, 1);
});


test('a visible owner cannot suppress an additional person without a face', async () => {
  const h = await harness(Array.from(descriptor(0))); h.faces(0);
  h.people([{ x: 0, y: 0, width: .5, height: 1, score: .9 }, { x: .55, y: 0, width: .45, height: 1, score: .9 }]);
  const result = await h.engine.analyze(h.frame);
  assert.equal(result.personCount, 2); assert.equal(result.unverifiedPersonCount, 1);
  assert.equal(result.ownerFaceCount, 1);
  assert.equal(decideRecognition(result).classification, 'mixed-people');
  await assert.rejects(h.engine.enroll(h.frame), /无法确认画面中只有你一人/);
  assert.equal(h.writes.length, 0);
});

test('a matched single owner is suppressed; unmatched geometry or missing bodies remain unknown', async () => {
  const h = await harness(Array.from(descriptor(0))); h.faces(0);
  assert.equal(decideRecognition(await h.engine.analyze(h.frame)).shouldTrigger, false);
  h.people([{ x: .6, y: .5, width: .4, height: .5, score: .9 }]);
  assert.equal(decideRecognition(await h.engine.analyze(h.frame)).shouldTrigger, true);
  h.people([]);
  assert.equal(decideRecognition(await h.engine.analyze(h.frame)).classification, 'unknown-person');
});
