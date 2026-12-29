// The SETUP of the real-editor job (`extension · a real editor`, ci-extension.yml), checked before any scenario runs (#501; owner
// 2026-12-29: "add a check that everything downloaded, installed and so on").
//
//   node scripts/host-preflight.cjs --vsix PATH [--export-env FILE] [--vscode-version x.y.z|stable]
//
// Why a separate step. The real-editor job is required before a store release. When it is red, a broken SETUP (the editor's download,
// the extension's install, the virtual display, the node dependencies) and a broken SCENARIO must not look the same: one red step and a
// long log. This answers the setup questions one by one, stops at the first that fails, and says which in one plain sentence (on GitHub
// Actions also as an `::error` annotation titled "real-editor setup"). A red scenario step after a green preflight is a red scenario.
//
// The checks, in order: the node dependencies load; the compiled output and the `.vsix` exist; the virtual display is up (Linux); VS Code
// downloads (test-electron checks the archive's sha256 itself), tried up to DOWNLOAD_ATTEMPTS times, the ONLY retried thing here and
// never a scenario; the downloaded editor runs `--version`; the `.vsix` installs into that editor, in a folder of this run's own, and the
// editor lists `publisher.name@version`. On success `CREDS_HOST_VSCODE=<executable>` is appended to the `--export-env` file, and
// `run-host.cjs` launches that editor instead of downloading a second time. That the extension ACTIVATES is the first assertion of the
// first scenario, with its own sentence: activation needs the editor running, which is the scenarios' step.
//
// Exit 0: the setup is sound; 1: it is not (the sentence says what); 64: bad arguments, or not Linux (the job and its isolation are
// Linux-only: on macOS and Windows the editor would reach the real profile and keyring). Adapted from coai's scripts/host-preflight.mjs (coai #1181).
'use strict';

const { spawn } = require('node:child_process');
const { createConnection } = require('node:net');
const { accessSync, appendFileSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const ROOT = join(__dirname, '..');

/** How many times the editor's download is tried before the preflight says it failed. */
const DOWNLOAD_ATTEMPTS = 3;

/** The waits between download attempts: before the second, before the third. */
const DOWNLOAD_WAITS_MS = [10_000, 30_000];

/**
 * How long ONE download attempt may take, end to end. test-electron's own timeout is an IDLE timeout: a trickling answer or a hung unzip
 * would otherwise hold the step until the job's limit. An attempt that runs out of this is FINAL, not retried: the late attempt may still be
 * writing into the cache folder, and a second one would write into the same folder.
 */
const DOWNLOAD_WALL_MS = 10 * 60 * 1000;

/** How long one editor command (`--version`, `--install-extension`, `--list-extensions`) may take. */
const CHILD_MS = 2 * 60 * 1000;

/** The prefix of every line this prints, so a reader of a long log can find them. */
const PREFIX = 'real-editor preflight';

/** The arguments, or `{ error }` naming the one that is wrong. */
function parseArgs(argv) {
  const out = { vsix: undefined, exportEnv: undefined, vscodeVersion: 'stable' };
  const names = { '--vsix': 'vsix', '--export-env': 'exportEnv', '--vscode-version': 'vscodeVersion' };
  for (let i = 0; i < argv.length; i += 2) {
    const key = names[argv[i]];
    if (key === undefined) return { error: `unknown argument ${argv[i]}` };
    const value = argv[i + 1];
    if (value === undefined || value.trim() === '' || value.startsWith('--')) return { error: `${argv[i]} needs a value` };
    out[key] = value;
  }
  if (out.vsix === undefined) return { error: '--vsix PATH is required: the package whose install is checked' };
  return out;
}

/**
 * Where the X server of `display` listens, for a LOCAL display (`:99`, `:0.0`, `unix:1`); `{ network: true }` for a display on another
 * host (`localhost:10.0`), whose socket is not a file; `{ unsupported: true }` for anything else.
 */
function displaySocket(display) {
  const local = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(display);
  if (local !== null) return { socket: `/tmp/.X11-unix/X${local[1]}` };
  return /^[^:]+:\d+(?:\.\d+)?$/.test(display) ? { network: true } : { unsupported: true };
}

/** The last `count` non-empty lines of a command's output, for a sentence that has to say why. */
const tail = (text, count = 5) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '').slice(-count).join(' | ');

const reasonOf = (reason) => (reason instanceof Error ? reason.message : String(reason));

/** The most output kept per stream: the END of it, which is where a failure says why. */
const KEEP_BYTES = 1024 * 1024;

/**
 * The editor's command, run once and bounded; answers `{ code, stdout, stderr }` (code -1 when it never ran or was stopped) and never
 * throws. Linux's `bin/code` is a shell script that starts Electron as its child, so the command gets a process GROUP of its own and the
 * deadline stops the whole group (SIGTERM, a grace, then SIGKILL) before the answer.
 */
const runCommand = (file, args, { env, ms = CHILD_MS, killGraceMs = 2_000 }) => new Promise((resolve) => {
  const out = { stdout: '', stderr: '' };
  let answered = false;
  let timedOut = false;
  let grace;
  const answer = (code, why = '') => {
    if (answered) return;
    answered = true;
    clearTimeout(deadline);
    clearTimeout(grace);
    // A command the deadline stopped is said as a timeout, even when it ended on the SIGTERM before the SIGKILL.
    const said = timedOut ? `stopped after ${Math.round(ms / 1000)} s without finishing` : why;
    resolve({ code: timedOut ? -1 : code, stdout: out.stdout, stderr: said === '' ? out.stderr : `${out.stderr}\n${said}` });
  };
  const child = spawn(file, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stopGroup = (signal) => {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // the group is already gone
    }
  };
  const deadline = setTimeout(() => {
    timedOut = true;
    stopGroup('SIGTERM');
    grace = setTimeout(() => {
      stopGroup('SIGKILL');
      answer(-1);
    }, killGraceMs);
  }, ms);
  for (const name of ['stdout', 'stderr']) {
    child[name].setEncoding('utf8');
    child[name].on('data', (chunk) => { out[name] = `${out[name]}${chunk}`.slice(-KEEP_BYTES); });
  }
  child.on('error', (reason) => { answer(-1, `it did not start: ${reasonOf(reason)}`); });
  child.on('close', (code, signal) => { answer(code ?? -1, code === null ? `ended by ${signal}` : ''); });
});

/** `undefined` when something accepts a connection on the Unix socket `path` within two seconds; otherwise why not. */
const connectsTo = (path, ms = 2_000) => new Promise((resolve) => {
  const socket = createConnection({ path });
  const done = (why) => {
    clearTimeout(timer);
    socket.destroy();
    resolve(why);
  };
  const timer = setTimeout(() => { done(`no answer within ${Math.round(ms / 1000)} s`); }, ms);
  socket.once('connect', () => { done(undefined); });
  socket.once('error', (reason) => { done(reason.code ?? reasonOf(reason)); });
});

/** One download attempt, bounded by the wall clock: `{ path }`, `{ failed }` or `{ timedOut: true }`. */
async function oneDownload(download, options, wallMs) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => { resolve({ timedOut: true }); }, wallMs); });
  try {
    return await Promise.race([download(options).then((path) => ({ path }), (reason) => ({ failed: reasonOf(reason) })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Check 3: the virtual display is up. Answers the sentence that says why not, or undefined. */
async function displayProblem({ env, platform, exists, socketAnswers, say }) {
  if (platform !== 'linux') {
    say(`display: not needed on ${platform}`);
    return undefined;
  }
  const display = env.DISPLAY ?? '';
  if (display === '') return 'the virtual display is not up: DISPLAY is not set (run this, and the scenarios, under xvfb-run)';
  const where = displaySocket(display);
  if (where.unsupported) return `the virtual display is not up: DISPLAY=${display} is not a display name this check understands`;
  if (where.socket !== undefined) {
    if (!exists(where.socket)) return `the virtual display is not up: DISPLAY=${display} has no X server socket ${where.socket}`;
    // A socket file outlives a server that exited: something must answer on it.
    const refused = await socketAnswers(where.socket);
    if (refused !== undefined) return `the virtual display is not up: nothing answers on ${where.socket} (${refused}); its X server has exited`;
  }
  say(where.network ? `display: DISPLAY=${display} is a network display; its socket is not checked` : `display: DISPLAY=${display} is up (${where.socket})`);
  return undefined;
}

/**
 * The cache folder of one attempt: `.vscode-test` (git- and vsce-ignored), where a local run finds the editor it downloaded before; a
 * RETRY gets a folder of its own, so it never builds on what a failed attempt half wrote.
 */
const cacheFor = (root, attempt) => (attempt === 1 ? join(root, '.vscode-test') : join(root, '.vscode-test', `retry-${attempt}`));

/** Check 4: the download, the only retried thing. Answers `{ executablePath }` or `{ problem }`. */
async function download({ testElectron, version, root, waits, wallMs, sleep, say }) {
  let last = '';
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    const options = { version, cachePath: cacheFor(root, attempt), extensionDevelopmentPath: root, timeout: 60_000 };
    say(`downloading VS Code ${version} (attempt ${attempt}/${DOWNLOAD_ATTEMPTS}, at most ${Math.round(wallMs / 60_000)} min) …`);
    const outcome = await oneDownload(testElectron.downloadAndUnzipVSCode, options, wallMs);
    if (outcome.timedOut) {
      return { problem: `VS Code download failed: attempt ${attempt}/${DOWNLOAD_ATTEMPTS} did not finish within ${Math.round(wallMs / 60_000)} min, and is not tried again (it may still be writing the cache folder)` };
    }
    if (outcome.path !== undefined) return { executablePath: outcome.path };
    last = outcome.failed;
    if (attempt < DOWNLOAD_ATTEMPTS) {
      const wait = waits[attempt - 1] ?? waits.at(-1) ?? 0;
      say(`VS Code download attempt ${attempt}/${DOWNLOAD_ATTEMPTS} failed: ${last}; trying again in ${Math.round(wait / 1000)} s`);
      await sleep(wait);
    }
  }
  return { problem: `VS Code download failed after ${DOWNLOAD_ATTEMPTS} attempts: ${last}` };
}

/**
 * The installed package holds the file its manifest starts (`main`): the scenarios load the extension from the checkout, so a `.vsix`
 * that left `dist/` out would otherwise pass them. The sentence, or undefined.
 */
function installedMainProblem({ folder, installed, exists }) {
  const file = join(folder, 'e', `${installed.id}-${installed.version}`, installed.main);
  return exists(file) ? undefined : `the extension did not install whole: the installed package has no ${installed.main} (${file}); check .vscodeignore`;
}

/** Check 6: the package installs into THAT editor, in a folder of this run's own, the editor lists it, and it holds its `main`. */
async function installProblem({ cli, vsix, installed, version, childEnv, run, exists, makeTemp, removeTemp, say }) {
  const expected = `${installed.id}@${installed.version}`;
  let folder;
  try {
    folder = makeTemp();
  } catch (reason) {
    return `the extension's install could not be checked: no temporary folder for it (${reasonOf(reason)})`;
  }
  try {
    const profile = ['--extensions-dir', join(folder, 'e'), '--user-data-dir', join(folder, 'u')];
    say(`installing ${vsix} into VS Code ${version} …`);
    const install = await run(cli, [...profile, '--install-extension', vsix, '--force'], { env: childEnv });
    if (install.code !== 0) return `the extension did not install: the editor's --install-extension exited ${install.code}: ${tail(`${install.stdout}\n${install.stderr}`)}`;
    const listed = await run(cli, [...profile, '--list-extensions', '--show-versions'], { env: childEnv });
    if (listed.code !== 0) return `the editor could not verify the install: its --list-extensions exited ${listed.code}: ${tail(`${listed.stdout}\n${listed.stderr}`)}`;
    const lines = listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
    if (!lines.some((line) => line.toLowerCase() === expected.toLowerCase())) {
      return `the extension did not install: ${expected} is not listed by the editor (listed: ${lines.join(', ') || 'nothing'})`;
    }
    return installedMainProblem({ folder, installed, exists });
  } finally {
    removeTemp(folder);
  }
}

/**
 * The checks, in order; answers the exit code. Every argument after `argv` is a seam of its test (src/test/hostPreflight.test.ts):
 * `importTestElectron`, `exists`, `nonEmpty`, `socketAnswers`, `executable`, `run`, `sleep`, `makeTemp`/`removeTemp`, `appendEnv`,
 * `manifest`, `env`, `platform`, `waits`, `wallMs`, `log`, `error`.
 */
async function preflight({
  argv = [],
  importTestElectron = () => Promise.resolve(require('@vscode/test-electron')),
  exists = existsSync,
  nonEmpty = (path) => statSync(path).size > 0,
  socketAnswers = connectsTo,
  executable = (path) => { accessSync(path, constants.X_OK); },
  run = runCommand,
  sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); }),
  makeTemp = () => mkdtempSync(join(tmpdir(), 'creds-pf-')),
  removeTemp = (folder) => { rmSync(folder, { recursive: true, force: true }); },
  appendEnv = (file, line) => { appendFileSync(file, line); },
  root = ROOT,
  manifest = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
  env = process.env,
  platform = process.platform,
  waits = DOWNLOAD_WAITS_MS,
  wallMs = DOWNLOAD_WALL_MS,
  log = console.log,
  error = console.error,
} = {}) {
  const say = (line) => { log(`${PREFIX}: ${line}`); };
  const broken = (sentence) => {
    error(`${PREFIX}: ${sentence}`);
    if (env.GITHUB_ACTIONS === 'true') error(`::error title=real-editor setup::${sentence.replaceAll('\n', ' ')}`);
    return 1;
  };

  const args = parseArgs(argv);
  if (args.error !== undefined) {
    error(`${PREFIX}: ${args.error}`);
    return 64;
  }
  if (platform !== 'linux') {
    error(`${PREFIX}: the real-editor job and its scenarios are Linux-only: HOME, XDG and --password-store=basic keep the editor off the real profile and keyring there, and not on ${platform}`);
    return 64;
  }

  // 1. The node dependencies.
  let testElectron;
  try {
    testElectron = await importTestElectron();
  } catch (reason) {
    return broken(`node dependencies are not installed: @vscode/test-electron cannot be loaded (${reasonOf(reason)}); run npm ci in src_vs_code`);
  }
  say('node dependencies: @vscode/test-electron loads');

  // 2. What the build step made.
  for (const [built, script] of [[join(root, 'dist', 'extension.js'), 'npm run bundle'], [join(root, 'out', 'test', 'host', 'scenarios.js'), 'npm run compile']]) {
    if (!exists(built)) return broken(`the extension's compiled output is missing: ${built} does not exist (run ${script})`);
  }
  if (!exists(args.vsix) || !nonEmpty(args.vsix)) {
    return broken(`the extension package is missing: ${args.vsix} does not exist or is empty (vsce package did not make it)`);
  }
  say(`compiled output and package: present (${args.vsix})`);

  // 3. The virtual display. VS Code is a desktop application: without a display it never starts, and says nothing useful about why.
  const noDisplay = await displayProblem({ env, platform, exists, socketAnswers, say });
  if (noDisplay !== undefined) return broken(noDisplay);

  // 4. The download: the only retried thing here.
  const fetched = await download({ testElectron, version: args.vscodeVersion, root, waits, wallMs, sleep, say });
  if (fetched.problem !== undefined) return broken(fetched.problem);
  const { executablePath } = fetched;

  // 5. The editor that came down runs. Every editor command gets an environment without the variables that make it plain Node, and
  // without every VSCODE_* name: VSCODE_IPC_HOOK_CLI from an editor's own terminal would send `--install-extension` to THAT editor.
  const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE' && !key.startsWith('VSCODE_')));
  try {
    executable(executablePath);
  } catch (reason) {
    return broken(`the downloaded VS Code is not valid: ${executablePath} is not an executable file (${reasonOf(reason)})`);
  }
  // `reuseMachineInstall` so the CLI gets no profile folders of test-electron's own: the install below names its own.
  const [cli] = testElectron.resolveCliArgsFromVSCodeExecutablePath(executablePath, { reuseMachineInstall: true });
  const probe = await run(cli, ['--version'], { env: childEnv });
  const [version = '', commit = ''] = probe.stdout.split(/\r?\n/).map((line) => line.trim());
  if (probe.code !== 0 || !/^\d+\.\d+\.\d+/.test(version)) {
    return broken(`the downloaded VS Code is not valid: ${cli} --version exited ${probe.code} and printed "${tail(`${probe.stdout}\n${probe.stderr}`)}"`);
  }
  // A pinned version must be the one that runs: a cache that answered with another release would make a green run about another editor.
  if (args.vscodeVersion !== 'stable' && version !== args.vscodeVersion) {
    return broken(`the downloaded VS Code is not the pinned one: it says ${version}, and ${args.vscodeVersion} was asked for`);
  }
  say(`VS Code ${version} (${commit || 'no commit printed'}) at ${executablePath}`);

  // 6. The package installs into that editor and the editor lists it.
  const { publisher, name, version: packageVersion, main = 'extension.js' } = manifest();
  const installed = { id: `${publisher}.${name}`.toLowerCase(), version: packageVersion, main };
  const notInstalled = await installProblem({ cli, vsix: args.vsix, installed, version, childEnv, run, exists, makeTemp, removeTemp, say });
  if (notInstalled !== undefined) return broken(notInstalled);
  say(`extension: ${installed.id}@${packageVersion} installs into VS Code ${version}, is listed and holds ${main}`);

  if (args.exportEnv !== undefined) {
    try {
      appendEnv(args.exportEnv, `CREDS_HOST_VSCODE=${executablePath}\n`);
    } catch (reason) {
      return broken(`the editor's path could not be handed on: ${args.exportEnv} cannot be written (${reasonOf(reason)})`);
    }
    say(`the scenarios will launch ${executablePath} (CREDS_HOST_VSCODE)`);
  }
  say('the setup is sound');
  return 0;
}

module.exports = { DOWNLOAD_ATTEMPTS, DOWNLOAD_WAITS_MS, DOWNLOAD_WALL_MS, parseArgs, displaySocket, runCommand, connectsTo, preflight };

if (require.main === module) {
  // process.exit, not exitCode: a download that ran out of its wall clock cannot be cancelled, and must not hold the step open.
  preflight({ argv: process.argv.slice(2) }).then((code) => process.exit(code), (reason) => { console.error(reason); process.exit(1); });
}
