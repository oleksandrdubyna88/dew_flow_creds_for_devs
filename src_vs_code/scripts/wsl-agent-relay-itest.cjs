// Integration test: the SSH agent, reached from INSIDE WSL, through the real `creds relay`.
//
//   npm run compile && node scripts/wsl-agent-relay-itest.cjs
//
// What it proves that no unit test can: that a real `ssh-add -l` and a real `ssh-keygen -Y sign`
// running in a Linux kernel reach an agent that lives in a Windows process, and that the
// signature is one `-Y verify` accepts — which is the exact mechanism `git commit -S` uses with
// `gpg.format ssh`. Asserting that the relay forwarded bytes would prove nothing about whether
// the agent answered; that distinction is what made bridge phase 4a a defect rather than a
// feature (see `src/sshProgram.ts`).
//
// And since E5 (PLAN_wsl_bridge_outlives_its_client.md): that the relay's Windows children end with
// their connections (a held connection's `creds.exe relay-pipe` of this run is gone within 5 s of its
// end), and that the manager's `dispose()` — a killed `wsl.exe`, SIGHUP to the relay — takes down a
// relay holding a LIVE connection, its relay-pipe on Windows included.
//
// Every binary it starts is a COPY in this run's own directory (`wslRun.cjs`), and every watch asks by
// executable path under it, on both sides (`wslStrays.cjs`) — so nothing anybody else runs can be
// asserted on or stopped. Nothing is deleted inside the distribution: sockets and scratch files are
// run-unique and left for the next boot.
//
// The private key exists only in this test's own Node process on the Windows side. It is never
// written anywhere, and never crosses into WSL.
//
// Skipped loudly, never silently: no Windows, no WSL, no Windows binary, no .NET SDK or python3
// inside the distribution, or a Linux build that would not build — each prints what fixes it.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const OUT = path.join(__dirname, '..', 'out');
const { pollUntil, runAndSweep, started, watchLinuxPids, watchWindowsPids } = require('./wslStrays.cjs');
const { WSL_EXE, run, stepArgv, wslStep, asLinux, skip, windowsBuild, runDirectories, copyWindowsBinary, linuxBinary, finishRun } = require('./wslRun.cjs');

const HOLD = asLinux(path.join(__dirname, 'wslHoldSocket.py'));
/** Every watch this run started; the sweep at the bottom walks them. */
const watches = [];
/** This run's directories and copies, once made. */
let dirs;
let windowsCli;
let linuxCli;

const PIPE_NAME = `creds-relay-itest-${process.pid}`;
// Not String.raw: a raw template cannot END in a backslash — it escapes the closing backtick and
// swallows the next line, which is a syntax error two lines further down.
const PIPE_ADDRESS = '\\\\.\\pipe\\' + PIPE_NAME;
/** The plan's "polled up to 5 s": how long a child may take to leave once its connection is gone. */
const GONE_WITHIN_MS = 5_000;

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` — ${detail}`}`);
  if (!ok) {
    failures += 1;
  }
}

/** This run's socket for the relay it starts itself, and for the one the manager starts. */
const relaySocket = () => `${dirs.linux}/relay.sock`;
const managedSocket = () => `${dirs.linux}/managed.sock`;
/** A scratch file of this run inside the distribution — never removed, never shared. */
const scratch = (name) => `${dirs.linux}/${name}`;

/**
 * The environment every WSL step needs, as name → value — exported by `wslSteps.sh` after the login profile,
 * never written into a shell line.
 *
 * <p>`WSLENV` is not decoration. Environment variables do NOT cross from WSL into a Windows child
 * — measured 2026-08-26, including from .NET's own `ProcessStartInfo.Environment` — so without
 * naming it here the Windows half would read the real VS Code endpoint directory instead of this
 * test's. `/p` asks WSL to translate the path on the way through. `CREDS_LOG_DIR` crosses the same
 * way, so neither half writes into the person's real log folder.</p>
 */
function wslEnv(endpointDir, socket = relaySocket()) {
  return {
    CREDS_ENDPOINT_DIR: asLinux(endpointDir),
    CREDS_LOG_DIR: asLinux(dirs.logs),
    WSLENV: 'CREDS_ENDPOINT_DIR/p:CREDS_LOG_DIR/p',
    CREDS_WINDOWS_BINARY: asLinux(windowsCli),
    CREDS_RELAY_SOCKET: socket,
    SSH_AUTH_SOCK: socket,
  };
}

/** Everything this harness needs before it may start anything; skips loudly when one is missing. */
async function preconditions() {
  if (process.platform !== 'win32') {
    skip('this bridge only exists on Windows — elsewhere ssh reaches the agent directly');
  }
  if ((await run(WSL_EXE, ['-l', '-q'])).code !== 0) {
    skip('no WSL on this machine');
  }
  if (!fs.existsSync(path.join(windowsBuild('src_cli'), 'creds.exe'))) {
    skip('the Windows CLI is not built', 'run: dotnet build src_cli/src/CredsCli.csproj -m:4');
  }
  const tools = await wslStep({}, 'tools', ['dotnet', 'python3', 'ssh-add', 'ssh-keygen']);
  if (tools.stdout.includes('missing')) {
    skip(`inside WSL: ${tools.stdout.trim()}`, 'install it in the distribution, then re-run');
  }
}

/** This run's copies: the Windows CLI into the Windows run directory, the Linux build into the Linux one. */
async function prepareBinaries() {
  dirs = await runDirectories();
  windowsCli = copyWindowsBinary(dirs, { kind: 'cli', project: 'src_cli', exe: 'creds.exe' });
  linuxCli = await linuxBinary(dirs, {
    kind: 'cli',
    project: 'src_cli',
    projects: ['src_cli', 'src_broker_client', 'src_service_defaults'],
    exe: 'creds',
  });
  if (linuxCli === undefined) {
    skip('the Linux CLI could not be built inside WSL');
  }
  console.log(`      run directories: ${dirs.windows} and ${dirs.linux}`);
}

/** A real agent on a named pipe, serving one key that lives only in this process. */
function startAgent(parsed, socketPath, onAsk) {
  const { SshAgentServer } = require(path.join(OUT, 'sshAgentServer.js'));
  const { signForAgent } = require(path.join(OUT, 'sshAgentSign.js'));
  // Built once: the agent refuses to sign when the key a person confirmed is not the very object `keys()` still answers (#197).
  const keys = [
    {
      entityId: 'e-wsl-itest',
      name: 'wsl relay itest',
      fingerprint: parsed.key.fingerprint,
      identity: { publicBlob: parsed.key.publicBlob, comment: 'wsl relay itest' },
      sign: (data, flags) => signForAgent(parsed.key, data, flags),
    },
  ];
  return new SshAgentServer({
    socketPath,
    keys: () => keys,
    confirm: () => {
      onAsk();
      return Promise.resolve({}); // the gate's yes is an approval object (#270); `true` would be refused
    },
    log: () => undefined,
  });
}

/** The announcement the relay discovers the agent through. */
function announce(endpointDir, agentSocket) {
  fs.writeFileSync(
    path.join(endpointDir, 'window-4242.json'),
    JSON.stringify({ pid: 4242, port: 1, startedAt: new Date().toISOString(), agentSocket }),
  );
}

/**
 * The relay, started as a child of THIS process — no `nohup … &` job, so nothing has to find it by name
 * later: its first stdout line names the socket, its stderr is kept, and it is stopped by its own pid.
 */
function startRelay(env) {
  const child = spawn(WSL_EXE, stepArgv(env, 'exec', [linuxCli, 'relay']), { stdio: ['ignore', 'pipe', 'pipe'] });
  const stderr = [];
  readline.createInterface({ input: child.stderr }).on('line', (line) => stderr.push(line));
  const firstLine = new Promise((resolve) => {
    readline.createInterface({ input: child.stdout }).once('line', resolve);
    child.on('exit', () => resolve(''));
    setTimeout(() => resolve(''), 30_000).unref();
  });
  return { child, stderr, firstLine };
}

/** Poll `read()` until it answers `wanted` or `ms` has passed; answers the last value read. */
const backTo = (read, wanted, ms) => pollUntil(read, (value) => value === wanted, ms);

/**
 * A connection held open on `socket` by `wslHoldSocket.py` inside the distribution — a client that says nothing,
 * for which the relay starts a `relay-pipe` on Windows and keeps it. `held` answers `held` once connected;
 * `release()` closes the holder's stdin, which is how it leaves (nothing signals it).
 */
function holdConnection(socket) {
  // The socket reaches the holder through its environment, exported by wslSteps.sh; the holder accepts only a
  // socket inside a run directory of these harnesses.
  const holder = spawn(WSL_EXE, stepArgv({ CREDS_ITEST_SOCKET: socket }, 'exec', ['python3', HOLD]), { stdio: ['pipe', 'pipe', 'inherit'] });
  const held = new Promise((resolve) => {
    readline.createInterface({ input: holder.stdout }).once('line', resolve);
    holder.on('exit', () => resolve(''));
    setTimeout(() => resolve(''), 10_000).unref();
  });
  return { held, release: () => holder.stdin.end() };
}

/** The Windows watch can see a relay-pipe of THIS run — without this, "0 relay-pipe" would pass with a blind watch. */
async function theWatchSeesARelayPipe(socket, windowsHalves) {
  const holder = holdConnection(socket);
  try {
    await holder.held;
    const serving = await windowsHalves.seenWithin(1, 10_000);
    check('a creds.exe relay-pipe of this run serves it on Windows (the positive control)', serving.length === 1, `saw ${JSON.stringify(serving)}`);
  } finally {
    holder.release();
  }
  const gone = await windowsHalves.goneWithin(GONE_WITHIN_MS);
  check('and it is gone within 5 s of the connection\'s end', gone.length === 0, windowsHalves.describe(gone));
}

/** The relay stopped by its own pid, so that the manager's relay below is the only one of this run. */
async function stopRelay(relayPid, linuxSide) {
  await linuxSide.stop([String(relayPid)]);
  await linuxSide.goneWithin(GONE_WITHIN_MS);
}

/**
 * The extension's half: the manager raises a relay and lowers it — and lowering it takes down a LIVE
 * connection's relay-pipe on Windows, which is the relay's SIGHUP path on the real bridge.
 */
async function theManager(endpointDir, parsed, windowsHalves, linuxSide) {
  const { WslRelayManager, spawnWslRelay } = require(path.join(OUT, 'wslRelayManager.js'));
  // The manager's own `wsl.exe` carries no shell exports; these cross from this process's environment through
  // WSLENV — the socket as a Linux path (no `/p`), the two directories translated on the way in and out again.
  process.env.CREDS_ENDPOINT_DIR = endpointDir;
  process.env.CREDS_LOG_DIR = dirs.logs;
  process.env.CREDS_RELAY_SOCKET = managedSocket();
  process.env.WSLENV = 'CREDS_ENDPOINT_DIR/p:CREDS_LOG_DIR/p:CREDS_RELAY_SOCKET';

  const agent = startAgent(parsed, `${PIPE_ADDRESS}-managed`, () => undefined);
  await agent.listen();
  announce(endpointDir, `${PIPE_ADDRESS}-managed`);

  const DEFAULT_DISTRO = '';
  const managerLog = [];
  const manager = new WslRelayManager(
    (args) => spawnWslRelay(args, (text) => managerLog.push(text)),
    (message) => managerLog.push(message),
  );
  // `['']` is the DEFAULT distribution, not an empty list: `start` takes an array of distribution
  // names and an empty name means "whatever wsl.exe would pick" (the API drift of 2026-09-06 that
  // crashed this harness). The third argument is the Windows
  // half the relay must start — this run's copy, so the Windows watch can see it — per distribution, as that
  // distribution sees it: the extension asks each one's `wslpath` (`windowsBinariesFor`, F5), and a Windows-spelled
  // path starts nothing inside Linux (the first run of this check: a relay with no child, measured).
  manager.start(linuxCli, [''], new Map([['', asLinux(windowsCli)]]));
  // Wait until the manager learned the socket from the relay: the holder below connects to it.
  await backTo(() => Promise.resolve(manager.socketPathFor(DEFAULT_DISTRO)), managedSocket(), 10_000);
  const alive = await linuxSide.seenWithin(1, GONE_WITHIN_MS);
  check('a relay of this run is running in the distribution — exactly one', alive.length === 1, `saw ${JSON.stringify(alive)}`);

  // A connected client that says nothing: the relay starts a relay-pipe on Windows for it and keeps it.
  const holder = holdConnection(managedSocket());
  try {
    await holder.held;
    const serving = await windowsHalves.seenWithin(1, 10_000);
    check('a creds.exe relay-pipe of this run serves it on Windows (the positive control)', serving.length === 1, `saw ${JSON.stringify(serving)}`);

    manager.dispose();
    const since = Date.now();
    const leftWindows = await windowsHalves.goneWithin(GONE_WITHIN_MS);
    check('disposing the manager takes it down — 0 relay-pipe of this run on Windows within 5 s', leftWindows.length === 0, windowsHalves.describe(leftWindows));
    const leftLinux = await linuxSide.goneWithin(GONE_WITHIN_MS);
    check('and 0 relay of this run inside WSL — nothing outlives the window', leftLinux.length === 0, linuxSide.describe(leftLinux));
    console.log(`      dispose: the Windows relay-pipe and the relay were gone ${Date.now() - since} ms after it`);
  } finally {
    holder.release();
    agent.dispose();
  }
}

async function main() {
  await preconditions();
  await prepareBinaries();
  // Linux side first: the sweep walks them in this order, and a relay still alive could start one more Windows child.
  const linuxSide = await started(watchLinuxPids(dirs.linux, 'relay processes inside WSL'));
  const windowsHalves = await started(watchWindowsPids('creds.exe', path.dirname(windowsCli), 'Windows creds.exe relay-pipe'));
  watches.push(linuxSide, windowsHalves);

  // ---- the agent, real, with a key generated here ----------------------------
  const { parseSshPrivateKey } = require(path.join(OUT, 'sshKeyParse.js'));
  const pem = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey.toString();
  const parsed = parseSshPrivateKey(pem, 'wsl relay itest');
  if (!parsed.ok) {
    throw new Error('nothing below can run without a key');
  }
  const server = startAgent(parsed, PIPE_ADDRESS, () => undefined);
  await server.listen();

  // ---- the announcement the relay discovers it through ------------------------
  // Under the run directory, so `finishRun` — which also runs after a failure — is the only removal there is.
  const endpointDir = path.join(dirs.windows, 'announcements', 'endpoints');
  fs.mkdirSync(endpointDir, { recursive: true });
  announce(endpointDir, PIPE_ADDRESS);

  const env = wslEnv(endpointDir);
  const relay = startRelay(env);
  await relay.firstLine;
  const relays = await linuxSide.seenWithin(1, GONE_WITHIN_MS);
  const relayPid = relays[0];
  if (relayPid === undefined) {
    // One loud stop rather than a cascade of checks against a pid that is not there (CodeRabbit on #218);
    // `runAndSweep` still sweeps.
    throw new Error(`no relay of this run is alive inside WSL — nothing below can run; its stderr: ${JSON.stringify(relay.stderr.slice(-5))}`);
  }

  const mode = await wslStep({}, 'exec', ['stat', '-c', '%a', relaySocket()]);
  check('the relay opened a socket only its owner can reach', mode.stdout.trim() === '600', mode.stdout.trim());

  // ---- what the whole thing is for -------------------------------------------
  await theWatchSeesARelayPipe(relaySocket(), windowsHalves);

  const pub = scratch('itest.pub');
  const payload = scratch('itest.txt');
  await wslStep(env, 'sign', [pub, payload]);
  const verified = await wslStep(env, 'verify', [pub, payload, scratch('itest.allowed')]);
  check(
    'ssh-keygen -Y verify accepts it — the mechanism git commit -S uses',
    verified.stdout.includes('Good "file" signature'),
    `${verified.stdout.trim()}${verified.stderr.trim()}`,
  );

  server.dispose();
  await stopRelay(relayPid, linuxSide);

  // ---- the extension's half: it raises and lowers the relay for you ------------
  await theManager(endpointDir, parsed, windowsHalves, linuxSide);
}

// The sweep runs whatever happened — a run that failed partway must not hand its processes to the
// next one — and then the Windows run directory is removed by its exact name.
runAndSweep({
  main,
  strays: () => watches,
  failures: () => failures,
  finish: () => (dirs === undefined ? Promise.resolve() : finishRun(dirs)),
  label: 'WSL relay',
});
