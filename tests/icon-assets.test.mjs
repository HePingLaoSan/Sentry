import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

test('macOS icon assets are configured and present', async () => {
  assert.equal(packageJson.build.mac.icon, 'assets/sentry.icns');
  assert.equal(packageJson.build.mac.extendInfo.LSUIElement, true);
  assert.ok(packageJson.build.files.includes('assets/sentry-menu-template.png'));
  for (const file of ['assets/sentry-icon.svg', 'assets/sentry-icon.png', 'assets/sentry.icns', 'assets/sentry-menu-template.png']) {
    const fullPath = path.join(root, file);
    await access(fullPath);
    assert.ok((await stat(fullPath)).size > 100, `${file} should not be empty`);
  }

  const mainSource = await readFile(path.join(root, 'src/main/index.ts'), 'utf8');
  assert.match(mainSource, /sentry-menu-template\.png/);
  assert.match(mainSource, /nativeImage\.createFromPath/);
});
