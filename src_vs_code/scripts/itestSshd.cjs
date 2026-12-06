// The live-sshd helpers of `ssh-agent-itest.cjs` (sections 5 and 7), moved out of it so that script stays under the
// 800-line limit (#197 E3.4). `sshd -d` serves exactly ONE connection, so every login needs its own run: `startSshd`
// starts one on a fresh loopback port, `endChild` ends a child by its pid, and `launch` is the spawn both use. `login`
// (section 7's, added with E3.4) is one real `ssh` against its own run, answered from the stub's globals. POSIX only —
// the callers skip on Windows.
//
// The `sshd` of every start here is the run's (G1, E3.S2): `RUN`, read ONCE when this module loads, from the two parameters of
// `lib/sshdRun.cjs` (`CREDS_ITEST_SSHD`, `CREDS_ITEST_SSHD_CONFIG`); with neither it is the system's sshd and no line is added. Both
// starters of the real runs write their config with that module: `startSshd` here (`sshd -d`), and the serving launcher of
// `itestServing.cjs` (`sshd -D -e`), which imports `RUN` from here. `test/itestInstrument.test.ts` (test 33) holds it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const harnessScope = require('./lib/harnessScope.cjs');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { sshdRunOf, oneConnectionConfig } = require('./lib/sshdRun.cjs');

/** The run's sshd and the lines it adds to every config (`lib/sshdRun.cjs`). A parameter that cannot be used throws here, naming it. */
const RUN = sshdRunOf(process.env);
const SSHD = RUN.executable;

/** The owned folder every child started here gets as its `TMPDIR`, `TEMP` and `TMP`; the harness sets it once, in `main`. */
let childTemp;
function setChildTemp(dir) {
  childTemp = dir;
}

/**
 * Spawns a child and collects its output — unlike `run`, the caller holds the pid and can end it. The child belongs to `scope`: its end is
 * registered there at once, AFTER whatever the scope registered before (the folder the child holds files in), so a close ends the child,
 * and waits for it, before that folder is removed. A later child is ended before an earlier one (the client before `sshd`).
 */
function launch(scope, exe, args, options = {}) {
  const child = spawn(exe, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
    ...(childTemp === undefined ? {} : { env: harnessScope.tempEnv(childTemp, options.env) }),
  });
  const result = { child, stdout: '', stderr: '', exited: false };
  scope.after(() => endChild(result)); // right after the spawn, so nothing can start between the child and its end
  child.stdout.on('data', (chunk) => {
    result.stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    result.stderr += chunk;
  });
  // `exit` can come before the last chunk of output: `closed` is the child's `close`, after every stream has ended (D.9).
  result.closed = new Promise((resolve) => {
    child.once('close', () => resolve());
    child.once('error', () => resolve());
  });
  result.done = new Promise((resolve) => {
    child.once('exit', (code) => {
      result.exited = true;
      resolve(code);
    });
    child.once('error', (error) => {
      result.stderr += String(error);
      result.exited = true;
      resolve(-1);
    });
  });
  return result;
}

/** Resolves when the child has exited or `ms` have passed — whichever is first. The timer is cleared when the
 * race settles, so a child that exited at once leaves nothing referenced to keep this process alive. */
function settledWithin(result, ms) {
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, undefined);
  });
  return Promise.race([result.done, timedOut]).finally(() => clearTimeout(timer));
}

/** A free loopback port: bind 0, read it, let go. Racy by nature — the caller retries once. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Starts `sshd -d` on a fresh port and waits for its "Server listening" line.
 *
 * <p>Not a TCP probe: under `-d` a probe would spend the ONE connection sshd serves. Returns
 * `{ sshd, port, knownHosts }`, or `{ sshd, failure }` naming what sshd said — never a skip,
 * because a masked failure here is exactly how a live section turns into a green that proves
 * nothing. `extraConfig` is more `sshd_config` lines — section 7's RSA leg adds `PubkeyAcceptedAlgorithms +ssh-rsa`.</p>
 *
 * <p>`options` (E1.6): `address` (default `127.0.0.1`; the bridged rig puts its destination on `127.0.0.2`, so two legs of one call have two hosts),
 * `port` (a fixed one, for a leg that starts a SECOND sshd on the address of the first), and `first`: config lines that go BEFORE the defaults,
 * because `sshd` keeps the first value of a keyword, so a rig that offers passwords says `PasswordAuthentication yes` there. The lines of the
 * run (`RUN.lines`, E3.S2) come after the defaults, and `extraConfig` after them, as it always did. The known-hosts line names the address.</p>
 */
async function startSshd(scope, sshdDir, hostKeyPath, authorizedKeys, extraConfig = [], options = {}) {
  const address = options.address ?? '127.0.0.1';
  const port = options.port ?? (await freePort());
  const knownHosts = path.join(sshdDir, 'known_hosts');
  const hostPublic = fs.readFileSync(`${hostKeyPath}.pub`, 'utf8').trim().split(/\s+/).slice(0, 2).join(' ');
  fs.writeFileSync(knownHosts, `[${address}]:${port} ${hostPublic}\n`);
  const config = path.join(sshdDir, 'sshd_config');
  // Absolute paths only: sshd refuses to start from a relative one. The text is `lib/sshdRun.cjs`'s, with the run's lines.
  const given = { address, port, first: options.first ?? [], hostKeyPath, authorizedKeys, pidFile: path.join(sshdDir, 'sshd.pid'), extra: extraConfig };
  fs.writeFileSync(config, oneConnectionConfig(RUN, given));
  const sshd = launch(scope, SSHD, ['-d', '-e', '-f', config]);
  const listening = new RegExp(`Server listening on ${regexpLiteral(address)} port ${port}`);
  const failure = await listeningFailure(sshd, listening, Date.now() + 10_000);
  return failure === undefined ? { sshd, port, knownHosts } : { sshd, failure };
}

/** `text` as a regular expression that matches it literally: every metacharacter, the backslash included, is escaped. */
function regexpLiteral(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/**
 * Polls sshd's stderr every 50 ms until it says it is listening. Resolves `undefined` on success, else
 * the sentence naming what went wrong. One poll after another is the point — each looks at what the
 * previous one left — so it recurses rather than looping over `await`.
 */
async function listeningFailure(sshd, listening, deadline) {
  if (listening.test(sshd.stderr)) {
    return undefined;
  }
  if (sshd.exited) {
    return `sshd exited before it listened: ${sshd.stderr.trim()}`;
  }
  if (Date.now() >= deadline) {
    return `no "Server listening" line within 10 s: ${sshd.stderr.trim()}`;
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  return listeningFailure(sshd, listening, deadline);
}

/**
 * Ends a child by ITS pid if it is still running, and waits (bounded) for its exit. A child that
 * ignores the polite signal is killed outright and waited for once more — the folder it holds
 * files in cannot be removed while it lives.
 */
async function endChild(result) {
  if (!result.exited) {
    result.child.kill();
  }
  await settledWithin(result, 5_000);
  if (!result.exited) {
    result.child.kill('SIGKILL');
    await settledWithin(result, 5_000);
  }
}

/** The last `count` lines of a child's output — what it said just before the failure. */
function lastLines(text, count) {
  return text.trim().split(/\r?\n/).slice(-count).join('\n');
}

/** Starts this leg's sshd; once more on a fresh port when someone took the probed one (section 5's retry). */
async function startOneSshd(rig) {
  let started = await startSshd(rig.scope, rig.sshdDir, rig.hostKey, rig.authorizedKeys, rig.extraConfig);
  if (started.failure !== undefined && /Address already in use/i.test(started.sshd.stderr)) {
    await endChild(started.sshd);
    started = await startSshd(rig.scope, rig.sshdDir, rig.hostKey, rig.authorizedKeys, rig.extraConfig);
  }
  return started;
}

/**
 * One real `ssh` login against its own `sshd -d`, answered from `answers` (the clicks, in order) and `picks` (the list's
 * labels). Ends the client, then sshd by its pid, and says what happened in `detail` — including sshd's last lines.
 * `rig.loginOptions` (#279) are more `ssh` arguments for every login of the leg (the certificate leg's `CertificateFile`),
 * before the call's own `options`; when `rig.sshdLogs` is an array, the whole `sshd -d` output of each login is pushed to it.
 */
async function login(rig, given) {
  const { answers, picks, options } = { answers: [], picks: [], options: [], ...given };
  global.__AGENT_ANSWER__ = [...answers];
  global.__AGENT_PICK__ = [...picks];
  const started = await startOneSshd(rig);
  if (started.failure !== undefined) {
    await endChild(started.sshd);
    return { code: 'no sshd', detail: started.failure };
  }
  const client = launch(rig.scope, 'ssh', [
    '-F', '/dev/null',
    '-o', `IdentityAgent=${rig.socket}`,
    '-o', 'IdentitiesOnly=yes',
    '-o', `IdentityFile=${rig.publicPath}`,
    '-o', 'BatchMode=yes',
    '-o', `UserKnownHostsFile=${started.knownHosts}`,
    '-o', 'StrictHostKeyChecking=yes',
    ...(rig.loginOptions ?? []),
    ...options,
    '-p', String(started.port),
    `${os.userInfo().username}@127.0.0.1`,
    'true',
  ]);
  let timer;
  try {
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 20_000, 'timeout'); });
    const code = await Promise.race([client.done, timeout]);
    return { code, detail: `exit ${code}: ${client.stderr.trim()}\n--- sshd -d, last 20 lines ---\n${lastLines(started.sshd.stderr, 20)}` };
  } finally {
    clearTimeout(timer);
    await endChild(client);
    await endChild(started.sshd);
    rig.sshdLogs?.push(started.sshd.stderr);
  }
}

/**
 * The pin file of a rig's sshd as the argv builders take it: a CHECKED pin, made as the product makes one. The real client says what it is
 * through the product's own asker (`pinClientAsker` of `out/pinClient.js`: `ssh -V` under `runBounded`, a time limit, SIGTERM then SIGKILL — no
 * second launcher of the rig's own), and `checkedPin` of `out/hostKeyPin.js` applies the rule of the path. A client that cannot be read, or a path
 * that the rule refuses, throws: a rig must not build words that the product would not. A plain string is no pin, and the builders refuse it
 * (`CheckedPin`); `itestCallers.test.ts` scans every script that calls them. Async: the question is a child, awaited.
 */
async function checkedPinOf(out, file, program = 'ssh') {
  const { pinClientAsker } = require(path.join(out, 'pinClient.js'));
  const { checkedPin } = require(path.join(out, 'hostKeyPin.js'));
  const client = await pinClientAsker()({ program, env: process.env });
  if (client.kind === 'unreadable') {
    throw new Error(`the rig could not read the version of ssh (exit code ${client.exitCode})`);
  }
  const checked = checkedPin(file, client);
  if (!checked.ok) {
    throw new Error(`the rule of the path refuses the pin file of the rig: ${checked.kind}`);
  }
  return checked.pin;
}

module.exports = { SSHD, RUN, setChildTemp, launch, startSshd, endChild, lastLines, login, freePort, listeningFailure, checkedPinOf };
