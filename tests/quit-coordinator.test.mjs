import test from 'node:test';
import assert from 'node:assert/strict';
import { QuitCoordinator } from '../src/main/quit-coordinator.ts';

function gate() {
  let resolve; let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('all quit requests wait for one pending video save before exit', async () => {
  const coordinator = new QuitCoordinator();
  const save = gate(); let preparations = 0; let exits = 0;
  const prepare = () => { preparations++; return save.promise; };
  const first = coordinator.request(prepare, () => { exits++; });
  const second = coordinator.request(prepare, () => { exits++; });
  await Promise.resolve();
  assert.equal(first, second);
  assert.equal(preparations, 1);
  assert.equal(exits, 0);
  save.resolve(); await first;
  assert.equal(exits, 1);
});

test('a failed save prevents exit and a later quit request can retry', async () => {
  const coordinator = new QuitCoordinator(); let exits = 0;
  await assert.rejects(coordinator.request(async () => { throw new Error('disk full'); }, () => { exits++; }), /disk full/);
  assert.equal(exits, 0);
  await coordinator.request(async () => {}, () => { exits++; });
  assert.equal(exits, 1);
});
