// The real-editor launcher (`scripts/run-host.cjs`, #501): the editor's environment, the environment put back after a launch, and the
// rule that only the scenarios' own "all passed" file makes a pass. `launch` and `scope` are values: no editor starts here.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PASSED_MARKER, editorEnv, main, type LaunchOptions } from '../../scripts/run-host.cjs';

test('the editor gets a home of its own: poisoned names and D-Bus out, XDG folders inside that home', () => {
  const env = editorEnv('/run/home', { PATH: '/usr/bin', HOME: '/home/me', ELECTRON_RUN_AS_NODE: '1', VSCODE_IPC_HOOK_CLI: '/s', DBUS_SESSION_BUS_ADDRESS: 'unix:x' });
  assert.deepEqual(env, { PATH: '/usr/bin', HOME: '/run/home', XDG_CONFIG_HOME: '/run/home/.config', XDG_DATA_HOME: '/run/home/.local/share', XDG_CACHE_HOME: '/run/home/.cache' });
});

test('a launch that ends without the scenarios\' file is a failure, and this process\'s environment is put back', async (t) => {
  const before = { ...process.env };
  const errors: string[] = [];
  let seenHome = '';
  const code = await main({ scope: t, missing: () => undefined, platform: 'linux', env: { PATH: process.env.PATH }, error: (line) => { errors.push(line); }, log: () => undefined, launch: async () => { seenHome = process.env.HOME ?? ''; } });
  assert.equal(code, 1);
  assert.match(errors.join('\n'), /exited 0 but the scenarios never said they all passed/);
  assert.notEqual(seenHome, before.HOME, 'the editor was launched with the real HOME');
  assert.deepEqual({ ...process.env }, before);
});

test('a launch whose scenarios wrote their file passes', async (t) => {
  const launch = async (options: LaunchOptions) => { writeFileSync(join(options.extensionTestsEnv.CREDS_HOST_OUT, PASSED_MARKER), '4\n'); };
  assert.equal(await main({ scope: t, missing: () => undefined, platform: 'linux', env: {}, launch, log: () => undefined, error: () => undefined }), 0);
});

test('anywhere but Linux the launcher refuses before it makes a folder', async () => {
  const errors: string[] = [];
  assert.equal(await main({ platform: 'darwin', env: {}, error: (line) => { errors.push(line); }, launch: async () => { assert.fail('launched'); } }), 64);
  assert.match(errors[0] ?? '', /Linux-only/);
});
