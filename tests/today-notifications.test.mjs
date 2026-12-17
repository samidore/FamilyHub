/** Checks push Worker modules, Wrangler config, service worker, manifest, and RTDB rules. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workerModules = [
  'workers/push/src/encoding.mjs',
  'workers/push/src/firebaseAuth.mjs',
  'workers/push/src/rtdb.mjs',
  'workers/push/src/webPush.mjs',
  'workers/push/src/notifications.mjs',
  'workers/push/src/index.mjs',
];

test('push worker, service worker, wrangler config, firebase config, and install manifest remain valid', async () => {
  for (const path of [...workerModules, 'public/sw.js']) {
    const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${path}: ${result.stderr}`);
  }
  const wrangler = await readFile('workers/push/wrangler.toml', 'utf8');
  assert.match(wrangler, /main\s*=\s*"src\/index\.mjs"/);
  assert.match(wrangler, /0 23 \* \* \*/);
  assert.match(wrangler, /0 0 \* \* \*/);

  const firebaseJson = JSON.parse(await readFile('firebase.json', 'utf8'));
  assert.equal(firebaseJson.functions, undefined);
  assert.equal(firebaseJson.database.rules, 'database.rules.json');

  const manifest = JSON.parse(await readFile('public/manifest.webmanifest', 'utf8'));
  assert.equal(manifest.start_url, './today/');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
});

test('notification endpoint storage remains scoped to the owning household member', async () => {
  const rules = JSON.parse(await readFile('database.rules.json', 'utf8'));
  const deviceRules = rules.rules.households.$householdId.notificationDevices.$uid.$deviceId;
  assert.match(deviceRules['.read'], /auth\.uid == \$uid/);
  assert.match(deviceRules['.write'], /auth\.uid == \$uid/);
  assert.match(deviceRules['.write'], /members/);
  assert.match(deviceRules['.validate'], /endpoint/);
  assert.match(deviceRules.endpoint['.validate'], /https/);
  assert.equal(deviceRules.$other['.validate'], false);
  assert.equal(rules.rules.households.$householdId.notificationDispatch, undefined);
});
