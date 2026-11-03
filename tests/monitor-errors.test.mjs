import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSaveError } from '../src/renderer/src/monitor-errors.ts';

test('storage errors give actionable Chinese messages without exposing raw IPC or local paths', () => {
  for (const [raw, expected] of [
    ["Error invoking remote method 'events:save': Error: ENOSPC: no space left on device, '/private/user/events.mp4'", /可用空间不足/],
    ["Error: EACCES: permission denied, '/private/user/events.json'", /检查目录权限/],
    ["Error invoking remote method 'events:save': Error: EISDIR: illegal operation on a directory, '/private/user/events.json.tmp'", /存储路径异常/],
    ['Error: ENOENT: missing directory', /存储路径异常/],
    ['unexpected native failure', /本地录像写入失败/]
  ]) {
    const message = describeSaveError(new Error(raw));
    assert.match(message, expected);
    assert.doesNotMatch(message, /Error invoking|\/private\//);
  }
  assert.equal(describeSaveError(new Error("Error invoking remote method 'events:save': Error: 当前平台缺少本地视频处理程序")), '当前平台缺少本地视频处理程序');
});
