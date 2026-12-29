// The scenarios of src/test/host/scenarios.ts, inside a REAL VS Code (#501): `extension · a real editor` in ci-extension.yml.
//
//   npm run bundle && npm run compile && xvfb-run -a node scripts/run-host.cjs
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

/** One launch of the editor with the scenarios; answers the exit code. `launch` is test-electron's `runTests`, a seam. */
async function main({ launch = (options) => require('@vscode/test-electron').runTests(options), env = process.env, log = console.log, error = console.error } = {}) {
  const vscodeExecutablePath = env.CREDS_HOST_VSCODE || undefined;
  if (vscodeExecutablePath !== undefined && !existsSync(vscodeExecutablePath)) {
    error(`run-host: CREDS_HOST_VSCODE names ${vscodeExecutablePath}, which does not exist: in CI run the preflight step again; locally unset it so the editor is downloaded`);
    return 1;
  }
  if (!existsSync(join(ROOT, 'dist', 'extension.js')) || !existsSync(join(ROOT, 'out', 'test', 'host', 'scenarios.js'))) {
    error('run-host: dist/extension.js or out/test/host/scenarios.js is missing: run npm run bundle first');
    return 1;
  }
  const scope = harnessScope.scope;
  const home = ownedDir(scope, 'host-home');
  const workspace = ownedDir(scope, 'host-ws');
  const out = ownedDir(scope, 'host-out');
  const extensions = ownedDir(scope, 'host-ext');
  // The editor's IPC socket lives in the user-data folder, and a socket path has a byte limit: under the short socket root.
  const userData = ownedDir(scope, 'hud', { parent: shortSocketRoot() });
  const childEnv = editorEnv(home, env);
  // runTests spawns the editor with this process's environment: it is the one the editor, and so the extension host, inherits.
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, childEnv);
  try {
    await Promise.race([
      launch({
        ...(vscodeExecutablePath === undefined ? {} : { vscodeExecutablePath }),
        extensionDevelopmentPath: ROOT,
        extensionTestsPath: join(ROOT, 'out', 'test', 'host', 'scenarios.js'),
        // `--disable-extensions` so nothing installed can change the answer; folders of this run's own; no OS keyring.
        launchArgs: [workspace, '--disable-extensions', `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`, '--password-store=basic'],
        extensionTestsEnv: { CREDS_HOST_HOME: home, CREDS_HOST_USER_DATA: userData, CREDS_HOST_OUT: out },
      }),
      bounded(LAUNCH_MS, 'the editor with the scenarios'),
    ]);
  } catch (reason) {
    error(`real-editor scenarios: FAILED: ${reason instanceof Error ? reason.message : String(reason)}`);
    return 1;
  }
  log('real-editor scenarios: passed');
  return 0;
}

module.exports = { editorEnv, main };

if (require.main === module) {
  harnessScope.run(() => main());
}
