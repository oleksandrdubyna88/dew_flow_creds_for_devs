// The scenarios of src/test/host/scenarios.ts, inside a REAL VS Code (#501): `extension · a real editor` in ci-extension.yml.
//
//   npm run bundle && xvfb-run -a node scripts/run-host.cjs        (Linux only; bundle runs compile first)
//
// Every other test of this extension runs as a value or against stubs; this is the one place a person's editor is in the loop: the
// extension activates in a real extension host, registers what its manifest promises, writes into the editor's own storage, and marks
// its terminals for creds-mcp. Adapted from coai's scripts/run-host.mjs (coai #1181): `@vscode/test-electron` only downloads and
// launches the editor; what runs inside is the scenarios' own fifteen lines of reporting, no second test framework.
//
// NEVER A REAL VAULT. The editor runs with a HOME, XDG folders, a user-data folder and an extensions folder of this run's own (owned
// folders, removed at the end however the run ends), `--password-store=basic` and no D-Bus session, so its SecretStorage never reaches
// the OS keyring of whoever runs this. The vault of an extension lives in the user-data folder, which is this run's.
//
// The exit code is the whole point: a launch that fails, a scenario that fails and an empty scenario list are all non-zero. Nothing here
// is retried; the editor's DOWNLOAD is retried by scripts/host-preflight.cjs, whose `CREDS_HOST_VSCODE` this launches when it is set.
'use strict';

const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');

const ROOT = join(__dirname, '..');

/** How long the editor may take to launch and run every scenario before that is the failure. */
const LAUNCH_MS = 10 * 60 * 1000;

/**
 * Variables a run STARTED FROM INSIDE VS Code inherits, and which break the child editor: with `ELECTRON_RUN_AS_NODE=1` the editor's
 * binary behaves as plain Node and rejects its own arguments with Node's wording. Removed, with every `VSCODE_*` name.
 */
const POISONED = (name) => name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('VSCODE_');

/** The editor's environment: this process's, poisoned names and D-Bus removed, HOME and XDG folders pointed at `home`. */
function editorEnv(home, env = process.env) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !POISONED(name) && name !== 'DBUS_SESSION_BUS_ADDRESS'));
  return {
    ...kept,
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
  };
}

const bounded = (ms, what) => new Promise((_, no) => {
  setTimeout(() => { no(new Error(`${what} did not finish within ${Math.round(ms / 1000)} s`)); }, ms).unref();
});

/** The file the scenarios write when every one of them passed; the launcher requires it, so an editor that exits 0 early is no pass. */
const PASSED_MARKER = 'scenarios-passed';

/**
 * Stops the editor of THIS run (its main process is the one started with this run's `--user-data-dir`; its helpers end with it): a
 * timed-out `runTests` cannot be cancelled, and the editor must not outlive the folders it writes in. pkill never matches itself.
 */
function stopEditor(userData, { pkill = (signal) => spawnSync('pkill', [`-${signal}`, '-f', '--', `--user-data-dir=${userData}`]) } = {}) {
  pkill('TERM');
  spawnSync('sleep', ['2']);
  pkill('KILL');
}

/** What is missing for a launch, as the sentence, or undefined. */
function missingBuild(vscodeExecutablePath) {
  if (vscodeExecutablePath !== undefined && !existsSync(vscodeExecutablePath)) {
    return `CREDS_HOST_VSCODE names ${vscodeExecutablePath}, which does not exist: in CI run the preflight step again; locally unset it so the editor is downloaded`;
  }
  for (const [built, script] of [[join(ROOT, 'dist', 'extension.js'), 'npm run bundle'], [join(ROOT, 'out', 'test', 'host', 'scenarios.js'), 'npm run compile']]) {
    if (!existsSync(built)) return `${built} is missing: run ${script} first`;
  }
  return undefined;
}

/** The folders of one launch, all owned by `scope`. The user-data folder holds the editor's IPC socket, whose path has a byte limit. */
const folders = (scope) => ({
  home: ownedDir(scope, 'host-home'),
  workspace: ownedDir(scope, 'host-ws'),
  out: ownedDir(scope, 'host-out'),
  extensions: ownedDir(scope, 'host-ext'),
  userData: ownedDir(scope, 'hud', { parent: shortSocketRoot() }),
});

/** runTests spawns the editor with THIS process's environment: it is set for the launch, and put back after. */
async function withEnv(childEnv, body) {
  const saved = { ...process.env };
  const replace = (next) => {
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, next);
  };
  replace(childEnv);
  try {
    return await body();
  } finally {
    replace(saved);
  }
}

/** One launch of the editor with the scenarios; answers the exit code. `launch` (test-electron's `runTests`), `missing` and `scope` are seams. */
async function main({ launch = (options) => require('@vscode/test-electron').runTests(options), missing: missingOf = missingBuild, scope = harnessScope.scope, env = process.env, platform = process.platform, log = console.log, error = console.error } = {}) {
  if (platform !== 'linux') {
    error(`run-host: Linux-only: HOME, XDG and --password-store=basic keep the editor off the real profile and keyring there, and not on ${platform}`);
    return 64;
  }
  const vscodeExecutablePath = env.CREDS_HOST_VSCODE || undefined;
  const missing = missingOf(vscodeExecutablePath);
  if (missing !== undefined) {
    error(`run-host: ${missing}`);
    return 1;
  }
  const { home, workspace, out, extensions, userData } = folders(scope);
  try {
    await withEnv(editorEnv(home, env), () => Promise.race([
      launch({
        ...(vscodeExecutablePath === undefined ? {} : { vscodeExecutablePath }),
        extensionDevelopmentPath: ROOT,
        extensionTestsPath: join(ROOT, 'out', 'test', 'host', 'scenarios.js'),
        // `--disable-extensions` so nothing installed can change the answer; folders of this run's own; no OS keyring.
        launchArgs: [workspace, '--disable-extensions', `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`, '--password-store=basic'],
        extensionTestsEnv: { CREDS_HOST_HOME: home, CREDS_HOST_USER_DATA: userData, CREDS_HOST_OUT: out },
      }),
      bounded(LAUNCH_MS, 'the editor with the scenarios'),
    ]));
  } catch (reason) {
    stopEditor(userData);
    error(`real-editor scenarios: FAILED: ${reason instanceof Error ? reason.message : String(reason)}`);
    return 1;
  }
  if (!existsSync(join(out, PASSED_MARKER))) {
    error('real-editor scenarios: FAILED: the editor exited 0 but the scenarios never said they all passed (closed early?)');
    return 1;
  }
  log('real-editor scenarios: passed');
  return 0;
}

module.exports = { PASSED_MARKER, editorEnv, main, stopEditor };

if (require.main === module) {
  // harnessScope.run closes the owned folders and EXITS with the code, so nothing left behind holds the step open.
  harnessScope.run(() => main());
}
