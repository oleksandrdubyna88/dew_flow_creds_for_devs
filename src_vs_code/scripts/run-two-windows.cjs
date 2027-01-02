// One lock and one unlock for every window, in a REAL VS Code with several windows (#464): `extension · a real editor` in ci-extension.yml.
//
//   npm run compile && xvfb-run -a node scripts/run-two-windows.cjs        (Linux only)
//
// And one storage for every window (#582): what one window saved outlives a write of another, a restart and a reinstall.
//
// And a vault from a file (#632): a second editor, which has nothing of the first, gets everything back and keeps it through a restart.
//
// The windows run src/test/host/twoWindows.ts, bundled into an extension of its own: the product's lock and wiring, a vault made here,
// a PIN "typed" by the scenario. NEVER A REAL VAULT: the editor's folders and HOME belong to this run, as in run-host.cjs. Nothing is
// retried. The exit code is the answer: a window that does not start, a wrong state and a missing answer are all non-zero.
'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { editorEnv, stopEditor } = require('./run-host.cjs');

const ROOT = join(__dirname, '..');
const START_MS = 90_000;
const ANSWER_MS = 20_000;
/** Measured: 0.2 s between two windows of one editor. Far more here, because a busy runner is slow and a wrong state never becomes right. */
const FOLLOW_MS = 10_000;
/** Each window looks every 10 s, and the last one may have to come round again. */
const TIDIED_MS = 45_000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(ready, what, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    if (await ready()) return;
  }
  assert.fail(`${what} (waited ${ms / 1000} s)`);
}

/** The vault of the scenario, and the PIN that opens it: made here, used once, removed with the folder. */
function writeVault(orders, accountId = 'two-windows') {
  const { encryptJsonWrapped } = require(join(ROOT, 'out', 'cryptoUtils.js'));
  const { wrapWithPin } = require(join(ROOT, 'out', 'keyWrap.js'));
  const account = { accountId, email: 'me@corp.test', provider: 'google' };
  const pin = crypto.randomBytes(12).toString('hex');
  const master = crypto.randomBytes(32);
  const content = encryptJsonWrapped({ nodes: [] }, master, [wrapWithPin(master, account.accountId, pin, Date.now())]);
  fs.writeFileSync(join(orders, 'vault.json'), JSON.stringify({ account, pin, content }));
  return crypto.createHash('sha256').update(master).digest('hex');
}

/** The windows' extension as a package, which the editor installs the way it installs any other. */
function packageExtension(folder) {
  fs.writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'two-windows', displayName: 'two-windows', description: 'test only', publisher: 'test', version: '0.0.1', license: 'MIT', engines: { vscode: '^1.93.0' }, main: './main.js', activationEvents: ['onStartupFinished'] }));
  fs.writeFileSync(join(folder, 'README.md'), 'test only\n');
  fs.writeFileSync(join(folder, 'LICENSE.txt'), 'MIT\n');
  require('esbuild').buildSync({ entryPoints: [join(ROOT, 'out', 'test', 'host', 'twoWindows.js')], bundle: true, platform: 'node', target: 'node18', format: 'cjs', external: ['vscode'], outfile: join(folder, 'main.js') });
  const vsix = join(folder, 'two-windows.vsix');
  const packed = spawnSync(process.execPath, [join(ROOT, 'node_modules', '@vscode', 'vsce', 'vsce'), 'package', '--no-dependencies', '--allow-missing-repository', '--out', vsix], { cwd: folder, encoding: 'utf8' });
  assert.equal(packed.status, 0, `the test extension could not be packaged: ${packed.stdout}${packed.stderr}`);
  return vsix;
}

async function editorOf(scope) {
  const electron = require('@vscode/test-electron');
  const exe = process.env.CREDS_HOST_VSCODE || await electron.downloadAndUnzipVSCode();
  const [cli] = electron.resolveCliArgsFromVSCodeExecutablePath(exe, { reuseMachineInstall: true });
  const userData = ownedDir(scope, 'hud2', { parent: shortSocketRoot() });
  const orders = ownedDir(scope, 'two-orders');
  const base = [`--user-data-dir=${userData}`, `--extensions-dir=${ownedDir(scope, 'two-ext')}`, '--no-sandbox', '--password-store=basic'];
  const env = { ...editorEnv(ownedDir(scope, 'two-home')), CREDS_TWO_WINDOWS: orders };
  fs.mkdirSync(join(userData, 'User'));
  fs.writeFileSync(join(userData, 'User', 'settings.json'), JSON.stringify({ 'security.workspace.trust.enabled': false, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off', 'window.restoreWindows': 'none', 'window.confirmBeforeClose': 'never', 'extensions.autoUpdate': false }));
  const installed = spawnSync(cli, [...base, '--install-extension', packageExtension(ownedDir(scope, 'two-src')), '--force'], { env, encoding: 'utf8' });
  assert.equal(installed.status, 0, `the test extension could not be installed: ${installed.stdout}${installed.stderr}`);
  scope.after(() => stopEditor(userData)); // on every way out, a signal too, and before the folders go
  return { exe, base, env, orders, userData, workspaces: ownedDir(scope, 'two-ws') };
}

/** Start a window named `name`, and answer how to order it about. */
async function open(editor, name) {
  const folder = join(editor.workspaces, name);
  const started = join(editor.orders, `started-${name}`);
  fs.mkdirSync(folder, { recursive: true });
  fs.rmSync(started, { force: true });
  spawn(editor.exe, [...editor.base, '--skip-welcome', '--skip-release-notes', '--disable-gpu', '--new-window', folder], { env: editor.env, stdio: 'ignore', detached: true }).unref();
  await until(() => fs.existsSync(started), `window ${name} did not start`, START_MS);
  return (op) => order(editor, name, op);
}

let last = 0;
async function order(editor, name, op) {
  const id = (last += 1);
  const file = join(editor.orders, `order-${name}-${id}`);
  const answer = join(editor.orders, `answer-${id}`);
  fs.writeFileSync(`${file}.part`, JSON.stringify({ id, op }));
  fs.renameSync(`${file}.part`, file);
  await until(() => fs.existsSync(answer), `window ${name} did not answer to ${op}`, ANSWER_MS);
  const said = JSON.parse(fs.readFileSync(answer, 'utf8'));
  assert.equal(said.error, undefined, `window ${name} failed to ${op}`);
  return said;
}

const say = (line) => console.log(`  ok   ${line}`);
const opens = (window, what) => until(async () => !(await window('state')).locked, what, FOLLOW_MS);

async function scenario(editor, master) {
  const A = await open(editor, 'A');
  const B = await open(editor, 'B');
  assert.deepEqual([(await A('state')).locked, (await B('state')).locked], [true, true], 'two new windows start locked');

  assert.equal((await A('unlock')).value, master);
  await opens(B, 'an unlock in A did not open B');
  say('an unlock in one window opens the other');

  await A('forgetPin'); // so that B has no way to the key but A, once it has heard that the PIN is gone
  await until(async () => (await B('hasPin')).value === false, 'B still has the PIN', FOLLOW_MS);
  const passed = await B('quiet');
  assert.deepEqual([passed.value, passed.asked], [master, 0], 'B did not get the key from A without asking');
  say('the other window gets the key, and nobody is asked');

  await A('lock');
  assert.equal((await B('state')).locked, true, 'a lock in A did not lock B at once');
  assert.equal((await B('quiet')).value, 'none', 'B still opens the vault after the lock');
  const C = await open(editor, 'C');
  assert.equal((await C('state')).locked, true, 'a window opened after a lock is open');
  say('a lock in one window locks the other at once, and a new one');

  assert.equal((await C('unlock')).value, master);
  await opens(A, 'an unlock in C did not open A');
  await restart(editor, A);
  const again = await open(editor, 'A');
  await opens(again, 'vaults that were open are locked after a restart');
  await again('lock');
  await restart(editor, again);
  assert.equal((await (await open(editor, 'A'))('state')).locked, true, 'a lock did not outlive a restart');
  say('open and locked both outlive a restart of the editor');
}

/** One storage for every window (#582), over the editor's own `globalState`. */
async function saves(editor) {
  const both = ['A', 'B'];
  const A = await open(editor, 'A');
  const B = await open(editor, 'B');
  await A('saveEntry');
  await B('openRow'); // at once: the editor has not told B of A's save
  await B('saveEntry');
  await A('openRow');
  assert.deepEqual([(await A('names')).value, (await B('names')).value], [both, both], 'a save was undone by another window');
  say('a save in one window outlives a write of another');

  for (const [from, to] of [[A, B], [B, A], [A, B]]) {
    const { value } = await from('newPassword');
    assert.equal((await to('password')).value, value, 'a window took an old password for the new one'); // at once, too
  }
  say('a password changed in one window is never read as the old one in another');
  const records = join(editor.userData, 'User', 'globalStorage', 'test.two-windows', 'secret-records');
  assert.equal(fs.readdirSync(records).length, 3, 'the changes of one entry have one file, beside the two that stay');
  await until(() => fs.readdirSync(records).length === 2, 'the file of a change that both windows have heard of stays', TIDIED_MS);
  say('the file that tells of a change goes once both windows have heard');

  await restart(editor, A);
  assert.deepEqual((await (await open(editor, 'A'))('names')).value, both, 'a save did not outlive a restart');
  await restart(editor, await open(editor, 'B'));
  fs.rmSync(join(editor.userData, 'User', 'globalStorage', 'test.two-windows'), { recursive: true });
  assert.deepEqual((await (await open(editor, 'A'))('names')).value, both, 'the copy for a reinstall is not complete');
  say('the saves outlive a restart, and the loss of the folder that a reinstall deletes');
}

/** A vault goes from one computer to a new one in a file (#632): nothing else is carried over, as after a reinstall of the system. */
async function reinstall(old, editorOfNew) {
  const { WHOLE } = require(join(ROOT, 'out', 'test', 'restoreValues.js'));
  const before = await open(old, 'old');
  await before('fill');
  await before('copy');
  await restart(old, before);
  const fresh = await editorOfNew();
  for (const name of ['vault.json', 'carried.enc']) fs.copyFileSync(join(old.orders, name), join(fresh.orders, name));
  fs.rmSync(old.userData, { recursive: true });

  const first = await open(fresh, 'new');
  assert.deepEqual((await first('whole')).value, { rows: [], values: {} }, 'the new computer is not empty');
  assert.deepEqual((await first('restore')).value, [], 'the restore said an error');
  assert.deepEqual((await first('whole')).value, WHOLE, 'the restore did not bring everything');
  fs.rmSync(join(fresh.orders, 'carried.enc'));
  await restart(fresh, first);
  const again = await open(fresh, 'new');
  assert.deepEqual((await again('whole')).value, WHOLE, 'what was restored did not outlive a restart');
  await again('saveEntry');
  assert.deepEqual((await again('names')).value.filter((name) => name === 'new'), ['new'], 'the restored vault takes no new entry');
  say('a vault comes back from a file on a new computer, whole, and outlives a restart there');
}

/** Quit the whole editor the way a person does, so that it writes its storage. */
async function restart(editor, window) {
  await window('quit');
  await until(() => spawnSync('pgrep', ['-f', '--', `--user-data-dir=${editor.userData}`]).status !== 0, 'the editor did not quit', START_MS);
}

async function main(scope) {
  if (process.platform !== 'linux') {
    console.error(`run-two-windows: Linux-only, as run-host.cjs; not on ${process.platform}`);
    return 64;
  }
  const editor = await editorOf(scope);
  let fresh;
  try {
    await scenario(editor, writeVault(editor.orders));
    await restart(editor, (op) => order(editor, 'A', op)); // the scenario leaves it open
    await saves(editor);
    await restart(editor, (op) => order(editor, 'A', op));
    writeVault(editor.orders, 'reinstalled');
    await reinstall(editor, async () => (fresh = await editorOf(scope)));
    console.log('two real windows: passed');
    return 0;
  } catch (reason) {
    console.error(`two real windows: FAILED: ${reason instanceof Error ? reason.message : String(reason)}`);
    for (const { orders } of [editor, fresh].filter(Boolean)) {
      for (const name of fs.readdirSync(orders).filter((one) => one.endsWith('.log'))) console.error(`--- ${name}\n${fs.readFileSync(join(orders, name), 'utf8')}`);
    }
    return 1;
  }
}

if (require.main === module) {
  harnessScope.run(main);
}
