import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventStore } from '../src/main/event-store.ts';

const encryption = { isEncryptionAvailable: () => false };
const payload = (id) => ({ id, createdAt: new Date().toISOString(), classification: 'unknown-person',
  recordingStartedAt: new Date(Date.now() - 10_000).toISOString(), durationSeconds: 70,
  moments: [{ kind: 'trigger', offsetSeconds: 10, classification: 'unknown-person', occurredAt: new Date().toISOString() }],
  video: new Uint8Array([1, 2, 3]).buffer, thumbnail: new Uint8Array([4, 5]).buffer });

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sentry-store-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new EventStore(root, encryption);
  await store.initialize();
  return { root, store };
}

test('round-trips recording, trigger-frame thumbnail, timeline metadata and batch-deletes only selected assets', async (t) => {
  const { root, store } = await setup(t);
  const first = payload('first');
  await store.save(first);
  await store.save(payload('second'));
  await store.save(payload('third'));
  const reloaded = new EventStore(root, encryption);
  await reloaded.initialize();
  assert.deepEqual(reloaded.list().find((event) => event.id === 'first').moments, first.moments);
  assert.deepEqual(await reloaded.readVideo('first'), Buffer.from(first.video));
  assert.deepEqual(await reloaded.readThumbnail('first'), Buffer.from(first.thumbnail));
  await reloaded.deleteMany(['first', 'third', 'missing', 'first']);
  assert.deepEqual(reloaded.list().map((event) => event.id), ['second']);
  assert.deepEqual((await fs.readdir(path.join(root, 'events'))).sort(), ['second.png', 'second.webm']);
  const again = new EventStore(root, encryption);
  await again.initialize();
  assert.equal(again.list().length, 1);
  await again.deleteAll();
  assert.equal(again.list().length, 0);
  assert.deepEqual(await fs.readdir(path.join(root, 'events')), []);
});

test('concurrent save/delete mutations serialize, deletion takes a scope snapshot, errors do not poison queue', async (t) => {
  const { root, store } = await setup(t);
  const ids = ['one'];
  const first = store.save(payload('one'));
  const second = store.save(payload('two'));
  const deletion = store.deleteMany(ids);
  ids.push('two');
  const third = store.save(payload('three'));
  await Promise.all([first, second, deletion, third]);
  assert.deepEqual(store.list().map((event) => event.id).sort(), ['three', 'two']);
  await assert.rejects(store.save(payload('../escape')), /Invalid event ID/);
  await assert.rejects(store.deleteMany([42]), /Invalid event IDs/);
  await store.save(payload('four'));
  const persisted = JSON.parse(await fs.readFile(path.join(root, 'events.json'), 'utf8'));
  assert.deepEqual(persisted.map((event) => event.id).sort(), ['four', 'three', 'two']);
});

test('legacy events lack timeline/thumbnail, and deletion tolerates missing assets', async (t) => {
  const { root, store } = await setup(t);
  const legacy = payload('legacy');
  delete legacy.thumbnail;
  delete legacy.moments;
  delete legacy.durationSeconds;
  delete legacy.recordingStartedAt;
  await store.save(legacy);
  assert.equal(store.list()[0].moments, undefined);
  assert.equal(await store.readThumbnail('legacy'), null);
  await fs.unlink(path.join(root, 'events/legacy.webm'));
  await store.delete('legacy');
  await store.delete('legacy');
  assert.deepEqual(store.list(), []);
});

test('failed metadata commit restores staged recordings; next operation can succeed', async (t) => {
  const { root, store } = await setup(t);
  await store.save(payload('keep'));
  // A directory at the temporary file path forces the atomic metadata write to fail.
  await fs.mkdir(path.join(root, 'events.json.tmp'));
  await assert.rejects(store.delete('keep'));
  assert.equal(store.list().length, 1);
  assert.deepEqual(await store.readVideo('keep'), Buffer.from([1, 2, 3]));
  assert.deepEqual(await store.readThumbnail('keep'), Buffer.from([4, 5]));
  await fs.rmdir(path.join(root, 'events.json.tmp'));
  await store.delete('keep');
  assert.equal(store.list().length, 0);
});

test('restart recovers an interrupted delete according to committed metadata', async (t) => {
  const { root, store } = await setup(t);
  await store.save(payload('recover'));
  await fs.rename(path.join(root, 'events/recover.webm'), path.join(root, 'events/recover.webm.pending-delete'));
  await fs.writeFile(path.join(root, 'events/orphan.webm.pending-delete'), 'orphan');
  const reloaded = new EventStore(root, encryption);
  await reloaded.initialize();
  assert.deepEqual(await reloaded.readVideo('recover'), Buffer.from([1, 2, 3]));
  assert.equal((await fs.readdir(path.join(root, 'events'))).some((file) => file.endsWith('.pending-delete')), false);
});

test('startup expires recordings older than seven days, including PNGs and persisted metadata', async (t) => {
  const { root, store } = await setup(t);
  const old = payload('expired');
  old.createdAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  await store.save(old);
  await store.save(payload('recent'));
  const reloaded = new EventStore(root, encryption);
  await reloaded.initialize();
  assert.deepEqual(reloaded.list().map((event) => event.id), ['recent']);
  assert.deepEqual((await fs.readdir(path.join(root, 'events'))).sort(), ['recent.png', 'recent.webm']);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, 'events.json'), 'utf8')).map((event) => event.id), ['recent']);
});

test('owner descriptors use the injected encryption service, survive reload and can be cleared', async (t) => {
  const { root } = await setup(t);
  let encrypted = 0;
  let decrypted = 0;
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => { encrypted++; return Buffer.from(`encrypted:${value}`); },
    decryptString: (value) => { decrypted++; return value.toString().slice('encrypted:'.length); }
  };
  const owner = Array.from({ length: 128 }, (_, index) => index / 128);
  const store = new EventStore(root, storage);
  await store.initialize();
  await store.saveOwnerDescriptor(owner);
  assert.equal(encrypted, 1);
  assert.notEqual(await fs.readFile(path.join(root, 'owner-face.bin'), 'utf8'), JSON.stringify(owner));
  const reloaded = new EventStore(root, storage);
  await reloaded.initialize();
  assert.deepEqual(await reloaded.getOwnerDescriptor(), owner);
  assert.equal(decrypted, 1);
  await reloaded.clearOwnerDescriptor();
  assert.equal(await reloaded.getOwnerDescriptor(), null);
  await assert.rejects(fs.stat(path.join(root, 'owner-face.bin')), { code: 'ENOENT' });
});

test('combined data reset clears face and event assets, keeps unrelated exports and can be repeated', async (t) => {
  const { root } = await setup(t);
  const store = new EventStore(root, { isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(`encrypted:${value}`), decryptString: value => value.toString().slice(10) });
  await store.initialize();
  await store.save(payload('reset'));
  await store.saveOwnerDescriptor(Array(128).fill(.1));
  await fs.writeFile(path.join(root,'exported-copy.mp4'),'keep this copy');
  await store.clearAllData();
  assert.deepEqual(store.list(),[]);
  assert.equal(await store.getOwnerDescriptor(),null);
  assert.deepEqual(await fs.readdir(path.join(root,'events')),[]);
  assert.equal(await fs.readFile(path.join(root,'exported-copy.mp4'),'utf8'),'keep this copy');
  const status=await store.storageStatus();
  assert.equal(status.eventBytes,0);assert.ok(status.availableBytes>0);
  await store.clearAllData();
});

test('storage pressure clears only rebuildable cache and refuses unsafe writes without deleting event evidence', async (t) => {
  const {root,store}=await setup(t);
  await store.save(payload('protected'));
  let free=100;let cleared=0;
  const low=new EventStore(root,encryption,undefined,()=>7,{
    availableBytes:async()=>free,
    clearCache:async()=>{cleared++;}
  });
  await low.initialize();
  await assert.rejects(low.save(payload('not-enough-space')),/可用空间不足/);
  assert.equal(cleared,1);
  assert.deepEqual(low.list().map(event=>event.id),['protected']);
  assert.deepEqual(await low.readVideo('protected'),Buffer.from([1,2,3]));
  assert.equal((await fs.readdir(path.join(root,'events'))).some(file=>file.startsWith('not-enough-space')),false);
  free=10*1024*1024;
  await low.save(payload('fits-after-cache-check'));
  assert.equal(cleared,2);
  assert.equal(low.list().length,2);
  assert.equal((await low.storageStatus()).lowStorage,true);
});

test('owner enrollment requires encryption, validates descriptors, and never falls back to plaintext', async (t) => {
  const { root, store } = await setup(t);
  await assert.rejects(store.saveOwnerDescriptor(Array(128).fill(.25)), /系统加密当前不可用/);
  await assert.rejects(fs.stat(path.join(root, 'owner-face.bin')), { code: 'ENOENT' });
  for (const value of [[], [.1], Array(128).fill(NaN), Array(128).fill(Infinity), Array(128).fill('0')]) {
    await assert.rejects(store.saveOwnerDescriptor(value), /特征无效/);
  }
  await fs.writeFile(path.join(root, 'owner-face.bin'), JSON.stringify(Array(128).fill(.25)));
  assert.equal(await store.getOwnerDescriptor(), null);
});

test('owner writes are atomic and serialize with reset and deletion', async (t) => {
  const { root } = await setup(t);
  const crypto = { isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(`encrypted:${value}`), decryptString: value => value.toString().slice(10) };
  const store = new EventStore(root, crypto); await store.initialize();
  const original = Array(128).fill(.1); await store.saveOwnerDescriptor(original);
  const bytes = await fs.readFile(path.join(root, 'owner-face.bin'));
  await fs.mkdir(path.join(root, 'owner-face.bin.tmp'));
  await assert.rejects(store.saveOwnerDescriptor(Array(128).fill(.8)));
  assert.deepEqual(await fs.readFile(path.join(root, 'owner-face.bin')), bytes);
  assert.deepEqual(await store.getOwnerDescriptor(), original);
  await fs.rmdir(path.join(root, 'owner-face.bin.tmp'));
  const queued = Array(128).fill(.4); const saving = store.saveOwnerDescriptor(queued); queued.fill(9);
  await saving; assert.deepEqual(await store.getOwnerDescriptor(), Array(128).fill(.4));
  await Promise.all([store.saveOwnerDescriptor(original), store.clearAllData()]);
  assert.equal(await store.getOwnerDescriptor(), null);
  await Promise.all([store.clearOwnerDescriptor(), store.saveOwnerDescriptor(original)]);
  assert.deepEqual(await store.getOwnerDescriptor(), original);
  await fs.writeFile(path.join(root, 'owner-face.bin'), Buffer.from('encrypted:[1,2,3]').toString('base64'));
  assert.equal(await store.getOwnerDescriptor(), null);
});

test('corrupt or unreadable metadata never becomes an empty library or triggers evidence recovery/deletion', async (t) => {
  const { root, store } = await setup(t);
  await store.save(payload('protected-index'));
  const metadata = path.join(root, 'events.json');
  const original = await fs.readFile(metadata, 'utf8');
  const staged = path.join(root, 'events/protected-index.webm.pending-delete');
  await fs.rename(path.join(root, 'events/protected-index.webm'), staged);
  await fs.unlink(metadata);
  await assert.rejects(new EventStore(root, encryption).initialize(), /事件索引缺失.*停止自动清理/);
  assert.deepEqual(await fs.readFile(staged), Buffer.from([1, 2, 3]));
  await assert.rejects(fs.stat(metadata), { code: 'ENOENT' });
  for (const content of ['{interrupted', '{}', 'null', '[{}]', JSON.stringify([{ ...JSON.parse(original)[0], videoFile: '../owner-face.bin' }]),
    JSON.stringify([...JSON.parse(original), ...JSON.parse(original)]), JSON.stringify([{ ...JSON.parse(original)[0], moments: 'invalid' }])]) {
    await fs.writeFile(metadata, content);
    const next = new EventStore(root, encryption);
    await assert.rejects(next.initialize(), /已保留原文件并停止自动清理/);
    assert.equal(await fs.readFile(metadata, 'utf8'), content);
    assert.deepEqual(await fs.readFile(staged), Buffer.from([1, 2, 3]));
  }
  await fs.unlink(metadata); await fs.mkdir(metadata);
  await assert.rejects(new EventStore(root, encryption).initialize(), /已保留原文件并停止自动清理/);
  assert.deepEqual(await fs.readFile(staged), Buffer.from([1, 2, 3]));
  await fs.rmdir(metadata); await fs.writeFile(metadata, original);
  const restored = new EventStore(root, encryption); await restored.initialize();
  assert.equal(restored.list().length, 1);
  assert.deepEqual(await restored.readVideo('protected-index'), Buffer.from([1, 2, 3]));
});
