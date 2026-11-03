import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { VideoProcessor } from '../src/main/video-processor.ts';
import { EventStore } from '../src/main/event-store.ts';

const exec = promisify(execFile);

test('bundled encoder saves trimmed H.264 MP4 with remapped timeline, exports legacy WebM, and preserves originals on failure', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sentry-mp4-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const input = path.join(root, 'fixture.webm');
  await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10', '-t', '4', '-an', '-c:v', 'libvpx', input]);
  const video = await fs.readFile(input);
  const encryption = { isEncryptionAvailable: () => false };
  const store = new EventStore(path.join(root, 'store'), encryption, new VideoProcessor());
  await store.initialize();
  const event = await store.save({id:'capture', createdAt:new Date().toISOString(), classification:'unknown-person',
    recordingStartedAt:'2026-11-02T00:00:00.000Z', durationSeconds:4,
    moments:[{kind:'trigger',offsetSeconds:2,occurredAt:'2026-11-02T00:00:02.000Z',classification:'unknown-person'}],
    video, trimStartSeconds:1.5});
  assert.equal(event.videoFile, 'capture.mp4');
  assert.equal(event.durationSeconds, 2.5);
  assert.equal(event.recordingStartedAt, '2026-11-02T00:00:01.500Z');
  assert.equal(event.moments[0].offsetSeconds, .5);
  const bytes = await store.readVideo('capture');
  assert.equal(bytes.subarray(4,8).toString(), 'ftyp');
  const encoded = path.join(root, 'store/events/capture.mp4');
  const decoded = await exec(ffmpeg, ['-hide_banner','-i',encoded,'-f','null','-']);
  assert.match(decoded.stderr, /Video: h264/);
  assert.match(decoded.stderr, /Duration: 00:00:02\.50/);
  assert.doesNotMatch(decoded.stderr, /Audio:/);
  const exported = path.join(root, 'exported.mp4');
  await store.exportVideo('capture', exported);
  assert.deepEqual(await fs.readFile(exported), bytes);
  await assert.rejects(store.exportVideo('capture', encoded), /原始录像/);

  // A pre-upgrade WebM remains usable and can be exported through the new service.
  const legacyRoot = path.join(root, 'legacy');
  const legacyWriter = new EventStore(legacyRoot, encryption);
  await legacyWriter.initialize();
  await legacyWriter.save({id:'old',createdAt:new Date().toISOString(),classification:'unknown-person',video});
  const legacyReader = new EventStore(legacyRoot, encryption, new VideoProcessor());
  await legacyReader.initialize();
  await legacyReader.exportVideo('old', path.join(root,'old-export.mp4'));
  await exec(ffmpeg, ['-v','error','-i',path.join(root,'old-export.mp4'),'-f','null','-']);
  assert.deepEqual(await legacyReader.readVideo('old'), video);

  const failing = new EventStore(legacyRoot, encryption, {toMP4:async()=>{throw new Error('Encoder unavailable');}});
  await failing.initialize();
  await fs.writeFile(exported, 'keep existing destination');
  await assert.rejects(failing.exportVideo('old', exported), /Encoder unavailable/);
  assert.equal(await fs.readFile(exported,'utf8'), 'keep existing destination');
  assert.deepEqual(await failing.readVideo('old'), video);
  assert.equal((await fs.readdir(root)).some((file)=>file.startsWith('.sentry-export-')), false);
});
