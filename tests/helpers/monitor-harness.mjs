import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { decideRecognition } from '../../src/shared/decision.ts';
import { describeSaveError } from '../../src/renderer/src/monitor-errors.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { appendEventMoment } from '../../src/shared/event-timeline.ts';

const source = stripTypeScriptTypes(readFileSync(new URL('../../src/renderer/src/monitor.ts', import.meta.url), 'utf8'))
  .replace(/^import .*;$/gm, '')
  .replace('export class CameraMonitor', 'class CameraMonitor') + '\nmodule.exports = { CameraMonitor };';
export const settle = () => new Promise((resolve) => setImmediate(resolve));
export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function monitorHarness() {
  let time = 100_000;
  let timerId = 0;
  const timers = new Map();
  const modes = [];
  const messages = [];
  const saved = [];
  const connections = [];
  const pendingSaves = [];
  const trackEvents = new EventTarget();
  const track = { addEventListener:(...args)=>trackEvents.addEventListener(...args), end(){this.readyState='ended';trackEvents.dispatchEvent(new Event('ended'));}, label:'Test Camera', getSettings:()=>({deviceId:'fake-camera',width:640,height:360}), readyState: 'live', stop() { this.readyState = 'ended'; } };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const video = { srcObject: null, videoWidth: 640, videoHeight: 360, play: async () => {}, pause: () => {} };
  const media = { getUserMedia: async () => stream };
  const bridge = { saveEvent: async (payload) => { saved.push(payload); return payload; } };
  class FakeRecorder extends EventTarget {
    static instances = [];
    constructor() { super(); FakeRecorder.instances.push(this); }
    static isTypeSupported() { return true; }
    state = 'inactive';
    mimeType = 'video/webm';
    start() { this.state = 'recording'; }
    stop() {
      if (this.state === 'inactive') throw new Error('Recorder already stopped');
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(['complete recorded session']) });
        this.dispatchEvent(new Event('stop'));
      });
    }
  }
  class FakeFaceEngine {
    load = async () => {};
    hasOwner = () => false;
    analyze = async () => ({ faceCount: 1, ownerFaceCount: 0, unknownFaceCount: 1, personCount: 1, unverifiedPersonCount: 1 });
  }
  class FakeMotionDetector {
    threshold = .075;
    reset() {}
    score() { return 0; }
  }
  const schedule = (fn, delay, interval = false) => {
    const id = ++timerId;
    timers.set(id, { fn, due: time + delay, interval: interval ? delay : 0 });
    return id;
  };
  const fakeWindow = {
    sentry: bridge,
    setTimeout: (fn, delay) => schedule(fn, delay),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    clearInterval: (id) => timers.delete(id)
  };
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  }
  const module = { exports: {} };
  vm.runInNewContext(source, {
    exports: module.exports, module,
    FaceEngine: FakeFaceEngine, MotionDetector: FakeMotionDetector, decideRecognition, appendEventMoment, describeSaveError, DEFAULT_SETTINGS,
    window: fakeWindow, navigator: { mediaDevices: media }, MediaRecorder: FakeRecorder,
    Error, Blob, crypto: webcrypto, Date: ClockDate, performance: { now: () => time },
    document: { createElement: () => ({
      getContext: () => ({ drawImage: () => {} }),
      toBlob: (resolve) => resolve(new Blob(['trigger screenshot']))
    }) }
  }, { filename: 'monitor.ts' });
  const monitor = new module.exports.CameraMonitor({
    onPendingSave: pending => pendingSaves.push(pending), onMode: (mode) => modes.push(mode), onConnection: connected=>connections.push(connected), onMotionScore: () => {},
    onMessage: (message) => messages.push(message), onOwnerState: () => {}, onEventSaved: () => {}
  });
  const clock = {
    async advance(milliseconds) {
      const end = time + milliseconds;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        const [id, timer] = next;
        time = timer.due;
        if (timer.interval) timer.due += timer.interval;
        else timers.delete(id);
        timer.fn();
        await settle();
      }
      time = end;
      await settle();
    }
  };
  return { monitor, video, stream, track, media, bridge, clock, modes, messages, saved, connections, pendingSaves, timers, FakeRecorder };
}
