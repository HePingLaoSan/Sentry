import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SettingsStore } from '../src/main/settings-store.ts';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import { EventStore } from '../src/main/event-store.ts';

test('settings persist, serialize writes and reject values that could break recording or retention', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'sentry-settings-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const settings = new SettingsStore(root);
  await settings.initialize();
  assert.deepEqual(settings.get(), DEFAULT_SETTINGS);
  await Promise.all([
    settings.save({...DEFAULT_SETTINGS,postTriggerSeconds:120}),
    settings.save({...DEFAULT_SETTINGS,notificationsEnabled:false,retentionDays:14})
  ]);
  const reloaded = new SettingsStore(root);
  await reloaded.initialize();
  assert.equal(reloaded.get().retentionDays,14);
  assert.equal(reloaded.get().notificationsEnabled,false);
  for(const bad of [{retentionDays:0},{retentionDays:366},{retentionDays:1.5},{postTriggerSeconds:NaN},{postTriggerSeconds:601},{postTriggerSeconds:29},{notificationsEnabled:'false'}]) {
    await assert.rejects(settings.save({...DEFAULT_SETTINGS,...bad}));
  }
  assert.equal(settings.get().retentionDays,14);
  // A shorter configured policy is used by actual metadata/file expiry.
  let days=7;
  const store = new EventStore(root,{isEncryptionAvailable:()=>false},undefined,()=>days);
  await store.initialize();
  await store.save({id:'two-days-old',createdAt:new Date(Date.now()-2*86400000).toISOString(),classification:'unknown-person',video:new Uint8Array([1]).buffer});
  await store.cleanupExpired();assert.equal(store.list().length,1);
  days=1;await store.cleanupExpired();assert.equal(store.list().length,0);
});

test('unreadable settings keep defaults and preserve the original file until the user saves valid settings',async(t)=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'sentry-invalid-settings-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'settings.json'),'broken settings');
  const settings=new SettingsStore(root);await settings.initialize();
  assert.deepEqual(settings.get(),DEFAULT_SETTINGS);
  assert.match(settings.warning,/原设置文件已保留/);
  assert.equal(await fs.readFile(path.join(root,'settings.json'),'utf8'),'broken settings');
  await settings.save(DEFAULT_SETTINGS);assert.equal(settings.warning,null);
});

test('invalid saved settings pause expiration instead of silently applying a shorter default policy', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sentry-expiry-protection-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const original = new EventStore(root, { isEncryptionAvailable: () => false }, undefined, () => 365);
  await original.initialize();
  await original.save({ id: 'important-old-event', createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
    classification: 'unknown-person', video: new Uint8Array([1, 2, 3]).buffer, thumbnail: new Uint8Array([4, 5]).buffer });
  const indexBefore = await fs.readFile(path.join(root, 'events.json'));
  await fs.writeFile(path.join(root, 'settings.json'), '{interrupted');
  const settings = new SettingsStore(root); await settings.initialize();
  assert.equal(settings.retentionDaysForCleanup(), null);
  assert.match(settings.warning, /过期清理已暂停/);
  const protectedStore = new EventStore(root, { isEncryptionAvailable: () => false }, undefined, () => settings.retentionDaysForCleanup());
  await protectedStore.initialize(); await protectedStore.cleanupExpired();
  assert.equal(protectedStore.list().length, 1);
  assert.deepEqual(await fs.readFile(path.join(root, 'events.json')), indexBefore);
  assert.deepEqual(await protectedStore.readVideo('important-old-event'), Buffer.from([1, 2, 3]));
  assert.deepEqual(await protectedStore.readThumbnail('important-old-event'), Buffer.from([4, 5]));
  await fs.mkdir(path.join(root, 'settings.json.tmp'));
  await assert.rejects(settings.save(DEFAULT_SETTINGS));
  assert.equal(settings.retentionDaysForCleanup(), null);
  await protectedStore.cleanupExpired(); assert.equal(protectedStore.list().length, 1);
  await fs.rmdir(path.join(root, 'settings.json.tmp'));
  await settings.save({ ...DEFAULT_SETTINGS, retentionDays: 90 });
  assert.equal(settings.retentionDaysForCleanup(), 90);
  await protectedStore.cleanupExpired(); assert.equal(protectedStore.list().length, 1);
  await settings.save({ ...DEFAULT_SETTINGS, retentionDays: 7 });
  await protectedStore.cleanupExpired(); assert.equal(protectedStore.list().length, 0);
});

test('new installations use default retention but invalid runtime retention never deletes assets', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sentry-retention-guard-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const settings = new SettingsStore(root); await settings.initialize();
  assert.equal(settings.retentionDaysForCleanup(), 7);
  const seed = new EventStore(root, { isEncryptionAvailable: () => false }); await seed.initialize();
  await seed.save({ id: 'keep-policy-error', createdAt: new Date().toISOString(), classification: 'unknown-person', video: new Uint8Array([9]).buffer });
  for (const value of [0, -1, NaN, Infinity, 1.5, 366]) {
    const invalid = new EventStore(root, { isEncryptionAvailable: () => false }, undefined, () => value);
    await assert.rejects(invalid.initialize(), /保存期限无效/);
    assert.deepEqual(await fs.readFile(path.join(root, 'events/keep-policy-error.webm')), Buffer.from([9]));
  }
});
