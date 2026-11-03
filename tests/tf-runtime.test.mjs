import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
const source = stripTypeScriptTypes(readFileSync(new URL('../src/renderer/src/tf-runtime.ts', import.meta.url), 'utf8'))
  .replace(/^import .*;$/gm, '').replace(/^export /gm, '') + '\nmodule.exports = { initializeInference };';
function harness(backend) {
  const calls = []; const module = { exports: {} };
  const tf = { setWasmPaths: value => calls.push(value), setThreadsCount: value => calls.push(value),
    setBackend: async name => { calls.push(name); return backend(name); }, ready: async () => {} };
  vm.runInNewContext(source, { module, faceapi: { tf }, Error });
  return { calls, initialize: module.exports.initializeInference };
}

test('inference initializes once with a bundled single-thread WASM backend', async () => {
  const h = harness(() => true); const first = h.initialize(); const second = h.initialize();
  assert.equal(first, second); await first;
  assert.deepEqual(h.calls, ['sentry-model://renderer/models/wasm/', 1, 'wasm']);
});

test('WASM failure falls back to CPU and a complete initialization failure remains retryable', async () => {
  const h = harness(name => { if (name === 'wasm') throw new Error('unavailable'); return true; });
  await h.initialize(); assert.deepEqual(h.calls.slice(-2), ['wasm', 'cpu']);
  let available = false; const broken = harness(() => available);
  await assert.rejects(broken.initialize(), /无法启动/);
  available = true; await broken.initialize(); assert.equal(broken.calls.at(-1), 'wasm');
});
