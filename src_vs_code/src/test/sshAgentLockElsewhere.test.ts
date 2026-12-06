import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { evictAndLock } from '../corpBindingWiring';
import { lockStampFile } from '../lockSignal';
import { makeLockNow } from '../lockNow';
import { LOCK_LOOK_MS } from '../sshAgentWindows';
import { KEY_ID, SIGNED_BYTES, keyMaterialLogged, servedKey, unanswered } from './sshAgentWorld';
import { LONGER } from './sshAgentLongerRig';
import { ACCOUNT } from './vaultKeysWorld';
import { LockRig, lockRig } from './vaultLockRig';

/**
 * A vault lock in ONE VS Code window ends the SSH signing windows of EVERY window of the profile (#270).
 *
 * <p>Two windows here are two rigs of `vaultLockRig.ts`: each a real `VaultKeys` and the manager `wireSshAgent` builds,
 * in a module graph of its own — and ONE storage folder on the real file system between them, which is all that two
 * extension hosts of one profile share. So the stamp is a real file and the wiring is production's: a deleted
 * assignment or a deleted publish is a red test here, not an open window after a lock.</p>
 *
 * <p>What the stamp MEANS is `lockSignal.test.ts`; how the holder reads it is `sshAgentWindows.test.ts`. What is only
 * true here is what a person sees: window B asks again, says why, and nothing else of B changes. What this does NOT
 * show: two real processes (the socket, `ssh-keygen`) — that is section 12 of `scripts/ssh-agent-itest.cjs`; two real
 * extension hosts — that is the owner's hand check.</p>
 */

const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
const login = { kind: 'ssh-login', user: 'me', service: 'ssh-connection' };
const gitSignature = { kind: 'sshsig', namespace: 'git' };

const ENDED_ELSEWHERE = 'every signing window ended: the vaults were locked in another VS Code window';
const NOTICE_ONE_KEY = 'The vault was locked in another VS Code window, so the signing windows of 1 key in this window were ended.';
const CROSSED_NOTICE = 'The vault was locked, here or in another VS Code window, while you were choosing — this signature was allowed once; no window was opened.';

type WorldOptions = Parameters<typeof lockRig>[0];

/** Two windows of one profile: B is handed A's storage folder. Both are closed when the test ends. */
async function twoWindows(t: { after(fn: () => void): void }, a: WorldOptions, b: WorldOptions): Promise<{ A: LockRig; B: LockRig }> {
  const A = await lockRig(a);
  const B = await lockRig(b, undefined, A.storageRoot);
  t.after(() => [A, B].forEach(close));
  return { A, B };
}

/** Close a window as VS Code does: everything it registered is disposed (twice is harmless). */
function close(r: LockRig): void {
  r.context.subscriptions.forEach((one) => one.dispose());
}

/**
 * One signing request as the REAL server runs it (`SshAgentServer.confirmAndSign`): the gate, then — in the step of the
 * signature — the gate's last word about the same bytes. `true` is "a signature would be made".
 */
async function sign(r: LockRig, purpose: unknown = login): Promise<boolean> {
  const data = Buffer.from('bytes a client wants signed');
  return (await r.gate.confirm(key, purpose, data)) && r.gate.stillAllowed(key, data);
}

/** Wait until the window shows its n-th prompt: a lock "while the prompt is open" must come after the prompt took its ticket. */
async function shown(r: LockRig, dialogs: number): Promise<void> {
  for (let i = 0; i < 200 && r.w.dialogs.length < dialogs; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(r.w.dialogs.length, dialogs, 'the prompt was not shown');
}

const endedNotices = (r: LockRig): string[] => r.w.infos.filter((text) => text.startsWith('The vault was locked in another VS Code window'));
const endedLines = (r: LockRig): string[] => r.w.logs.filter((line) => line.includes('every signing window ended'));
const windowOpen = (r: LockRig): boolean => Object.keys(r.agent.windowsFor('a1', KEY_ID)).length > 0;
const lockVaults = (r: LockRig): void => makeLockNow({ vaultKeys: r.vaultKeys, openForms: () => 0, say: () => undefined })('Vaults locked.');

test('X1 a ten-minute window in B ends when the vault locks in A: the next signature in B asks, and B says why', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  await sign(B);
  assert.equal(await sign(B), true, 'the control: the window covers the second signature');
  assert.equal(B.w.dialogs.length, 1, 'and it is covered without a dialog');

  A.vaultKeys.lock();

  assert.equal(await sign(B), true, 'answered "Allow once", it signs: the key is still loaded');
  assert.equal(B.w.dialogs.length, 2, 'B signed without asking after the vault was locked in A');
  assert.ok(B.w.logs.some((line) => line.endsWith(ENDED_ELSEWHERE)), `B's log does not say why: ${JSON.stringify(B.w.logs)}`);
  assert.deepEqual(endedNotices(B), [NOTICE_ONE_KEY]);
  assert.deepEqual(B.w.warnings, [], 'a lock elsewhere is not a warning');
});

test('X2 a login window in B ends the same way — and B\'s own vault stays unlocked, with "Allow longer…" still on offer', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [LONGER, ALLOW_ONCE] });
  B.w.pickAnswers.push('4 hours');
  await sign(B);
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'the control: the login window covers');

  A.vaultKeys.lock();
  await sign(B);

  assert.equal(B.w.dialogs.length, 2, 'the login window in B outlived the lock in A');
  assert.equal(B.vaultKeys.isLocked(), false, 'a lock in A must not lock B\'s vault (#270, Q2)');
  assert.ok(B.w.buttons[1].includes(LONGER), `B is unlocked, so a longer window is still offered: ${JSON.stringify(B.w.buttons[1])}`);
});

test('X3 a prompt open in B across the lock in A, answered "Allow for 10 minutes": signed once, no window, and B says so', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [modal.answer, ALLOW_ONCE] });
  const pending = sign(B);
  await shown(B, 1);

  A.vaultKeys.lock();
  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await pending, true, 'the explicit answer allows this one signature');
  await sign(B);
  assert.equal(B.w.dialogs.length, 2, 'the answer given across the lock in A opened a window in B');
  assert.ok(B.w.infos.includes(CROSSED_NOTICE), `B does not say why no window opened: ${JSON.stringify(B.w.infos)}`);
  assert.ok(
    B.w.logs.some((line) => line.endsWith('"prod": answered "Allow for 10 minutes" after the vaults were locked — allowed once, no window was opened')),
    JSON.stringify(B.w.logs),
  );
});

test('X3b the same through "Allow longer…" and a pick of 4 hours: no login window opens', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [modal.answer, ALLOW_ONCE] });
  B.w.pickAnswers.push('4 hours');
  const pending = sign(B);
  await shown(B, 1);

  A.vaultKeys.lock();
  modal.clickLate(LONGER);

  assert.equal(await pending, true);
  assert.equal(B.w.picks.length, 1, 'the fixture: the list of lengths was shown and answered');
  assert.equal(windowOpen(B), false, 'a login window opened across the lock in A');
  await sign(B);
  assert.equal(B.w.dialogs.length, 2);
});

test('X4 a request that WAITED behind a prompt in B is asked when A locked before its turn — the road that had no look', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [modal.answer, ALLOW_ONCE] });
  const first = sign(B);
  await shown(B, 1);
  const waiter = sign(B);
  // The lock in A lands at the one instant the grant in B repaints the row: after the window opened, before the waiter's turn.
  const repaint = B.provider.refresh.bind(B.provider);
  let lockOnGrant = true;
  B.provider.refresh = (): void => {
    repaint();
    if (lockOnGrant) {
      lockOnGrant = false;
      A.vaultKeys.lock();
    }
  };

  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await first, true);
  assert.equal(lockOnGrant, false, 'the fixture: the grant repainted the row, and A locked there');
  assert.equal(await waiter, true, 'answered "Allow once"');
  assert.equal(B.w.dialogs.length, 2, 'the waiter rode a window the lock in A had already ended');
});

for (const [road, lock] of [
  ['Lock Vaults and the idle timer (lockNow)', lockVaults],
  ['a corporate deactivation (evictAndLock)', (r: LockRig): void => evictAndLock(r.vaultKeys)(ACCOUNT)],
] as const) {
  test(`X5 every road to a lock in A ends B's window: ${road}`, async (t) => {
    const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, ALLOW_ONCE] });
    await sign(B);

    lock(A);
    await sign(B);

    assert.equal(B.w.dialogs.length, 2, `${road} in A left B's window open`);
  });
}

test('X6 no false fence: A locks while B has nothing open — B says nothing, and a prompt shown AFTER it opens a window', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW] });

  A.vaultKeys.lock();
  await sign(B);

  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'a prompt shown after the lock was fenced by it');
  assert.deepEqual(endedNotices(B), [], 'no window was ended, so the person is told nothing');
});

test('X7 a window\'s own lock is ONE lock to it: it never hears its own stamp as a lock made elsewhere', async (t) => {
  const { A } = await twoWindows(t, { answers: [ALLOW_WINDOW, ALLOW_WINDOW] }, {});
  await sign(A);

  A.vaultKeys.lock();
  await sign(A);

  assert.equal(await sign(A), true);
  assert.equal(A.w.dialogs.length, 2, 'the prompt shown after the lock opened a window');
  assert.deepEqual(endedLines(A).map((line) => line.replace(/^\S+ /, '')), ['every signing window ended: the vaults were locked']);
  assert.deepEqual(endedNotices(A), []);
});

test('X8 a window started after the lock finds the stamp and reads it as seen: its first window opens', async (t) => {
  const { A } = await twoWindows(t, {}, {});
  A.vaultKeys.lock();
  assert.equal(fs.existsSync(lockStampFile(A.storageRoot)), true, 'the fixture: A published its lock into the shared folder');

  const C = await lockRig({ answers: [ALLOW_WINDOW] }, undefined, A.storageRoot);
  t.after(() => close(C));
  await sign(C);

  assert.equal(await sign(C), true);
  assert.equal(C.w.dialogs.length, 1);
  assert.deepEqual(endedLines(C), [], 'a lock made before C started is not a lock to C');
});

test('X9 with no signature asked, B\'s row is repainted within LOCK_LOOK_MS and shows no window; the person is told once', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW] });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await sign(B);
  const before = B.provider.refreshes;

  A.vaultKeys.lock();
  assert.equal(B.provider.refreshes, before, 'nothing is delivered to B: it finds the lock when it looks');
  t.mock.timers.tick(LOCK_LOOK_MS);

  assert.ok(B.provider.refreshes > before, 'the row was not repainted within LOCK_LOOK_MS');
  assert.deepEqual(endedNotices(B), [NOTICE_ONE_KEY]);
  assert.equal(windowOpen(B), false);
  t.mock.timers.tick(LOCK_LOOK_MS * 5);
  assert.deepEqual(endedNotices(B), [NOTICE_ONE_KEY], 'one lock is told once');
});

test('X10 in B the key stays loaded and is not revoked: only the windows are gone', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  await sign(B);
  const captured = servedKey(B.w);

  A.vaultKeys.lock();

  assert.equal(await sign(B), true, 'one more answer and it signs');
  assert.equal(B.agent.isLoaded(KEY_ID), true, 'the key was unloaded');
  assert.ok(Buffer.isBuffer(captured.sign(SIGNED_BYTES, 0)), 'the captured key object was revoked');
});

test('X10b a lock in A does not end a prompt pause in B (#260): the pause is not a window', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: Array<string>(6).fill(ALLOW_ONCE) });
  for (let i = 0; i < 6; i += 1) {
    assert.equal(await sign(B, gitSignature), true);
  }
  assert.equal(await sign(B, gitSignature), false, 'the fixture: the seventh is refused — a pause');

  A.vaultKeys.lock();

  assert.equal(await sign(B, gitSignature), false);
  assert.equal(B.agent.promptsPaused('a1', KEY_ID), true, 'the lock in A resumed the prompts in B');
});

test('X11 A cannot write the stamp: its own windows still end, it warns once with the reason, and B is unchanged', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { A, B } = await twoWindows(t, { answers: [ALLOW_WINDOW, ALLOW_ONCE] }, { answers: [ALLOW_WINDOW] });
  await sign(A);
  await sign(B);
  const folder = path.dirname(lockStampFile(A.storageRoot));
  fs.mkdirSync(folder, { recursive: true });
  fs.chmodSync(folder, 0o500); // readable, not writable: the rename is refused
  t.after(() => fs.chmodSync(folder, 0o700));

  A.vaultKeys.lock();
  await sign(A);

  assert.equal(A.w.dialogs.length, 2, 'a publish that failed left A\'s own window open');
  assert.equal(A.w.warnings.length, 1, JSON.stringify(A.w.warnings));
  assert.match(
    A.w.warnings[0],
    /^The vaults are locked in this VS Code window, but the other VS Code windows could not be told \(.*EACCES.*\): SSH signing windows open there stay open until they end or the vault is locked there\.$/,
  );
  assert.ok(A.w.logs.some((line) => line.includes('the other VS Code windows could not be told')), JSON.stringify(A.w.logs));
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'B heard a lock that was never published');
});

test('X11b the same with a draft A cannot take away again: the agent log names the draft, and the person gets the one warning', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { A } = await twoWindows(t, { answers: [ALLOW_WINDOW, ALLOW_ONCE] }, {});
  await sign(A);
  const folder = path.dirname(lockStampFile(A.storageRoot));
  fs.mkdirSync(folder, { recursive: true });
  const draft = path.join(folder, `stamp.${process.pid}.tmp`);
  fs.writeFileSync(draft, 'an older draft'); // a draft that exists can be written where nothing can be renamed or removed
  fs.chmodSync(folder, 0o500);
  t.after(() => fs.chmodSync(folder, 0o700));

  A.vaultKeys.lock();

  assert.equal(A.w.warnings.length, 1, JSON.stringify(A.w.warnings));
  assert.match(A.w.warnings[0], /could not be told \(.*EACCES.*rename/, 'the person is told the publish\'s own failure');
  const said = A.w.logs.filter((line) => line.includes('could not be removed'));
  assert.equal(said.length, 1, JSON.stringify(A.w.logs));
  assert.match(said[0], /the lock signal: the draft .* could not be removed: .*EACCES/);
  assert.ok(said[0].includes(draft), said[0]);
});

test('X12 B cannot read the stamp: it keeps no window, says so once per episode, and a repaint starts no second repaint', async (t) => {
  const { B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, ALLOW_WINDOW, ALLOW_ONCE, ALLOW_WINDOW] });
  await sign(B);
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'the control: the window covers');
  const stamp = lockStampFile(B.storageRoot);
  fs.mkdirSync(stamp, { recursive: true }); // a FOLDER where the stamp should be: a read fails with something other than "no such file"

  await sign(B);
  assert.equal(B.w.dialogs.length, 2, 'nothing is known about the other windows, yet B signed without asking');
  assert.equal(B.w.warnings.length, 1, JSON.stringify(B.w.warnings));
  assert.match(B.w.warnings[0], /^CredsForDevs cannot read whether the vault was locked in another VS Code window \(.+\): until it can, no SSH signing window stays open in this window — every signature asks\.$/);
  assert.ok(B.w.logs.some((line) => line.endsWith('every signing window ended: whether the vault was locked in another VS Code window cannot be read')), JSON.stringify(B.w.logs));

  await sign(B);
  assert.equal(B.w.dialogs.length, 3, 'the window granted while the stamp could not be read was used');
  assert.equal(B.w.warnings.length, 1, 'one episode is said once');
  const before = B.provider.refreshes;
  B.agent.windowsFor('a1', KEY_ID);
  B.agent.windowsFor('a1', KEY_ID);
  assert.equal(B.provider.refreshes, before, 'painting the row started another repaint');

  fs.rmdirSync(stamp);
  await sign(B);
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 4, 'the stamp reads again, so a window is kept again');
});

test('X13 B is closed, then A locks: nothing throws, B says nothing and no look timer is left', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW] });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await sign(B);
  close(B);
  const refreshes = B.provider.refreshes;

  assert.doesNotThrow(() => A.vaultKeys.lock());
  t.mock.timers.tick(LOCK_LOOK_MS * 3);

  assert.equal(B.provider.refreshes, refreshes, 'a closed window repainted a row');
  assert.deepEqual(endedNotices(B), []);
});

/** Run `between` at B's next look — before the look reads the stamp, or after it did. */
function atNextLook(B: LockRig, when: 'before' | 'after', between: () => void): void {
  const look = B.agent.lockedElsewhere;
  let looks = 0;
  const first = (now: 'before' | 'after'): void => {
    if (looks === 1 && now === when) {
      between();
    }
  };
  B.agent.lockedElsewhere = () => {
    looks += 1;
    first('before');
    const found = look();
    first('after');
    return found;
  };
}

test('X14a the grant races the lock, order 1: A\'s rename returned before B read — signed once, NO window', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [modal.answer, ALLOW_ONCE] });
  const pending = sign(B);
  await shown(B, 1);
  atNextLook(B, 'before', () => A.vaultKeys.lock());

  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await pending, true);
  assert.equal(windowOpen(B), false, 'a window opened although the lock was published before the grant read the book');
});

test('X14b the grant races the lock, order 2: B read first — the window opens and is NEVER used', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [modal.answer, ALLOW_ONCE] });
  const pending = sign(B);
  await shown(B, 1);
  atNextLook(B, 'after', () => A.vaultKeys.lock());

  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await pending, true);
  assert.equal(await sign(B), true, 'answered "Allow once"');
  assert.equal(B.w.dialogs.length, 2, 'the window that opened a moment before the lock was used after it');
});

test('X16 the publish lives in the lock link, second in context.subscriptions: disposed, A\'s lock no longer reaches B', async (t) => {
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW] });
  assert.equal(A.context.subscriptions.length, 5, 'the positions tests dispose by');
  await sign(B);

  A.context.subscriptions[1].dispose();
  A.vaultKeys.lock();

  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'the lock was published by something other than the lock link');
});

test('X17 a request a window in B covered is refused its signature when A\'s lock completes after B\'s first look', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, modal.answer] });
  await sign(B);
  const covered = Buffer.from('a request the window covers');
  atNextLook(B, 'after', () => A.vaultKeys.lock());

  assert.equal(await B.gate.confirm(key, login, covered), true, 'the fixture: the window covered it — its look came before the lock');
  assert.equal(B.w.dialogs.length, 1, 'and nobody was asked');

  assert.equal(B.gate.stillAllowed(key, covered), false, 'the vault was locked in A before the signature, and B would still sign');
  assert.ok(B.w.logs.some((line) => line.endsWith(ENDED_ELSEWHERE)), JSON.stringify(B.w.logs));

  // A request a PERSON allowed across a lock keeps its one signature (#197 O3): it was never a window's.
  const asked = Buffer.from('a request a person answers');
  const pending = B.gate.confirm(key, login, asked);
  await shown(B, 2);
  A.vaultKeys.lock();
  modal.clickLate(ALLOW_ONCE);
  assert.equal(await pending, true);
  assert.equal(B.gate.stillAllowed(key, asked), true, 'an answer by a person was refused its one signature');
});

test('X18 the same inside ONE window: covered, then locked here before the signature — refused', async (t) => {
  const { A } = await twoWindows(t, { answers: [ALLOW_WINDOW] }, {});
  await sign(A);
  const covered = Buffer.from('a request the window covers');
  assert.equal(await A.gate.confirm(key, login, covered), true, 'the fixture: the window covered it');

  A.vaultKeys.lock();

  assert.equal(A.gate.stillAllowed(key, covered), false);
});

test('X15 nothing this suite logged carries key material', () => {
  // The last test of the file: every captured log, against every key the file loaded.
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
