// Integration test: *Set Up in WSL* and *Remove from WSL* against a real `wsl.exe` and a throwaway distribution (#466).
//
//   npm run itest:wsl-setup            (on Windows)
//
// It runs the product's own steps (`wslCliSteps.ts`) with the runner the extension gives them, in a distribution made for
// this run: the published Linux `creds` is installed, the pointer written, the login shell probed, a window answers
// through `creds`, and Remove takes everything out again. `wslCliSteps.test.ts` covers the same steps with a fake `wsl.exe`.
//
// NOT covered: the `vscode` half (`wslCliSetup.ts`) — the pick, the progress and the messages.
//
// This runs on a developer's own computer, so:
//   - it unregisters ONE distribution: the one with this run's name whose disk lies in this run's own directory. The name comes
//     from no argument, no variable and no listing;
//   - the run directory holds that disk, so it is removed only when WSL's registrations were READ and no longer have the name;
//   - `creds` may meet only this run's window. The product strips `WSLENV` from its steps, but a Windows program started inside
//     WSL inherits the environment of the `wsl.exe` it came from, so `CREDS_ENDPOINT_DIR` set here reaches `creds.exe`. That is
//     checked with a harmless program BEFORE the first `creds` starts;
//   - it never starts, stops or reads another distribution.
//
// Skipped loudly, never silently: no Windows, no WSL 2, no Windows `creds.exe`, or no way to download the image.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const OUT = path.join(__dirname, '..', 'out');
const { writeStub } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { runAndSweep } = require('./wslStrays.cjs');
const { RUN_ID, WINDOWS_PREFIX, WSL_EXE, run, skip, windowsBuild, windowsRoot, copyWindowsBinary } = require('./wslRun.cjs');

harnessScope.handleSignals();

const DISTRO = `${WINDOWS_PREFIX}${RUN_ID}`;
const USER = 'creds';
const ENTRY_NAME = 'orders-db';
const OTHER_BINARY = '/mnt/c/another/installation/creds.exe';
const STEP_MS = 15_000;
/** Where WSL keeps its registrations: unlike the text of `wsl -l`, names and disks with no translation and no columns. Read only. */
const REGISTRATIONS = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Lxss`;

/** The smallest Ubuntu with bash and glibc. A newer point release means both lines change together. */
const IMAGE = {
  url: 'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-amd64.tar.gz',
  sha256: 'e77b6f10c2590cef872b33ee9f635a0e3fd1f57fb074c0e52b5c7f56147a0c86',
};

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` — ${detail}`}`);
  if (!ok) {
    failures += 1;
  }
}

/** Set by the cleanup: nothing new starts in a distribution that is being removed. */
let stopping = false;
/** The import, once started, and the window's start. The cleanup waits for both: what appears after it looked would stay for ever. */
let importing;
let opening;
/** The registration was seen after the import, so its absence later means that it is gone, not that it cannot be read. */
let seen = false;
let server;
let before;
const runDirectory = () => path.join(windowsRoot(), DISTRO);

const say = (text) => console.log(`      ${text}`);

/** Called before anything new starts, and after every wait: the cleanup may have begun meanwhile. */
function goOn() {
  if (stopping) {
    throw new Error('the run is being stopped');
  }
}

// ---------- wsl.exe ----------

/** `wsl.exe` itself writes UTF-16; its NULs dropped, an ASCII name reads the same in every listing. */
async function wsl(args, options) {
  const answer = await run(WSL_EXE, args, options);
  return { code: answer.code, said: `${answer.stdout}${answer.stderr}`.replaceAll('\0', '').trim() };
}

/** Every registered distribution — its name, its disk's directory, whether it is the default; undefined when that cannot be read. */
async function registrations() {
  const reg = path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'reg.exe');
  const answer = await run(reg, ['query', REGISTRATIONS, '/s'], { timeout: 20_000 });
  if (answer.code !== 0) {
    return undefined;
  }
  const value = (block, name) => new RegExp(`^\\s+${name}\\s+REG_\\w+\\s+(.*?)\\s*$`, 'm').exec(block)?.[1];
  const blocks = answer.stdout.split(/^HKEY_/m);
  const byDefault = blocks.map((block) => value(block, 'DefaultDistribution')).find(Boolean);
  return blocks.flatMap((block) => {
    const name = value(block, 'DistributionName');
    return name === undefined ? [] : [{ name, disk: value(block, 'BasePath') ?? '', isDefault: byDefault !== undefined && block.includes(byDefault) }];
  });
}

/** WSL reads names without regard to case, so this does too. */
const named = (list) => list.find((each) => each.name.toLowerCase() === DISTRO);
/** The end of the path only: `reg.exe` answers in the console's code page, which can lose a letter of the person's name. */
const isMine = (each) => each.disk.toLowerCase().endsWith(`\\${DISTRO}\\distro`);

/** One step the way the extension runs it: bounded, and without `WSLENV`. */
function step(argv, ms, input) {
  goOn();
  const { runWslStep } = require(path.join(OUT, 'wslProcess.js'));
  return runWslStep(argv, ms, { input, withoutWslenv: true });
}

const inside = (...command) => step(['-d', DISTRO, '-e', ...command], STEP_MS);
const exists = async (file) => (await inside('test', '-e', file)).code === 0;

// ---------- before the run ----------

async function preconditions() {
  if (process.platform !== 'win32') {
    skip('Set Up in WSL only exists on Windows');
  }
  before = await registrations();
  if (before === undefined) {
    skip('WSL is not set up on this computer', 'run: wsl --install');
  }
  if (named(before) !== undefined) {
    throw new Error(`${DISTRO} already exists`);
  }
  for (const { name } of before.filter((each) => each.name.startsWith(WINDOWS_PREFIX))) {
    say(`${name} is another run's, or was left by a killed one. If no run is active: wsl --unregister ${name}`);
  }
}

/** The Windows `creds.exe` of this checkout, or the one a computer without the .NET SDK names — copied, never used in place. */
function windowsCreds() {
  const given = process.env.CREDS_ITEST_WINDOWS_CREDS;
  if (given !== undefined && given !== '') {
    const copy = path.join(runDirectory(), 'cli', 'creds.exe');
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(given, copy);
    return copy;
  }
  if (!fs.existsSync(path.join(windowsBuild('src_cli'), 'creds.exe'))) {
    skip('the Windows creds is not built', 'run: dotnet build src_cli/src/CredsCli.csproj -m:4, or name one in CREDS_ITEST_WINDOWS_CREDS');
  }
  return copyWindowsBinary({ windows: runDirectory() }, { kind: 'cli', project: 'src_cli', exe: 'creds.exe' });
}

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** The image, from the cache or downloaded; bytes with another hash are neither kept nor imported. */
async function image() {
  const cached = path.join(windowsRoot(), 'images', path.basename(IMAGE.url));
  if (fs.existsSync(cached) && sha256(fs.readFileSync(cached)) === IMAGE.sha256) {
    return cached;
  }
  say('downloading the Ubuntu base image (30 MB, once)…');
  const bytes = await download().catch((error) => skip(`the image could not be downloaded: ${error.message}`, `fetch ${IMAGE.url}`));
  if (sha256(bytes) !== IMAGE.sha256) {
    throw new Error(`${IMAGE.url} is not the pinned image: its SHA-256 is ${sha256(bytes)}`);
  }
  fs.mkdirSync(path.dirname(cached), { recursive: true });
  const partial = `${cached}.${RUN_ID}`;
  fs.writeFileSync(partial, bytes);
  fs.renameSync(partial, cached);
  return cached;
}

async function download() {
  const response = await fetch(IMAGE.url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * The distribution, with what the product's install command needs and an ordinary default user: Ubuntu's `~/.profile` puts
 * `~/.local/bin` on PATH, root's does not.
 */
async function makeDistribution(tarball) {
  goOn();
  say(`importing it as ${DISTRO}…`);
  importing = wsl(['--import', DISTRO, path.join(runDirectory(), 'distro'), tarball, '--version', '2'], { timeout: 120_000 });
  const imported = await importing;
  if (/HYPERV_NOT_INSTALLED|VIRTUAL_MACHINE_PLATFORM|VM_FEATURE/i.test(imported.said)) {
    skip(`this computer cannot run WSL 2: ${imported.said}`);
  }
  if (imported.code !== 0) {
    throw new Error(`the import failed: ${imported.said}`);
  }
  const mine = named((await registrations()) ?? []);
  seen = mine !== undefined && isMine(mine);
  if (!seen) {
    throw new Error(`the imported distribution is not among WSL's registrations: ${JSON.stringify(mine)}`);
  }
  say('installing curl in it and making an ordinary user…');
  const prepare = [
    'set -e',
    'export DEBIAN_FRONTEND=noninteractive',
    'apt-get -qq update && apt-get -qq install -y --no-install-recommends ca-certificates curl',
    `useradd -m -s /bin/bash ${USER}`,
    `printf '[user]\\ndefault=${USER}\\n' > /etc/wsl.conf`,
  ].join('\n');
  const prepared = await step(['-d', DISTRO, '-u', 'root', '-e', 'bash', '-c', prepare], 240_000);
  if (prepared.code !== 0) {
    throw new Error(`the distribution could not be prepared: ${JSON.stringify(prepared).slice(-1500)}`);
  }
  await wsl(['--terminate', DISTRO], { timeout: 30_000 }); // `/etc/wsl.conf` is read when the distribution starts
  const who = await inside('id', '-un');
  if (who.code !== 0 || who.stdout.trim() !== USER) {
    throw new Error(`the distribution must start as ${USER}, so nothing is installed in it: ${JSON.stringify(who)}`);
  }
  check('the distribution starts as an ordinary user', true);
}

// ---------- the window ----------

/** The real broker, sharing one entry. `vscode` is a stub: messages, the output channel, configuration and file URIs. */
async function startWindow() {
  const stub = writeStub(
    harnessScope.scope,
    'wsl-setup-vscode',
    `module.exports = {
       window: {
         showWarningMessage: () => Promise.resolve(undefined),
         showInformationMessage: () => Promise.resolve(undefined),
         showErrorMessage: () => Promise.resolve(undefined),
         createOutputChannel: () => ({ appendLine(){}, dispose(){} }),
       },
       workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
       Uri: { file: (p) => ({ fsPath: p }) },
     };`,
  );
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    return request === 'vscode' ? stub : resolve.call(this, request, ...rest);
  };
  const { CredsAgentServer } = require(path.join(OUT, 'credsAgentServer.js'));
  const { UseActionRegistry } = require(path.join(OUT, 'useActions.js'));
  const storageDir = path.join(runDirectory(), 'window');
  fs.mkdirSync(storageDir, { recursive: true });
  server = new CredsAgentServer(new UseActionRegistry(), () => {}, {
    storageDir,
    listAliases: () => [{ name: ENTRY_NAME, kind: 'db' }],
  });
  await server.share('a-1', 'e-1', ENTRY_NAME, 'db');
  const endpoints = path.join(storageDir, 'endpoints');
  check('the window announced itself', fs.existsSync(endpoints) && fs.readdirSync(endpoints).length > 0);
}

/** Before any `creds` starts: a Windows program started inside the distribution must see this run's folder, or nothing goes on. */
async function onlyThisWindowIsReachable() {
  process.env.CREDS_ENDPOINT_DIR = path.join(runDirectory(), 'window', 'endpoints');
  process.env.CREDS_LOG_DIR = path.join(runDirectory(), 'logs');
  const seen = await inside('/mnt/c/Windows/System32/cmd.exe', '/d', '/c', 'set', 'CREDS_ENDPOINT_DIR');
  if (seen.stdout?.trim() !== `CREDS_ENDPOINT_DIR=${process.env.CREDS_ENDPOINT_DIR}`) {
    throw new Error(`creds.exe would look for the person's own windows, so it is not started: ${JSON.stringify(seen)}`);
  }
}

// ---------- the product's steps ----------

async function setUp(windowsBinary) {
  const { setUpCliInDistro } = require(path.join(OUT, 'wslCliSteps.js'));
  const { cliSetupNotice, pointerText } = require(path.join(OUT, 'wslCliInstall.js'));
  const { rows, record } = await setUpCliInDistro(step, DISTRO, windowsBinary);
  for (const row of rows.filter((each) => each.reportOnly !== true)) {
    check(row.label, row.ok, row.fix);
  }
  check('the extension would say that it works', cliSetupNotice(DISTRO, rows, record).level === 'info');
  if (record === undefined) {
    throw new Error('Set Up in WSL recorded nothing, so there is nothing to remove');
  }
  const translated = (await inside('wslpath', '-a', windowsBinary)).stdout.trim();
  for (const pointer of record.pointers) {
    check(`${pointer} names the Windows creds`, (await inside('cat', pointer)).stdout === pointerText(translated));
    const beside = (await inside('ls', '-A', path.posix.dirname(pointer))).stdout.trim();
    check('and no temporary file stays beside it', beside === path.posix.basename(pointer), beside);
  }
  return record;
}

/** The green round trip was this window's: its entry is listed, and nobody answers once it is closed. */
async function theWindowAnswered() {
  const { EXIT } = require(path.join(OUT, 'agentCliOutcome.js'));
  const listed = await inside('bash', '-lc', 'creds ls');
  check("creds ls lists this window's entry", listed.stdout?.includes(ENTRY_NAME) === true, JSON.stringify(listed));
  server.dispose();
  const closed = await inside('bash', '-lc', 'creds ls');
  check('with the window closed nobody answers', closed.code === EXIT.brokerUnreachable, JSON.stringify(closed));
}

async function remove(record) {
  const { removeFromDistro } = require(path.join(OUT, 'wslCliSteps.js'));
  const { pointerText } = require(path.join(OUT, 'wslCliInstall.js'));
  const files = [record.linuxBinary, ...record.pointers];
  const present = async () => (await Promise.all(files.map(exists))).filter(Boolean).length;
  const point = (binary) => step(['-d', DISTRO, '-e', 'tee', record.pointers[0]], STEP_MS, pointerText(binary));

  await point(OTHER_BINARY);
  const kept = await removeFromDistro(step, DISTRO, record);
  check("Remove keeps another installation's files", kept.kind === 'kept' && (await present()) === files.length, JSON.stringify(kept));

  await point(record.windowsBinary);
  const removed = await removeFromDistro(step, DISTRO, record);
  check('Remove takes out the Linux creds and every pointer', removed.kind === 'removed' && (await present()) === 0, JSON.stringify(removed));
}

// ---------- the end ----------

/** On every way out. The run directory goes last, and only when WSL no longer knows the distribution whose disk it holds. */
async function cleanUp() {
  stopping = true;
  await opening?.catch(() => {}); // its failure is `main`'s to report
  server?.dispose();
  if (importing !== undefined && !(await unregistered())) {
    check(`${DISTRO} is unregistered`, false, `its disk stays in ${runDirectory()}. Look at \`wsl -l -v\`, then run: wsl --unregister ${DISTRO}`);
    return;
  }
  try {
    fs.rmSync(runDirectory(), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    check(`${runDirectory()} is removed`, false, error.message); // the scope swallows a throw, so it is said here
  }
}

/** This run's distribution taken out, and the others untouched. False whenever it is not certain that WSL let go of the disk. */
async function unregistered() {
  say('removing the distribution…');
  const imported = await importing;
  const mine = named((await registrations()) ?? []);
  if (mine !== undefined && isMine(mine)) {
    say((await wsl(['--unregister', DISTRO], { timeout: 60_000 })).said);
  }
  const after = await registrations();
  if (after === undefined || named(after) !== undefined || (imported.code === 0 && !seen && mine === undefined)) {
    return false;
  }
  const others = (list) => JSON.stringify(list.filter((each) => !each.name.startsWith(WINDOWS_PREFIX)));
  check("the computer's own distributions are as before", others(after) === others(before), `${others(before)} became ${others(after)}`);
  return true;
}

async function main() {
  await preconditions();
  harnessScope.scope.after(cleanUp);
  const windowsBinary = windowsCreds();
  await makeDistribution(await image());
  goOn();
  opening = startWindow();
  await opening;
  await onlyThisWindowIsReachable();
  const record = await setUp(windowsBinary);
  await theWindowAnswered();
  await remove(record);
}

runAndSweep({ main, strays: () => [], failures: () => failures, finish: harnessScope.closeOnce, label: 'WSL setup' });
