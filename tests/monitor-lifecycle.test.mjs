import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorHarness, deferred, settle } from './helpers/monitor-harness.mjs';

async function recordingHarness() {
  const h = monitorHarness();
  await h.monitor.start(h.video);
  h.monitor.setMode('armed');
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  return h;
}

test('disarming during a recording saves the clip and never silently re-arms', async () => {
  const h = await recordingHarness();
  h.monitor.setMode('disarmed');
  await h.clock.advance(61_000);
  assert.equal(h.saved.length, 1);
  assert.equal(h.monitor.getMode(), 'disarmed');
  assert.equal(h.modes.at(-1), 'disarmed');
  h.monitor.stop();
});

test('disarming while the save IPC is pending remains disarmed after save completes', async () => {
  const h = await recordingHarness();
  const gate = deferred();
  h.bridge.saveEvent = async (payload) => { h.saved.push(payload); await gate.promise; };
  const finished = h.monitor.finishEvent(h.monitor.activeEvent.id);
  await settle();
  assert.equal(h.saved.length, 1);
  h.monitor.setMode('disarmed');
  gate.resolve();
  await finished;
  assert.equal(h.monitor.getMode(), 'disarmed');
  h.monitor.stop();
});

test('stopping releases the camera, cancels event/rotation/tick timers and prevents later callbacks', async () => {
  const h = await recordingHarness();
  h.monitor.stop();
  const modeCount = h.modes.length;
  const messageCount = h.messages.length;
  await h.clock.advance(61_000);
  assert.equal(h.track.readyState, 'ended');
  assert.equal(h.video.srcObject, null);
  assert.equal(h.timers.size, 0);
  assert.equal(h.modes.length, modeCount);
  assert.equal(h.messages.length, messageCount);
  assert.equal(h.saved.length, 0);
});

test('a camera request resolving after stop cannot leak a live camera or start timers', async () => {
  const h = monitorHarness();
  const gate = deferred();
  h.media.getUserMedia = () => gate.promise;
  const started = h.monitor.start(h.video);
  h.monitor.stop();
  gate.resolve(h.stream);
  await started;
  assert.equal(h.track.readyState, 'ended');
  assert.equal(h.video.srcObject, null);
  assert.equal(h.timers.size, 0);
});

test('a model load failure releases the acquired stream and clears preview', async () => {
  const h = monitorHarness();
  h.monitor.faceEngine.load = async () => { throw new Error('Model unavailable'); };
  await assert.rejects(h.monitor.start(h.video), /Model unavailable/);
  assert.equal(h.track.readyState, 'ended');
  assert.equal(h.video.srcObject, null);
  assert.equal(h.timers.size, 0);
});

test('a face result from before disarm/re-arm cannot create a fresh event', async () => {
  const h = monitorHarness();
  await h.monitor.start(h.video);
  h.monitor.setMode('armed');
  h.monitor.motionDetector.score = () => 1;
  const gate = deferred();
  h.monitor.faceEngine.analyze = () => gate.promise;
  const analyzed = h.monitor.tick(h.video);
  h.monitor.setMode('disarmed');
  h.monitor.setMode('armed');
  gate.resolve({ faceCount: 1, ownerFaceCount: 0, unknownFaceCount: 1 });
  await analyzed;
  assert.equal(h.monitor.activeEvent, null);
  h.monitor.stop();
});

test('arming while models load is preserved when startup completes', async () => {
  const h = monitorHarness();
  const gate = deferred();
  h.monitor.faceEngine.load = () => gate.promise;
  const started = h.monitor.start(h.video);
  await settle();
  h.monitor.setMode('armed');
  gate.resolve();
  await started;
  assert.equal(h.monitor.getMode(), 'armed');
  assert.equal(h.modes.at(-1), 'armed');
  h.monitor.stop();
});

test('a startup failure resets an early arm request to disarmed', async () => {
  const h = monitorHarness();
  const gate = deferred();
  h.monitor.faceEngine.load = () => gate.promise;
  const started = h.monitor.start(h.video);
  await settle();
  h.monitor.setMode('armed');
  gate.reject(new Error('Model unavailable'));
  await assert.rejects(started, /Model unavailable/);
  assert.equal(h.modes.at(-1), 'disarmed');
  assert.equal(h.track.readyState, 'ended');
});

test('stopping during a pending save never reopens the recorder or publishes stale status', async () => {
  const h = await recordingHarness();
  const gate = deferred();
  h.bridge.saveEvent = () => gate.promise;
  const finished = h.monitor.finishEvent(h.monitor.activeEvent.id);
  await settle();
  h.monitor.stop();
  const messages = h.messages.length;
  const modes = h.modes.length;
  gate.resolve();
  await finished;
  assert.equal(h.messages.length, messages);
  assert.equal(h.modes.length, modes);
  assert.equal(h.monitor.recorderSession, null);
  assert.equal(h.timers.size, 0);
});

test('an analysis failure resolving after stop cannot trigger or report a stale error', async () => {
  const h = monitorHarness();
  await h.monitor.start(h.video);
  h.monitor.setMode('armed');
  h.monitor.motionDetector.score = () => 1;
  const gate = deferred();
  h.monitor.faceEngine.analyze = () => gate.promise;
  const analyzed = h.monitor.tick(h.video);
  h.monitor.stop();
  const messages = h.messages.length;
  gate.reject(new Error('Late failure'));
  await analyzed;
  assert.equal(h.messages.length, messages);
  assert.equal(h.monitor.activeEvent, null);
  assert.equal(h.timers.size, 0);
});

test('continuous activity extends one clip; after 60 seconds of quiet its metadata and thumbnail persist', async () => {
  const h = monitorHarness();
  await h.monitor.start(h.video);
  h.monitor.setMode('armed');
  await h.clock.advance(5_000);
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  const id = h.monitor.activeEvent.id;
  await h.clock.advance(20_000);
  h.monitor.beginOrExtendEvent(h.video, 'mixed-people');
  assert.equal(h.monitor.activeEvent.id, id);
  await h.clock.advance(35_000);
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  await h.clock.advance(29_000);
  assert.equal(h.saved.length, 0);
  await h.clock.advance(1_200);
  assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0].id, id);
  assert.deepEqual(h.saved[0].moments.map((moment) => moment.offsetSeconds), [5, 25, 60]);
  assert.equal(h.saved[0].durationSeconds, 90.1);
  assert.equal(await new Blob([h.saved[0].thumbnail]).text(), 'trigger screenshot');
  assert.equal(h.monitor.getMode(), 'armed');
  h.monitor.stop();
});

test('owner-only motion never starts an event, and disarmed motion does not invoke face analysis', async () => {
  const h = monitorHarness();
  await h.monitor.start(h.video);
  h.monitor.motionDetector.score = () => 1;
  let analyses = 0;
  h.monitor.faceEngine.analyze = async () => { analyses += 1; return {faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0, personCount: 1, unverifiedPersonCount: 0}; };
  await h.monitor.tick(h.video);
  assert.equal(analyses, 0);
  h.monitor.setMode('armed');
  await h.monitor.tick(h.video);
  assert.equal(analyses, 1);
  assert.equal(h.monitor.activeEvent, null);
  h.monitor.stop();
});

test('idle sessions overlap, retain full pre-roll after rotation, and request precise trim at save', async () => {
  const h = monitorHarness();
  await h.monitor.start(h.video);
  await h.clock.advance(32_000);
  h.monitor.setMode('armed');
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  assert.equal(h.monitor.activeEvent.moments[0].offsetSeconds, 32);
  assert.equal(h.saved.length, 0);
  h.monitor.setMode('disarmed');
  await settle();
  assert.equal(h.saved[0].trimStartSeconds, 2);
  assert.equal(h.saved[0].camera.label, 'Test Camera');
  assert.equal(h.saved.length, 1);
  h.monitor.stop();
});

test('recording settings apply to new events while an active event keeps its original minimum duration', async () => {
  const h=await recordingHarness();
  const currentDeadline=h.monitor.activeEvent.minimumEndsAt;
  h.monitor.configure({postTriggerSeconds:120});
  assert.equal(h.monitor.activeEvent.minimumEndsAt,currentDeadline);
  await h.monitor.disarmAndFlush();
  h.monitor.setMode('armed');h.monitor.beginOrExtendEvent(h.video,'unknown-person');
  assert.equal(h.monitor.activeEvent.minimumEndsAt-Date.parse(h.monitor.activeEvent.createdAt),120_000);
  h.monitor.stop();
});

for(const seconds of [29,30,59,60,61,90]) {
  test(`pre-roll remains available at the ${seconds}s rotation boundary`,async()=>{
    const h=monitorHarness();await h.monitor.start(h.video);await h.clock.advance(seconds*1000);
    h.monitor.setMode('armed');h.monitor.beginOrExtendEvent(h.video,'unknown-person');
    await h.monitor.disarmAndFlush();
    const payload=h.saved[0];
    assert.equal(payload.moments[0].offsetSeconds-payload.trimStartSeconds,Math.min(seconds,30));
    assert.ok(payload.trimStartSeconds>=0);
    h.monitor.stop();assert.equal(h.timers.size,0);
  });
}

test('analysis latency does not shift the trigger frame or lose pre-roll across rotation',async()=>{
  const h=monitorHarness();await h.monitor.start(h.video);h.monitor.setMode('armed');
  await h.clock.advance(59_900);
  h.monitor.motionDetector.score=()=>1;
  const gate=deferred();h.monitor.faceEngine.analyze=()=>gate.promise;
  const analyzed=h.monitor.tick(h.video);
  await h.clock.advance(1_000);
  gate.resolve({faceCount:1,ownerFaceCount:0,unknownFaceCount:1});await analyzed;
  const event=h.monitor.activeEvent;
  assert.equal(Date.parse(event.createdAt),159_900);
  assert.equal(event.moments[0].offsetSeconds,59.9);
  h.monitor.motionDetector.score=()=>0;
  await h.monitor.disarmAndFlush();
  assert.equal(h.saved[0].trimStartSeconds,29.9);
  assert.equal(h.saved[0].moments[0].offsetSeconds-h.saved[0].trimStartSeconds,30);
  h.monitor.stop();
});

test('camera disconnect saves a camera-anomaly event from the buffer, disarms and releases all timers',async()=>{
  const h=monitorHarness();await h.monitor.start(h.video);h.monitor.setMode('armed');
  await h.clock.advance(35_000);
  h.track.end();await settle();
  assert.equal(h.saved.length,1);
  assert.equal(h.saved[0].classification,'camera-anomaly');
  assert.equal(h.monitor.getMode(),'disarmed');
  assert.equal(h.connections.at(-1),false);
  assert.equal(h.video.srcObject,null);
  assert.equal(h.timers.size,0);
  assert.match(h.messages.at(-1),/摄像头连接已中断/);
});


test('an arm request before camera startup survives the initial resource reset', async () => {
  const h = monitorHarness();
  h.monitor.setMode('armed');
  await h.monitor.start(h.video);
  assert.equal(h.modes.at(-1), 'armed');
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  await h.monitor.disarmAndFlush();
  assert.equal(h.saved.length, 1);
  assert.equal(h.modes.at(-1), 'disarmed');
  h.monitor.stop();
});

test('flushing before quit waits for the save and reports storage failure', async () => {
  const h = await recordingHarness();
  const save = deferred();
  h.bridge.saveEvent = () => save.promise;
  let done = false;
  const flush = h.monitor.disarmAndFlush().then(() => { done = true; });
  await settle();
  assert.equal(done, false);
  save.reject(new Error('disk full'));
  await assert.rejects(flush, /disk full/);
  assert.equal(h.modes.at(-1), 'disarmed');
  assert.match(h.messages.at(-1), /事件保存失败/);
  h.monitor.stop();
});

test('enrollment errors are visible and preserve the previous enrolled state', async () => {
  const h = monitorHarness();
  h.monitor.faceEngine.hasOwner = () => true;
  h.monitor.faceEngine.enroll = async () => { throw new Error('系统加密当前不可用'); };
  assert.equal(await h.monitor.enrollOwner(h.video), false);
  assert.match(h.messages.at(-1), /主人脸录入失败.*系统加密当前不可用/);
});

test('a brief stranger entering during owner analysis is retained even after the image becomes quiet', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  const gate = deferred(); let analyses = 0;
  h.monitor.faceEngine.analyze = () => ++analyses === 1 ? gate.promise : Promise.resolve({ personCount: 2, unverifiedPersonCount: 1, faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 });
  h.monitor.motionDetector.score = () => 1;
  const first = h.monitor.tick(h.video);
  await h.clock.advance(250);
  h.monitor.motionDetector.score = () => 0;
  gate.resolve({ personCount: 1, unverifiedPersonCount: 0, faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 }); await first;
  await h.clock.advance(250);
  assert.equal(analyses, 2);
  assert.equal(h.monitor.activeEvent.classification, 'mixed-people');
  assert.equal(Date.parse(h.monitor.activeEvent.createdAt), 100250);
  h.monitor.stop();
});

test('an overloaded analysis queue records uncertainty, remains bounded and is cleared on disarm', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  const gate = deferred(); h.monitor.faceEngine.analyze = () => gate.promise;
  h.monitor.motionDetector.score = () => 1;
  const first = h.monitor.tick(h.video);
  await h.clock.advance(3000);
  assert.equal(h.monitor.pendingObservations.length, 8);
  assert.equal(h.monitor.activeEvent.classification, 'unknown-person');
  assert.equal(Date.parse(h.monitor.activeEvent.createdAt), 100000);
  h.monitor.setMode('disarmed');
  assert.equal(h.monitor.pendingObservations.length, 0);
  gate.resolve({ personCount: 1, unverifiedPersonCount: 0, faceCount: 1, ownerFaceCount: 1, unknownFaceCount: 0 });
  await first; await h.monitor.disarmAndFlush(); h.monitor.stop();
});

test('a failed save retains the exact clip and disarms until one coalesced retry succeeds', async () => {
  const h = await recordingHarness();
  let attempted;
  h.bridge.saveEvent = async payload => { attempted = payload; throw new Error('disk full'); };
  await assert.rejects(h.monitor.disarmAndFlush(), /disk full/);
  assert.equal(h.monitor.pendingSave, attempted);
  assert.equal(await new Blob([attempted.video]).text(), 'complete recorded session');
  assert.equal(await new Blob([attempted.thumbnail]).text(), 'trigger screenshot');
  assert.equal(h.pendingSaves.at(-1), true);
  assert.equal(h.monitor.getMode(), 'disarmed');
  h.monitor.setMode('armed');
  assert.equal(h.monitor.getMode(), 'disarmed');
  assert.equal(h.monitor.activeEvent, null);
  const gate = deferred(); let retries = 0;
  h.bridge.saveEvent = async payload => { retries++; assert.equal(payload, attempted); await gate.promise; h.saved.push(payload); };
  const first = h.monitor.retrySave();
  const second = h.monitor.retrySave();
  await settle();
  assert.equal(retries, 1);
  assert.equal(h.monitor.pendingSave, attempted);
  gate.resolve(); await Promise.all([first, second]);
  assert.equal(h.monitor.pendingSave, null);
  assert.equal(h.pendingSaves.at(-1), false);
  assert.equal(h.saved.length, 1);
  assert.equal(h.monitor.getMode(), 'disarmed');
  h.monitor.setMode('armed');
  assert.equal(h.monitor.getMode(), 'armed');
  h.monitor.stop();
});

test('later quit attempts retry the unsaved payload and keep refusing exit until storage recovers', async () => {
  const h = await recordingHarness(); let attempts = 0;
  h.bridge.saveEvent = async () => { attempts++; throw new Error('write permission denied'); };
  await assert.rejects(h.monitor.disarmAndFlush(), /write permission denied/);
  const payload = h.monitor.pendingSave;
  await assert.rejects(h.monitor.disarmAndFlush(), /write permission denied/);
  assert.equal(attempts, 2);
  assert.equal(h.monitor.pendingSave, payload);
  h.bridge.saveEvent = async retried => { assert.equal(retried, payload); h.saved.push(retried); };
  await h.monitor.disarmAndFlush();
  assert.equal(h.saved.length, 1);
  assert.equal(h.monitor.pendingSave, null);
  assert.equal(h.monitor.getMode(), 'disarmed');
  h.monitor.stop();
});

test('camera disconnect with a storage failure releases the device but preserves its clip for retry', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  await h.clock.advance(35_000);
  h.bridge.saveEvent = async () => { throw new Error('camera event disk full'); };
  h.track.end(); await settle(); await settle();
  const payload = h.monitor.pendingSave;
  assert.ok(payload);
  assert.equal(payload.classification, 'camera-anomaly');
  assert.equal(h.video.srcObject, null);
  assert.equal(h.timers.size, 0);
  assert.equal(h.pendingSaves.at(-1), true);
  assert.match(h.messages.at(-1), /摄像头已断开.*事件尚未保存/);
  h.bridge.saveEvent = async retried => { assert.equal(retried, payload); h.saved.push(retried); };
  await h.monitor.retrySave();
  assert.equal(h.saved.length, 1);
  assert.equal(h.monitor.pendingSave, null);
  assert.equal(h.pendingSaves.at(-1), false);
});

test('a retry completed after stop cannot restart recording or publish stale UI callbacks', async () => {
  const h = await recordingHarness();
  h.bridge.saveEvent = async () => { throw new Error('first write failed'); };
  await assert.rejects(h.monitor.disarmAndFlush(), /first write failed/);
  const gate = deferred(); h.bridge.saveEvent = () => gate.promise;
  const retry = h.monitor.retrySave();
  h.monitor.stop(); const messages = h.messages.length; const pending = h.pendingSaves.length;
  gate.resolve(); await retry;
  assert.equal(h.monitor.pendingSave, null);
  assert.equal(h.messages.length, messages);
  assert.equal(h.pendingSaves.length, pending);
  assert.equal(h.monitor.recorderSession, null);
  assert.equal(h.timers.size, 0);
});

test('a new event during a slow save retains full pre-roll and the old completion cannot reset its recording state', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  await h.clock.advance(35_000); h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  const firstId = h.monitor.activeEvent.id; const gate = deferred();
  h.bridge.saveEvent = async payload => { if (payload.id === firstId) await gate.promise; h.saved.push(payload); };
  await h.clock.advance(60_200);
  const firstSave = h.monitor.finalization;
  assert.ok(firstSave);
  assert.equal(h.monitor.activeEvent, null);
  assert.equal(h.monitor.recorderSession.recorder.state, 'recording');
  h.monitor.motionDetector.score = () => 1; await h.monitor.tick(h.video);
  const second = h.monitor.activeEvent; assert.ok(second); assert.notEqual(second.id, firstId);
  assert.notEqual(second.session, h.monitor.recorderSession);
  assert.equal(h.monitor.getMode(), 'recording');
  h.monitor.motionDetector.score = () => 0;
  gate.resolve(); await firstSave;
  assert.equal(h.monitor.activeEvent.id, second.id);
  assert.equal(h.monitor.getMode(), 'recording');
  await h.monitor.disarmAndFlush();
  assert.deepEqual(h.saved.map(item => item.id), [firstId, second.id]);
  assert.equal(h.saved[1].moments[0].offsetSeconds - h.saved[1].trimStartSeconds, 30);
  assert.equal(h.monitor.getMode(), 'disarmed'); h.monitor.stop();
});

test('failure of an older save captures the newer event, then retry preserves both clips in order', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  await h.clock.advance(35_000); h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  const firstId = h.monitor.activeEvent.id; const gate = deferred();
  h.bridge.saveEvent = () => gate.promise;
  const first = h.monitor.finishEvent(firstId); await settle();
  h.monitor.beginOrExtendEvent(h.video, 'mixed-people'); const secondId = h.monitor.activeEvent.id;
  gate.reject(new Error('storage offline')); await first; await settle();
  assert.equal(h.monitor.getMode(), 'disarmed');
  assert.equal(h.monitor.activeEvent, null);
  assert.deepEqual(Array.from(h.monitor.pendingRecordings, item => item.id), [firstId, secondId]);
  const originals = await Promise.all(h.monitor.pendingRecordings.map(item => item.ready));
  let index = 0; h.bridge.saveEvent = async payload => { assert.equal(payload, originals[index++]); h.saved.push(payload); };
  await h.monitor.retrySave();
  assert.deepEqual(h.saved.map(item => item.id), [firstId, secondId]);
  assert.equal(h.saved[1].classification, 'mixed-people');
  assert.equal(h.monitor.pendingRecordings.length, 0);
  assert.equal(h.pendingSaves.at(-1), false); h.monitor.stop();
});

test('quit waits for the older save and the newer clip instead of exiting between them', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person'); const firstId = h.monitor.activeEvent.id;
  const gates = [deferred(), deferred()]; let attempts = 0;
  h.bridge.saveEvent = async payload => { const current = attempts++; await gates[current].promise; h.saved.push(payload); };
  const first = h.monitor.finishEvent(firstId); await settle();
  h.monitor.beginOrExtendEvent(h.video, 'mixed-people'); const secondId = h.monitor.activeEvent.id;
  let flushed = false; const flush = h.monitor.disarmAndFlush().then(() => { flushed = true; });
  gates[0].resolve(); await settle();
  assert.equal(attempts, 2); assert.equal(flushed, false);
  gates[1].resolve(); await Promise.all([first, flush]);
  assert.deepEqual(h.saved.map(item => item.id), [firstId, secondId]);
  assert.equal(h.monitor.pendingRecordings.length, 0); assert.equal(flushed, true); h.monitor.stop();
});

test('an encoder that falls behind pauses arming at two retained clips without losing either', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  const gate = deferred(); h.bridge.saveEvent = async payload => { await gate.promise; h.saved.push(payload); };
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person'); const firstId = h.monitor.activeEvent.id;
  const first = h.monitor.finishEvent(firstId); await settle();
  h.monitor.beginOrExtendEvent(h.video, 'mixed-people'); const secondId = h.monitor.activeEvent.id;
  const second = h.monitor.finishEvent(secondId); await settle();
  assert.equal(h.monitor.getMode(), 'disarmed'); assert.match(h.messages.at(-1), /保存较慢.*暂停布防/);
  assert.equal(h.monitor.pendingRecordings.length, 2);
  h.monitor.setMode('armed'); assert.equal(h.monitor.getMode(), 'disarmed');
  h.monitor.motionDetector.score = () => 1;
  await h.clock.advance(2_000);
  assert.equal(h.monitor.pendingRecordings.length, 2); assert.equal(h.monitor.activeEvent, null);
  gate.resolve(); await Promise.all([first, second]);
  assert.deepEqual(h.saved.map(item => item.id), [firstId, secondId]);
  h.monitor.setMode('armed'); assert.equal(h.monitor.getMode(), 'armed'); h.monitor.stop();
});

test('a retry after the second queued save fails never writes the committed first event again', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  h.monitor.beginOrExtendEvent(h.video, 'unknown-person'); const firstId = h.monitor.activeEvent.id;
  const gate = deferred(); h.bridge.saveEvent = async payload => {
    if (payload.id === firstId) { await gate.promise; h.saved.push(payload); }
    else throw new Error('second write failed');
  };
  const first = h.monitor.finishEvent(firstId); await settle();
  h.monitor.beginOrExtendEvent(h.video, 'mixed-people'); const secondId = h.monitor.activeEvent.id;
  const second = h.monitor.finishEvent(secondId); gate.resolve(); await Promise.all([first, second]);
  assert.deepEqual(h.saved.map(item => item.id), [firstId]);
  assert.deepEqual(Array.from(h.monitor.pendingRecordings, item => item.id), [secondId]);
  h.bridge.saveEvent = async payload => h.saved.push(payload); await h.monitor.retrySave();
  assert.deepEqual(h.saved.map(item => item.id), [firstId, secondId]); h.monitor.stop();
});

test('continuous pre-roll uses at most three live recorders and stop releases event and buffer sessions', async () => {
  const h = monitorHarness(); await h.monitor.start(h.video); h.monitor.setMode('armed');
  await h.clock.advance(35_000); h.monitor.beginOrExtendEvent(h.video, 'unknown-person');
  await h.clock.advance(35_000);
  assert.equal(h.FakeRecorder.instances.filter(recorder => recorder.state === 'recording').length, 3);
  assert.notEqual(h.monitor.activeEvent.session, h.monitor.recorderSession);
  assert.notEqual(h.monitor.activeEvent.session, h.monitor.previousSession);
  h.monitor.stop(); await settle();
  assert.equal(h.FakeRecorder.instances.filter(recorder => recorder.state === 'recording').length, 0);
  assert.equal(h.timers.size, 0);
});
