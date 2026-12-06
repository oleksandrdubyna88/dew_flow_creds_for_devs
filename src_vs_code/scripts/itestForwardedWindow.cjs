// Section 13 of `ssh-agent-itest.cjs` (#271), in a file of its own so that script stays under the 800-line limit.
//
// A long login window never covers a login that comes through a forwarded agent — shown with a real `ssh -A`. A unit test
// hands the gate an origin, and the server test feeds it a bind frame; only a real client shows that OpenSSH really sends
// the mark, first, on the connection it opens for a forwarded channel, and that the gate then asks.
//
// One key, one real manager with its vault (the world of section 7, `itestLoginWorld.cjs`), and `sshd -d` runs that serve
// one connection each:
//   logins 1-2 (the control): a local login answered "Allow longer…" and "1 hour", and a second local login that rides
//     the window with no dialog — the window IS open, and covers what it should;
//   the forwarded login: `ssh -A` to sshd A, whose remote command is a second `ssh` to sshd B that can only sign through
//     the forwarded agent. The login to A rides the window (no dialog). The login to B raises ONE dialog, for B's host
//     key, without "Allow longer…", with the forwarded reason and the forwarded line. Answered "Allow for 10 minutes",
//     it reaches B;
//   the same again: inside that 10-minute window the forwarded login reaches B with no dialog — the short window is the
//     person's own answer, and it still covers a forwarded request.
// A and B have DIFFERENT host keys, so the dialog's server line says which login it is for.
//
// What this does not show: a forwarding that carries no mark (an `ssh` older than OpenSSH 8.9, another client, a socket
// passed on by `ssh -R`, a container mount or `socat`) — by design a long window still covers it, and the unit tests
// say so. `ProxyJump` (`ssh -J`) forwards no agent and is not run here.
//
// POSIX only, like sections 5, 7 and 8; with `CI=true` a missing sshd FAILS. Teardown: the client, then each sshd by its
// pid, then the folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SSHD, launch, startSshd, endChild, lastLines } = require('./itestSshd.cjs');
const { dialogCount, lastDialog } = require('./itestLoginWorld.cjs');
const { ownedDir } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');

const destination = `${os.userInfo().username}@127.0.0.1`;

/** One word of a remote command line, quoted for the remote shell. */
const quoted = (word) => `'${String(word).replace(/'/g, String.raw`'\''`)}'`;

/** Whether the section cannot run here: Windows (a skip), or no sshd (a skip locally, a FAIL on the CI runner). */
function skipped(check) {
  if (process.platform === 'win32') {
    console.log('skip  live forwarded login — POSIX only; the hand check on Windows covers the named pipe');
    return true;
  }
  if (fs.existsSync(SSHD)) {
    return false;
  }
  if (process.env.CI === 'true') {
    check('a live forwarded login ran', false, `${SSHD} is missing — a skipped live forwarded login on the runner proves nothing`);
  } else {
    console.log('skip  live forwarded login — sshd not installed');
  }
  return true;
}

/** A host key of its own and its SHA-256 fingerprint, as the dialog's server line prints it. */
async function hostKeyIn(rig, name) {
  const file = path.join(rig.sshdDir, name);
  const generated = await rig.run(rig.sshKeygen, ['-q', '-t', 'ed25519', '-N', '', '-f', file]);
  const listed = await rig.run(rig.sshKeygen, ['-l', '-E', 'sha256', '-f', `${file}.pub`]);
  return { file, fingerprint: /SHA256:\S+/.exec(listed.stdout)?.[0], failure: generated.code === 0 ? undefined : generated.stderr.trim() };
}

/** A throwaway `sshd -d` in a folder of its own (`startSshd` writes its config and known_hosts there). */
function sshdIn(leg, name, hostKey) {
  const dir = path.join(leg.sshdDir, name);
  fs.mkdirSync(dir);
  return startSshd(leg.scope, dir, hostKey, leg.authorizedKeys);
}

/** The options every `ssh` of this section runs with: no config file, no questions, one key, one pinned server. */
const clientOptions = (leg, knownHosts) => [
  '-F', '/dev/null',
  '-o', 'BatchMode=yes',
  '-o', 'IdentitiesOnly=yes',
  '-o', `IdentityFile=${leg.publicPath}`,
  '-o', `UserKnownHostsFile=${knownHosts}`,
  '-o', 'StrictHostKeyChecking=yes',
];

/**
 * One forwarded login: a real `ssh -A` to A through the agent under test, whose remote command is a second `ssh` to B.
 * That second `ssh` runs "on the remote host" and has no agent but the forwarded one (`SSH_AUTH_SOCK` there is sshd's).
 * Each sshd serves one connection, so every call starts its own pair, under `name`.
 */
async function forwardedLogin(leg, name, answers) {
  global.__AGENT_ANSWER__ = [...answers];
  const a = await sshdIn(leg, `${name}-a`, leg.hostA.file);
  const b = await sshdIn(leg, `${name}-b`, leg.hostB.file);
  let client;
  let timer;
  try {
    const failure = a.failure ?? b.failure;
    if (failure !== undefined) {
      return { code: 'no sshd', stdout: '', detail: failure };
    }
    const inner = ['ssh', ...clientOptions(leg, b.knownHosts), '-p', String(b.port), destination, 'echo reached-b'].map(quoted).join(' ');
    // The agent under test is the client's ONLY agent, by its environment: what it signs with and what `-A` forwards.
    const env = { ...process.env, SSH_AUTH_SOCK: leg.socket };
    client = launch(leg.scope, 'ssh', [...clientOptions(leg, a.knownHosts), '-A', '-p', String(a.port), destination, inner], { env });
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 30_000, 'timeout'); });
    const code = await Promise.race([client.done, timeout]);
    const said = `exit ${code}: ${client.stderr.trim()}\n--- sshd A, last 12 lines ---\n${lastLines(a.sshd.stderr, 12)}\n--- sshd B, last 12 lines ---\n${lastLines(b.sshd.stderr, 12)}`;
    return { code, stdout: client.stdout.trim(), detail: said };
  } finally {
    clearTimeout(timer);
    if (client !== undefined) {
      await endChild(client);
    }
    await endChild(a.sshd);
    await endChild(b.sshd);
  }
}

const logged = (pattern) => global.__AGENT_LOG__.some((line) => pattern.test(line));
const logText = () => global.__AGENT_LOG__.join(' | ');

/** The forwarded login while the 1-hour login window is open: the login to A rides it, the login to B asks. */
async function forwardedLoginAsks(leg, words) {
  const { check } = leg;
  const before = global.__AGENT_DIALOGS__.length;
  const first = await forwardedLogin(leg, 'f1', [words.ALLOW_WINDOW]);
  const raised = global.__AGENT_DIALOGS__.length - before;
  const dialog = lastDialog();
  check('forwarded: ssh -A to A, whose command is ssh to B, reaches B (exit 0, "reached-b")', first.code === 0 && first.stdout === 'reached-b', `${JSON.stringify(first.stdout)} ${first.detail}`);
  check('forwarded: the login to A rode the login window and the login to B raised exactly ONE dialog', raised === 1, `${raised} dialogs\n${first.detail}`);
  check(
    "forwarded: the dialog is the login to B — its server line names B's host key, not A's",
    dialog.message.split('\n').includes(`This login is for the server whose host key is ED25519 ${leg.hostB.fingerprint}`),
    JSON.stringify(dialog.message),
  );
  check(`forwarded: the dialog has no "${words.ALLOW_LONGER}"`, raised === 1 && !dialog.buttons.includes(words.ALLOW_LONGER), JSON.stringify(dialog.buttons));
  check('forwarded: and says why: longer windows never cover a request that ssh marked as forwarded', dialog.message.includes('Longer windows never cover a request that ssh marked as forwarded.'), JSON.stringify(dialog.message));
  check('forwarded: and says, on a line of its own, that the request was forwarded', dialog.message.split('\n').includes(words.FORWARDED_REQUEST_LINE), JSON.stringify(dialog.message));
  check('forwarded: the agent log says a connection was marked as forwarded by its ssh client', logged(/a connection was marked as forwarded by its ssh client/), logText());
  check('forwarded: and names the forwarded request with its key', logged(/"itest forwarded key": a request marked as forwarded \(agent forwarding\) — an SSH login as /), logText());
  check('forwarded: the login to A is in the log as covered by the login window', logged(/allowed without asking: login window of "itest forwarded key"/), logText());
}

/** The same login again: the 10-minute window the person just opened covers it, with no dialog. */
async function tenMinuteWindowCoversIt(leg) {
  const { check } = leg;
  const before = global.__AGENT_DIALOGS__.length;
  const second = await forwardedLogin(leg, 'f2', []); // no answers on offer: a dialog would be refused, and the login to B would fail
  check('forwarded: inside the 10-minute window the next forwarded login reaches B', second.code === 0 && second.stdout === 'reached-b', `${JSON.stringify(second.stdout)} ${second.detail}`);
  check('forwarded: and raises no dialog', global.__AGENT_DIALOGS__.length === before, dialogCount());
  check('forwarded: the agent log names the 10-minute window that covered it', logged(/allowed without asking: 10-minute window of "itest forwarded key"/), logText());
}

/**
 * @param {object} rig `check`, `run`, `sshKeygen`, `OUT` and `dir` of the main script, the key's `pem`, and `loginWindows`
 *   (the main script's `loginWorld(...)`: one leg's world and its first two logins).
 */
async function liveForwardedWindow(rig) {
  if (skipped(rig.check)) {
    return;
  }
  const { ALLOW_WINDOW, ALLOW_LONGER } = require(path.join(rig.OUT, 'agentConsent.js'));
  const { FORWARDED_REQUEST_LINE } = require(path.join(rig.OUT, 'sshAgentTexts.js'));
  const section = harnessScope.sectionScope();
  const sshdDir = ownedDir(section, 'sshd');
  const began = Date.now();
  try {
    const base = { ...rig, sshdDir, scope: section };
    const hostA = await hostKeyIn(base, 'host_a');
    const hostB = await hostKeyIn(base, 'host_b');
    const failure = hostA.failure ?? hostB.failure ?? (hostB.fingerprint === undefined ? 'ssh-keygen -l printed no fingerprint for B' : undefined);
    rig.check('two throwaway sshd host keys were generated for the forwarded login, A and B', failure === undefined, failure);
    if (failure !== undefined) {
      return;
    }
    const given = { ...base, hostA, hostB, hostKey: hostA.file, label: 'forwarded', folder: 'w5', extraConfig: [] };
    // `leg` is what `windowLeg` hands back: `given` with the key files and the agent's socket. `given` itself is not written.
    await rig.loginWindows.windowLeg(given, async (leg) => {
      await rig.loginWindows.firstLoginPicksOneHour(leg);
      await rig.loginWindows.secondLoginRidesTheWindow(leg);
      await forwardedLoginAsks(leg, { ALLOW_WINDOW, ALLOW_LONGER, FORWARDED_REQUEST_LINE });
      await tenMinuteWindowCoversIt(leg);
    });
    console.log(`info  live forwarded login: six sshd runs, ${Date.now() - began} ms`);
  } finally {
    await section.close();
  }
}

module.exports = { liveForwardedWindow };
