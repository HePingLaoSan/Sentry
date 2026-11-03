import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../src/renderer/public/models/', import.meta.url);
test('bundled person model and WASM match pinned local assets without omitted shards', async () => {
  const manifest = JSON.parse(await readFile(new URL('inference-integrity.json', root), 'utf8'));
  assert.equal(manifest.personModel.family, 'COCO-SSD SSD MobileNet v2');
  assert.equal(manifest.runtime.version, '4.22.0');
  const graph = JSON.parse(await readFile(new URL('person/model.json', root), 'utf8'));
  const shards = graph.weightsManifest.flatMap(group => group.paths.map(path => `person/${path}`));
  assert.equal(shards.length, 17);
  const expected = ['person/model.json', ...shards,
    'wasm/tfjs-backend-wasm.wasm', 'wasm/tfjs-backend-wasm-simd.wasm', 'wasm/tfjs-backend-wasm-threaded-simd.wasm'].sort();
  assert.deepEqual(manifest.assets.map(asset => asset.path).sort(), expected);
  assert.deepEqual((await readdir(new URL('person/', root))).filter(path => path.startsWith('group')).sort(), shards.map(path => path.slice(7)).sort());
  for (const asset of manifest.assets) {
    assert.ok(!asset.path.includes('..'));
    const bytes = await readFile(new URL(asset.path, root));
    assert.equal(bytes.length, asset.bytes, asset.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, asset.path);
  }
  for (const path of ['person/LICENSE', 'wasm/LICENSE']) {
    assert.match(await readFile(new URL(path, root), 'utf8'), /Apache License/);
  }
});
