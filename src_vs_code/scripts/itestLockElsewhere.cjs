// Section 14 of `ssh-agent-itest.cjs` (#270, `PLAN_lock_ends_every_window.md` §6.5), in a file of its own so that script
// stays under the 800-line limit.
//
// A vault lock in ONE VS Code window ends the SSH signing windows of EVERY window of the profile — with two real
// PROCESSES, a real socket and a real `ssh-keygen -Y sign`. This process is window B: the real manager, a real
// `VaultKeys`, joined as the extension joins them (`connectAgentToOtherWindows`, `connectAgentToLock`). Window A is a
// CHILD process (`itestLockChild.cjs`) over the same storage folder: a real `VaultKeys`, the same two links, one
// `lock()`, and it exits. Nothing is shared between the two but that folder — which is all two extension hosts share.
//
//   1. B signs with "Allow for 10 minutes"; signs again silently; A locks; B's third signature ASKS.
//   2. A prompt stays open in B across a second lock in A and is then answered "Allow for 10 minutes": signed once, and
//      the next signature asks — no window opened.
//   3. THE CONTROLLED RACE: a request in B is covered by a window; right after that first read — before the server's
//      last check — A's lock is run to its END, synchronously. The real client must FAIL, with no prompt, and B's log
//      must say the vault was locked before the signature was made (the last check, `SigningWindows.uncrossed`). A lock
//      published AFTER that last check is not part of this section: such a request may still complete.
//   4. A PUBLISH THAT CANNOT REPLACE THE STAMP (POSIX, not root): the stamp's folder takes no change, A locks, and B's
//      next signature asks all the same — A wrote over the stamp in place.
//
// What this does not show: two real extension hosts of one VS Code profile. That is the owner's hand check.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('node:child_process');

/** A `vscode.SecretStorage` held in a Map — all a real `VaultKeys` needs to be built (it is never mocked). */
function mapSecretStorage() {
  const stored = new Map();
  return {
    get: (key) => Promise.resolve(stored.get(key)),
    store: (key, value) => Promise.resolve(void stored.set(key, value)),
    delete: (key) => Promise.resolve(void stored.delete(key)),
    keys: () => Promise.resolve([...stored.keys()]),
    onDidChange: () => ({ dispose() {} }),
  };
}

const CHILD = path.join(__dirname, 'itestLockChild.cjs');
const ENDED_ELSEWHERE = /every signing window ended: the vaults were locked in another VS Code window/;
const REFUSED_AT_THE_SIGNATURE = /REFUSED a signature with "itest key" — the vault was locked before the signature was made/;

/** Lets a prompt reach the screen (the stub records it) before the section acts on "a prompt is open". */
async function untilDialogs(count) {
  for (let i = 0; i < 400 && global.__AGENT_DIALOGS__.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/**
 * @param {object} rig `check`, `run`, `sshKeygen` and `OUT` of the main script, the section's own `dir`, the key's
 *   `publicPath`, `storage` (the main script's `itestStorage(pem)`), `stubPath` (the `vscode` stub the main script
 *   wrote) and `childEnv()` (the environment of a child: the owned temp folder).
 */
async function lockElsewhereEndsWindows(rig) {
  const storageDir = path.join(rig.dir, 'x');
  await asWindowB(rig, storageDir, async (world) => {
    await lockInAnotherProcess(world);
    await promptOpenAcrossTheLock(world);
    await coveredThenLockedBeforeTheSignature(world);
  });
  // A window B of its own, over the same folder: a key's prompts are counted per manager (#260), and parts 1-3 asked
  // five times — a sixth and seventh prompt within ten minutes would be refused by that pause, not by anything of #270.
  await asWindowB(rig, storageDir, lockWhenTheStampCannotBeReplaced);
}

/** Window B: the real manager with the key loaded, joined to a real `VaultKeys` as the extension joins them; closed when `parts` end. */
async function asWindowB(rig, storageDir, parts) {
  const { VaultKeys } = require(path.join(rig.OUT, 'vaultKeys.js'));
  const { connectAgentToLock, connectAgentToOtherWindows } = require(path.join(rig.OUT, 'sshAgentWiring.js'));
  const { SshAgentManager } = require(path.join(rig.OUT, 'sshAgentManager.js'));
  const published = {};
  const manager = new SshAgentManager(
    rig.storage,
    storageDir,
    { replace: (name, value) => { published[name] = value; }, delete: () => undefined, set description(_v) {} },
    () => undefined,
  );
  const link = connectAgentToLock(new VaultKeys(mapSecretStorage()), manager, connectAgentToOtherWindows(storageDir, manager));
  try {
    const loaded = await manager.load('a1', { id: 'e-elsewhere', name: 'itest key', isSshEnabled: false, isSshKey: true });
    rig.check('the real manager loads and serves the key for the two-window section', loaded.ok === true, loaded.reason);
    if (loaded.ok !== true) {
      return;
    }
    await parts({ ...rig, manager, storageDir, socket: published.SSH_AUTH_SOCK, childArgs: [CHILD, rig.OUT, rig.stubPath, storageDir] });
  } finally {
    link.dispose();
    manager.dispose();
  }
}

function signer(world) {
  return (name) => {
    const messagePath = path.join(world.dir, name);
    fs.writeFileSync(messagePath, `signed under the two-window section: ${name}\n`);
    return world.run(world.sshKeygen, ['-Y', 'sign', '-f', world.publicPath, '-n', 'git', messagePath], {
      env: { ...process.env, SSH_AUTH_SOCK: world.socket },
    });
  };
}

const dialogs = () => `${global.__AGENT_DIALOGS__.length} dialogs`;

/** Part 1: a window in B, a lock in A (another process), and B asks again. */
async function lockInAnotherProcess(world) {
  const { ALLOW_ONCE, ALLOW_WINDOW } = world.answers;
  const sign = signer(world);
  global.__AGENT_DIALOGS__.length = 0;
  global.__AGENT_LOG__.length = 0;
  global.__AGENT_INFOS__.length = 0;
  global.__AGENT_ANSWER__ = [ALLOW_WINDOW, ALLOW_ONCE];
  const first = await sign('elsewhere-1.txt');
  world.check('window B: the first signature, answered "Allow for 10 minutes", signs', first.code === 0, `exit ${first.code}: ${first.stderr.trim()}`);
  const second = await sign('elsewhere-2.txt');
  world.check('window B: the second rides the window, with no new dialog', second.code === 0 && global.__AGENT_DIALOGS__.length === 1, `exit ${second.code}, ${dialogs()}`);

  const locked = await world.run(process.execPath, world.childArgs);
  world.check('window A, another process, locks its vault and publishes the lock', locked.code === 0, `exit ${locked.code}: ${locked.stderr.trim()}`);

  const third = await sign('elsewhere-3.txt');
  world.check('window B: the lock in A ended its window — the third signature asks', global.__AGENT_DIALOGS__.length === 2, dialogs());
  world.check('window B: and, answered "Allow once", it signs: the key was not unloaded', third.code === 0, `exit ${third.code}: ${third.stderr.trim()}`);
  world.check('window B: its log says the vault was locked in another VS Code window', global.__AGENT_LOG__.some((line) => ENDED_ELSEWHERE.test(line)), global.__AGENT_LOG__.join(' | '));
  const told = global.__AGENT_INFOS__.filter((text) => text.startsWith('The vault was locked in another VS Code window'));
  world.check('window B: and the person is told once, naming 1 key', told.length === 1 && told[0].includes('1 key '), global.__AGENT_INFOS__.join(' | '));
}

/** Part 2: a prompt open in B while A locks; its timed answer signs once and opens no window. */
async function promptOpenAcrossTheLock(world) {
  const { ALLOW_ONCE, ALLOW_WINDOW } = world.answers;
  const sign = signer(world);
  let click;
  global.__AGENT_DIALOGS__.length = 0;
  global.__AGENT_ANSWER__ = [new Promise((resolve) => { click = resolve; }), ALLOW_ONCE];
  const pending = sign('elsewhere-4.txt');
  await untilDialogs(1);
  world.check('window B: a prompt is open', global.__AGENT_DIALOGS__.length === 1, dialogs());

  const locked = await world.run(process.execPath, world.childArgs);
  click(ALLOW_WINDOW);
  const answered = await pending;

  world.check('window A locked while the prompt was open', locked.code === 0, `exit ${locked.code}: ${locked.stderr.trim()}`);
  world.check('window B: the answer "Allow for 10 minutes" signs this once', answered.code === 0, `exit ${answered.code}: ${answered.stderr.trim()}`);
  world.check(
    'window B: its log says the answer crossed the lock: allowed once, no window',
    global.__AGENT_LOG__.some((line) => /answered "Allow for 10 minutes" after the vaults were locked — allowed once, no window was opened/.test(line)),
    global.__AGENT_LOG__.slice(-4).join(' | '),
  );
  const next = await sign('elsewhere-5.txt');
  world.check('window B: no window opened — the next signature asks', global.__AGENT_DIALOGS__.length === 2 && next.code === 0, `${dialogs()}, exit ${next.code}`);
}

/**
 * Part 3, the controlled race. The seam is the holder's `covering` — the FIRST read of a request a window covers: the
 * moment it has answered "covered", window A's lock is run to its end (a child process, synchronously: its `lock()`
 * returned and it exited), and only then does this process go on to the signature. `windows` is the manager's private
 * holder: a rename fails this section loudly, with a TypeError, never silently.
 */
async function coveredThenLockedBeforeTheSignature(world) {
  const sign = signer(world);
  global.__AGENT_DIALOGS__.length = 0;
  global.__AGENT_LOG__.length = 0;
  global.__AGENT_ANSWER__ = [world.answers.ALLOW_WINDOW];
  const opened = await sign('elsewhere-6.txt');
  world.check('window B: a window is open again', opened.code === 0 && global.__AGENT_DIALOGS__.length === 1, `exit ${opened.code}, ${dialogs()}`);

  const holder = world.manager.windows;
  const covering = holder.covering.bind(holder);
  let lockedAfterTheCover = 'never covered';
  holder.covering = (...args) => {
    const found = covering(...args);
    if (found !== undefined && lockedAfterTheCover === 'never covered') {
      execFileSync(process.execPath, world.childArgs, { env: world.childEnv(), timeout: 15_000 });
      lockedAfterTheCover = 'locked';
    }
    return found;
  };
  let raced;
  try {
    raced = await sign('elsewhere-7.txt');
  } finally {
    holder.covering = covering;
  }

  world.check('the fixture: the window covered the request, and window A locked right after that read', lockedAfterTheCover === 'locked', lockedAfterTheCover);
  world.check('window B: the covered request is REFUSED — the real client fails', raced.code !== 0, `exit ${raced.code}`);
  world.check('window B: nobody was asked', global.__AGENT_DIALOGS__.length === 1, dialogs());
  world.check('window B: its log says the vault was locked before the signature was made', global.__AGENT_LOG__.some((line) => REFUSED_AT_THE_SIGNATURE.test(line)), global.__AGENT_LOG__.join(' | '));
  const signedAfter = global.__AGENT_LOG__.slice(global.__AGENT_LOG__.findIndex((line) => ENDED_ELSEWHERE.test(line))).filter((line) => /SIGNED with/.test(line));
  world.check('window B: and nothing was signed after the lock', signedAfter.length === 0, signedAfter.join(' | '));
}

/**
 * Part 4, a publish that cannot REPLACE the stamp (the security review, 2026-12-06). The stamp's folder takes no
 * change — no draft, no rename, no removal — so window A's first two steps fail. It must still tell B, by writing over
 * the stamp in place: B's next signature asks. POSIX and not root: a folder's mode means nothing to root or on Windows.
 */
async function lockWhenTheStampCannotBeReplaced(world) {
  if (process.platform === 'win32' || process.getuid() === 0) {
    console.log('skip  a lock when the stamp cannot be replaced — POSIX and not root only');
    return;
  }
  const { ALLOW_ONCE, ALLOW_WINDOW } = world.answers;
  const sign = signer(world);
  const folder = path.join(world.storageDir, 'lock-signal');
  global.__AGENT_DIALOGS__.length = 0;
  global.__AGENT_ANSWER__ = [ALLOW_WINDOW, ALLOW_ONCE];
  const opened = await sign('elsewhere-8.txt');
  world.check('window B: a window is open once more', opened.code === 0 && global.__AGENT_DIALOGS__.length === 1, `exit ${opened.code}, ${dialogs()}`);

  fs.chmodSync(folder, 0o500);
  let locked;
  try {
    locked = await world.run(process.execPath, world.childArgs);
  } finally {
    fs.chmodSync(folder, 0o700);
  }

  world.check('window A locked where the stamp cannot be replaced, and still says the lock was told', locked.code === 0, `exit ${locked.code}: ${locked.stderr.trim()}`);
  world.check('no draft was left in the folder', fs.readdirSync(folder).join(',') === 'stamp', fs.readdirSync(folder).join(','));
  const next = await sign('elsewhere-9.txt');
  world.check(
    'window B: the lock written in place ended its window — the next signature asks',
    global.__AGENT_DIALOGS__.length === 2 && next.code === 0,
    `${dialogs()}, exit ${next.code}: ${global.__AGENT_LOG__.slice(-4).join(' | ')}`,
  );
}

module.exports = { lockElsewhereEndsWindows, mapSecretStorage };
