// Integration test: drives the REAL OpenSSH tools against the compiled SSH agent.
//
//   npm run compile && node scripts/ssh-agent-itest.cjs
//
// No VS Code and no network. On Windows it uses the BUILT-IN OpenSSH deliberately: the MSYS
// ssh-add that ships with Git for Windows cannot connect to a named pipe (measured
// 2026-08-25: "Bad file descriptor"), which is the reason the extension says so in its
// signing config.
//
// Section 5 (POSIX only) goes one step further: a real `ssh` LOGS IN to a real `sshd` through
// the real manager, and the dialog must name the login with the server's host key — the
// host-bound request a current OpenSSH sends, which the classifier once called "unrecognised"
// (#197, E1.1). Under `-d` sshd neither daemonises nor forks per connection, but its privilege
// separation and the session still fork children, and those exit when the connection closes —
// which is why the section ends the ssh client first, and only then sshd.
//
// Section 8 (POSIX only, `itestForwardAgent.cjs`) is the measurement behind `BRIDGED_SSH_OPTIONS` on a bridged call: a real
// `ssh` with `Host * / ForwardAgent yes` in its config and a live agent reaches a real `sshd -d`, and the remote has an
// SSH_AUTH_SOCK without the options and none with them.
//
// Section 9 (POSIX only, `itestNoSharing.cjs`) is the measurement behind `NO_CONNECTION_SHARING` (G2): under a config that shares
// connections, the tunnel of a Remote Bridge makes a connection of its own, and a stopped bridge serves nothing.
//
// Section 10 (Linux only, `itestPinnedRoads.cjs`) is G1's row M6 on real input (`itestRowM6.cjs` over `itestRowRig.cjs`): every call of the
// extension's roads owns its files, calls do not disturb each other, nothing is left.
//
// Section 12 (every platform, no sshd, `itestOpenSshKeys.cjs`) is #440: keys as `ssh-keygen` writes them (the OpenSSH format) are served and sign.
// Section 13 (POSIX only, `itestForwardedWindow.cjs`) is #271 with a real `ssh -A`: with a 1-hour login window open, a login that comes
// through the forwarded agent asks — its dialog has no *Allow longer…* — while the login to the first server rides the window.
// The world of a login-window leg is `itestLoginWorld.cjs`.
// The section numbers are the ones the CI log and the plans name; the sections removed with the test triage keep their numbers free.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('node:child_process');
const { SSHD, setChildTemp, startSshd, launch, endChild, lastLines } = require('./itestSshd.cjs');
const { liveNoAgentForward } = require('./itestForwardAgent.cjs');
const { liveNoSharing } = require('./itestNoSharing.cjs');
const { livePinnedRoads } = require('./itestPinnedRoads.cjs');
const { liveForwardedWindow } = require('./itestForwardedWindow.cjs');
const { loginWorld } = require('./itestLoginWorld.cjs');
const { openSshKeysServed } = require('./itestOpenSshKeys.cjs');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');

const OUT = path.join(__dirname, '..', 'out');
const { parseSshPrivateKey } = require(path.join(OUT, 'sshKeyParse.js'));
const { ALLOW_ONCE } = require(path.join(OUT, 'agentConsent.js'));

const isWindows = process.platform === 'win32';
// The stub (written once, below) reads its answer from a global at CALL time, so one module serves every section that
// needs a `vscode`: a click on "Allow once" (section 5) or, as an ARRAY, a sequence of clicks answered in order.
const OPENSSH_DIR = 'C:/Windows/System32/OpenSSH';
const tools = {
  sshKeygen: isWindows ? path.join(OPENSSH_DIR, 'ssh-keygen.exe') : 'ssh-keygen',
};

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` — ${detail}`}`);
  if (!ok) {
    failures += 1;
  }
}

/** The owned folder every child gets as its `TMPDIR`, `TEMP` and `TMP`; set in `main`. */
let childTemp;

function run(exe, args, { input, ...options } = {}) {
  return new Promise((resolve) => {
    const child = execFile(exe, args, { timeout: 15_000, ...options, env: harnessScope.tempEnv(childTemp, options.env) }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
    // `input`, when given, is written to the child's stdin, which is then closed. A child that ended before reading says so with its exit code.
    if (input !== undefined) { child.stdin.on('error', () => undefined).end(input); }
  });
}

async function main(scope) {
  // Short on purpose: the manager's socket is <dir>/<m|l>/keys/<pid>/agent.sock, and a unix socket
  // path may not pass ~104 bytes (macOS). So `what` is short and the folder is under the short socket root.
  // The owned name `testsToDelete-<owner>-creds-ait-<id>` is the sweep's, and the scope removes it on every way out.
  const dir = ownedDir(scope, 'ait', { parent: shortSocketRoot() });
  childTemp = dir;
  setChildTemp(dir);

  // An Ed25519 key, generated here — a committed private key is a published private key.
  const pem = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey.toString();
  const parsed = parseSshPrivateKey(pem, 'itest key');
  if (!parsed.ok) {
    throw new Error(`rig: the generated key does not parse: ${parsed.reason}`);
  }
  // The public half on disk, for the clients that pick the identity by it; the PRIVATE half stays in the agent.
  const publicPath = path.join(dir, 'itest.pub');
  fs.writeFileSync(publicPath, `${parsed.key.publicLine}\n`);

  // Every section below needs a `vscode`: one stub for all, because the manager module is cached.
  await withVscodeStub(dir, async () => {
    // ---- 5. a real ssh logs in to a real sshd through the agent (#197, E1.1) -----------------
    await liveHostBoundLogin(pem, publicPath, dir);
    // ---- 8. a bridged call forwards no agent, whatever ~/.ssh/config says (Amendment 2, B.3) ------------
    await liveNoAgentForward(check, OUT);
    // ---- 9. the extension's own ssh calls share no connection, whatever ~/.ssh/config says (G2) ---------------------
    await liveNoSharing(check, OUT);
    // ---- 10. G1's row M6: every call owns its files (E3.S4) ---------------------------------------------------
    await livePinnedRoads(check, OUT);
    // ---- 12. keys in the format ssh-keygen writes are served and sign (#440) --------------------
    await openSshKeysServed({ check, run, sshKeygen: tools.sshKeygen, OUT, dir, storageFor: itestStorage });
    // ---- 13. a long login window never covers a login through a forwarded agent: a real ssh -A (#271) ---------------------------------
    await liveForwardedWindow({ check, run, sshKeygen: tools.sshKeygen, OUT, dir, pem, loginWindows: loginWorld({ OUT, itestStorage }) });
  });

  console.log(failures === 0 ? '\nall agent integration checks passed' : `\n${failures} check(s) failed`);
  return failures === 0 ? 0 : 1;
}

/**
 * Resolves `vscode` to a stub for the duration of `body`, restored whatever happens so a later
 * section never resolves it to this stub.
 *
 * <p>`require(sshAgentManager.js)` is cached after its first load, and the module stays bound to
 * the `vscode` it first resolved — so the stub is written ONCE and every section that builds a
 * manager shares it. Its `showWarningMessage` records each dialog and reads its answer from
 * `global.__AGENT_ANSWER__` when it is called, not when it is written.</p>
 */
async function withVscodeStub(dir, body) {
  const Module = require('module');
  const stubPath = path.join(dir, 'vscode-stub.cjs');
  fs.writeFileSync(
    stubPath,
    `class EventEmitter {
       constructor() {
         this.listeners = [];
         this.event = (listener) => {
           this.listeners.push(listener);
           return { dispose: () => { const at = this.listeners.indexOf(listener); if (at >= 0) this.listeners.splice(at, 1); } };
         };
       }
       // Like VS Code's Emitter: one listener's throw is reported, never allowed to stop the next listener.
       fire(value) { for (const listener of [...this.listeners]) { try { listener(value); } catch (error) { console.error('listener threw:', error); } } }
       dispose() { this.listeners.length = 0; }
     }
     class CancellationTokenSource {
       constructor() {
         this.cancelled = new EventEmitter();
         this.token = { isCancellationRequested: false, onCancellationRequested: this.cancelled.event };
       }
       cancel() { this.token.isCancellationRequested = true; this.cancelled.fire(); }
       dispose() { this.cancelled.dispose(); }
     }
     // Settings come from a global read at call time: section 13 runs with auto-lock at its default, 720.
     const workspace = {
       getConfiguration: () => ({ get: (key, fallback) => (global.__AGENT_SETTINGS__ && key in global.__AGENT_SETTINGS__ ? global.__AGENT_SETTINGS__[key] : fallback) }),
       onDidChangeConfiguration: new EventEmitter().event,
     };
     module.exports = { EventEmitter, CancellationTokenSource, workspace, window: {
       // The list of lengths: the label named in global.__AGENT_PICK__ is the item "clicked"; none named is Escape.
       showQuickPick: (items, options) => {
         global.__AGENT_LISTS__.push({ items: [...items], options });
         const wanted = global.__AGENT_PICK__.shift();
         return Promise.resolve(items.find((item) => item.label === wanted));
       },
       showWarningMessage: (message, options, ...buttons) => {
         global.__AGENT_DIALOGS__.push({ message, buttons });
         const answer = global.__AGENT_ANSWER__;
         return Promise.resolve(Array.isArray(answer) ? answer.shift() : answer);
       },
       // An error with no button (#270: a lock no step could tell the other windows) is filed with the dialogs, and answers nothing.
       showErrorMessage: (message) => { global.__AGENT_DIALOGS__.push({ message, buttons: [] }); return Promise.resolve(undefined); },
       // A message with buttons answers from global.__AGENT_INFO_ANSWER__.
       showInformationMessage: (message, ...buttons) => { global.__AGENT_INFOS__.push(message); global.__AGENT_INFO_BUTTONS__.push(buttons); return buttons.length === 0 ? Promise.resolve(undefined) : Promise.resolve(global.__AGENT_INFO_ANSWER__); },
       createOutputChannel: () => ({ appendLine: (l) => global.__AGENT_LOG__.push(l), dispose() {} }),
     } };`,
  );
  global.__AGENT_LOG__ = [];
  global.__AGENT_DIALOGS__ = [];
  global.__AGENT_INFOS__ = [];
  global.__AGENT_INFO_BUTTONS__ = [];
  global.__AGENT_LISTS__ = [];
  global.__AGENT_PICK__ = [];
  const original = Module._resolveFilename;
  Module._resolveFilename = (request, ...rest) => (request === 'vscode' ? stubPath : original.call(Module, request, ...rest));
  try {
    await body();
  } finally {
    Module._resolveFilename = original;
  }
}

/**
 * The storage side the real manager reads (#257): the key, and the vault facts it checks before it serves or answers —
 * the account is listed, the entry is in the tree and not in the Trash. One account, every entry at the root.
 */
function itestStorage(pem) {
  return {
    getPrivateKey: () => Promise.resolve(pem),
    getAccount: (accountId) => ({ accountId }),
    getAccounts: () => [],
    getNode: (_accountId, id) => ({ id, name: id, type: 'entity', parentId: null, details: { id, name: id } }),
    updateDetailsFields: () => Promise.resolve(),
  };
}

/** The name of section 5's login check; a failed rig step FAILS it with its reason. */
const LOGGED_IN = 'the real ssh logged in to sshd through the agent';

/**
 * A real `ssh` logs in to a real, user-mode `sshd` through the real manager, and the dialog the
 * person would see must name a LOGIN, with the SERVER'S HOST KEY (#197, E1.1).
 *
 * <p>OpenSSH 8.9+ signs `publickey-hostbound-v00@openssh.com` — the userauth request plus the
 * server host key. Before this section the classifier read only `publickey`, so every login to a
 * current server asked "…to sign a signature whose purpose this build does not recognise?". The
 * unit tests build that request by hand from the specification; only a real client proves the
 * hand-built bytes are the ones OpenSSH sends.</p>
 *
 * <p>POSIX only: `sshd` runs as the current user on a loopback port, with a throwaway host key.
 * A login from Windows is M1 in the plan — it needs a real Windows client and a real server.</p>
 *
 * <p>Teardown: `sshd -d` does not daemonise and does not fork per connection, but privilege
 * separation and the session still fork children that exit when the connection closes. So the ssh
 * client is ended first, then sshd by its own pid; the folder goes last, because they hold files in it.</p>
 */
async function liveHostBoundLogin(pem, publicPath, dir) {
  if (isWindows) {
    console.log('skip  live OpenSSH login — POSIX only; M1 covers Windows');
    return;
  }
  if (!fs.existsSync(SSHD)) {
    if (process.env.CI === 'true') {
      check('a live OpenSSH login ran', false, `${SSHD} is missing — a skipped live login on the runner proves nothing`);
    } else {
      console.log('skip  live OpenSSH login — sshd not installed');
    }
    return;
  }
  // Its own scope, registered in the module scope at once (a signal in this section closes it too), closed in the `finally` below.
  // A rig step that fails FAILS the login check with its reason: the checks of this section never vanish silently.
  const section = harnessScope.sectionScope();
  const sshdDir = ownedDir(section, 'sshd');
  let sshd;
  let client;
  let manager;
  try {
    const hostKeyPath = path.join(sshdDir, 'host_key');
    const keygen = await run(tools.sshKeygen, ['-q', '-t', 'ed25519', '-N', '', '-f', hostKeyPath]);
    if (keygen.code !== 0) {
      check(LOGGED_IN, false, `no throwaway sshd host key was generated: ${keygen.stderr.trim()}`);
      return;
    }
    const fingerprintLine = await run(tools.sshKeygen, ['-l', '-E', 'sha256', '-f', `${hostKeyPath}.pub`]);
    const hostFingerprint = /SHA256:\S+/.exec(fingerprintLine.stdout)?.[0];
    const authorizedKeys = path.join(sshdDir, 'authorized_keys');
    fs.writeFileSync(authorizedKeys, `${fs.readFileSync(publicPath, 'utf8').trim()}\n`);

    let started = await startSshd(section, sshdDir, hostKeyPath, authorizedKeys);
    if (started.failure !== undefined && /Address already in use/i.test(started.sshd.stderr)) {
      // The free-port race: someone took the port between the probe and sshd's bind. Once, fresh port.
      await endChild(started.sshd);
      started = await startSshd(section, sshdDir, hostKeyPath, authorizedKeys);
    }
    sshd = started.sshd;
    if (started.failure !== undefined) {
      check(LOGGED_IN, false, `sshd -d did not listen on loopback: ${started.failure}`);
      return;
    }

    const published = {};
    const { SshAgentManager } = require(path.join(OUT, 'sshAgentManager.js'));
    manager = new SshAgentManager(
      itestStorage(pem),
      path.join(dir, 'l'),
      { replace: (name, value) => { published[name] = value; }, delete: () => undefined, set description(_v) {} },
      () => undefined,
    );
    const loaded = await manager.load('a1', { id: 'e-live', name: 'itest key', isSshEnabled: false, isSshKey: true });
    if (loaded.ok !== true) {
      check(LOGGED_IN, false, `the real manager did not load the key: ${loaded.reason}`);
      return;
    }
    const socket = published.SSH_AUTH_SOCK;
    // sun_path is ~104 bytes on macOS; a longer path would fail to bind with an error about nothing.
    if (typeof socket !== 'string' || socket.length >= 104) {
      check(LOGGED_IN, false, `the agent socket path does not fit a unix socket: ${String(socket)}`);
      return;
    }

    const version = await run('ssh', ['-V']);
    console.log(`info  ssh -V: ${(version.stderr || version.stdout).trim()}`);

    global.__AGENT_DIALOGS__.length = 0;
    global.__AGENT_ANSWER__ = ALLOW_ONCE;
    client = launch(section, 'ssh', [
      '-F', '/dev/null',
      '-o', `IdentityAgent=${socket}`,
      '-o', 'IdentitiesOnly=yes',
      '-o', `IdentityFile=${publicPath}`,
      '-o', 'BatchMode=yes',
      '-o', `UserKnownHostsFile=${started.knownHosts}`,
      '-o', 'StrictHostKeyChecking=yes',
      '-p', String(started.port),
      `${os.userInfo().username}@127.0.0.1`,
      'true',
    ]);
    const code = await Promise.race([client.done, new Promise((resolve) => setTimeout(resolve, 20_000, 'timeout'))]);
    check(
      LOGGED_IN,
      code === 0,
      `exit ${code}: ${client.stderr.trim()}\n--- sshd -d, last 20 lines ---\n${lastLines(sshd.stderr, 20)}`,
    );
    const message = global.__AGENT_DIALOGS__[0]?.message ?? '';
    check(
      "the dialog names the server's host key on a line of its own",
      hostFingerprint !== undefined &&
        message.split('\n').includes(`This login is for the server whose host key is ED25519 ${hostFingerprint}`),
      JSON.stringify(message),
    );
  } finally {
    // Order matters: the client first (its own pid) — sshd's forked children exit when the connection
    // closes — then sshd by ITS pid, then wait for its exit; only then is the folder removed, because
    // sshd holds files in it until it is gone.
    if (client !== undefined) {
      await endChild(client);
    }
    if (sshd !== undefined) {
      await endChild(sshd);
    }
    manager?.dispose();
    await section.close(); // never throws: a folder sshd still holds is retried, then left claimed with one warning
  }
}

harnessScope.run(main);
