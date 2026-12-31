import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { evictAndLock } from '../corpBindingWiring';
import { lockStampFile } from '../lockSignal';
import { makeLockNow } from '../lockNow';
import { KEY_ID, unanswered } from './sshAgentWorld';
import { ACCOUNT } from './vaultKeysWorld';
import { LockRig, afterTheCover, lockRig } from './vaultLockRig';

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
 * show: two real processes (the socket, `ssh-keygen`) — that is section 14 of `scripts/ssh-agent-itest.cjs`; two real
 * extension hosts — that is the owner's hand check.</p>
 */

const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
const login = { kind: 'ssh-login', user: 'me', service: 'ssh-connection' };

const ENDED_ELSEWHERE = 'every signing window ended: the vaults were locked in another VS Code window';
const NOTICE_ONE_KEY = 'The vault was locked in another VS Code window, so the signing windows of 1 key in this window were ended.';
const CROSSED_NOTICE = 'The vault was locked, here or in another VS Code window, while you were choosing — this signature was allowed once; no window was opened.';

type WorldOptions = Parameters<typeof lockRig>[0];

/** Two windows of one profile: B is handed A's storage folder. Both are closed when the test ends. */
async function twoWindows(
  t: { after(fn: () => void): void },
  a: WorldOptions,
  b: WorldOptions,
  /** The profile's storage folder, when the test prepared it; otherwise A makes a new one. */
  storageRoot?: string,
): Promise<{ A: LockRig; B: LockRig }> {
  const A = await lockRig(a, undefined, storageRoot);
  const B = await lockRig(b, undefined, A.storageRoot);
  t.after(() => [A, B].forEach(close));
  return { A, B };
}

/** The gate's yes to one login request, as the server would hold it until the last check; the test fails when the gate says no. */
async function approved(r: LockRig, why: string, data: Buffer = Buffer.from('bytes a client wants signed')): Promise<object> {
  const approval = await r.gate.approval(key, login, data);
  assert.ok(approval !== undefined, why);
  return approval;
}


/** Close a window as VS Code does: everything it registered is disposed (twice is harmless). */
function close(r: LockRig): void {
  r.context.subscriptions.forEach((one) => one.dispose());
}

/**
 * One signing request as the REAL server runs it (`SshAgentServer.confirmAndSign`): the gate, then — in the step of the
 * signature — the gate's last word about the approval it gave. `true` is "a signature would be made".
 */
async function sign(r: LockRig, purpose: unknown = login): Promise<boolean> {
  const approval = await r.gate.approval(key, purpose, Buffer.from('bytes a client wants signed'));
  return approval !== undefined && r.gate.stillAllowed(key, approval);
}

/** Wait until the window shows its n-th prompt: a lock "while the prompt is open" must come after the prompt took its ticket. */
async function shown(r: LockRig, dialogs: number): Promise<void> {
  for (let i = 0; i < 200 && r.w.dialogs.length < dialogs; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(r.w.dialogs.length, dialogs, 'the prompt was not shown');
}

const endedNotices = (r: LockRig): string[] => r.w.infos.filter((text) => text.startsWith('The vault was locked in another VS Code window'));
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
  ['a corporate deactivation (evictAndLock)', (r: LockRig): void => evictAndLock(r.vaultKeys, { add: () => true })(ACCOUNT)],
] as const) {
  test(`X5 every road to a lock in A ends B's window: ${road}`, async (t) => {
    const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, ALLOW_ONCE] });
    await sign(B);

    lock(A);
    await sign(B);

    assert.equal(B.w.dialogs.length, 2, `${road} in A left B's window open`);
  });
}

// ---- X11: a publish that fails must not leave B signing (the security review, 2026-12-06) -------------------------------

const POSIX_OWNER = { skip: process.platform === 'win32' || process.getuid?.() === 0 };

/** The stamp's folder takes no change from here to the end of the test: no draft can be made, nothing renamed or removed. */
function folderTakesNoChange(t: { after(fn: () => void): void }, storageRoot: string): void {
  const folder = path.dirname(lockStampFile(storageRoot));
  fs.mkdirSync(folder, { recursive: true });
  fs.chmodSync(lockStampFile(storageRoot), 0o400); // nor can it be written over in place
  fs.chmodSync(folder, 0o500);
  t.after(() => fs.chmodSync(folder, 0o700));
}

test('X11c NO step works (nothing can be written, written over or removed): A\'s own windows end, and A shows an ERROR that the other windows may still sign', POSIX_OWNER, async (t) => {
  const { A, B } = await twoWindows(t, { answers: [ALLOW_WINDOW, ALLOW_ONCE] }, { answers: [ALLOW_WINDOW] });
  folderTakesNoChange(t, A.storageRoot);
  await sign(A);
  await sign(B);

  A.vaultKeys.lock();
  await sign(A);

  assert.equal(A.w.dialogs.length, 2, 'a publish that failed left A\'s own window open');
  assert.equal(A.w.errors.length, 1, JSON.stringify(A.w.errors));
  assert.match(
    A.w.errors[0],
    /^The vaults are locked in this VS Code window, but the other VS Code windows could NOT be told \(a new stamp: .*EACCES.*; removing the stamp: .*EACCES.*\)\. Vaults, Remote Bridges and SSH signing windows open in them stay open: lock the vaults in each of them, or close them\.$/,
  );
  assert.deepEqual(A.w.warnings, [], 'an error, not a warning beside it');
  assert.ok(A.w.logs.some((line) => line.startsWith('others-not-locked: ')), JSON.stringify(A.w.logs));
  // What the error is about, shown and not hidden: with nothing published, B has nothing to hear.
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'B heard a lock that was never published');
});

test('X12 B cannot read the stamp: it keeps no window, says so once per episode, and a repaint starts no second repaint', async (t) => {
  const { B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, ALLOW_WINDOW, ALLOW_ONCE, ALLOW_WINDOW] });
  await sign(B);
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 1, 'the control: the window covers');
  const stamp = lockStampFile(B.storageRoot);
  fs.renameSync(stamp, `${stamp}.aside`);
  fs.mkdirSync(stamp); // a FOLDER where the stamp should be: a read fails with something other than "no such file"

  await sign(B);
  assert.equal(B.w.dialogs.length, 2, 'nothing is known about the other windows, yet B signed without asking');
  const agentSays = (): string[] => B.w.warnings.filter((text) => text.includes('SSH signing window'));
  assert.equal(agentSays().length, 1, JSON.stringify(B.w.warnings));
  assert.equal(B.vaultKeys.isLocked(), true, 'and the vaults of B are locked: it cannot know whether another window locked them (#464)');
  assert.match(agentSays()[0], /^CredsForDevs cannot read whether the vault was locked in another VS Code window \(.+\): until it can, no SSH signing window stays open in this window — every signature asks\.$/);
  assert.ok(B.w.logs.some((line) => line.endsWith('every signing window ended: whether the vault was locked in another VS Code window cannot be read')), JSON.stringify(B.w.logs));

  await sign(B);
  assert.equal(B.w.dialogs.length, 3, 'the window granted while the stamp could not be read was used');
  assert.equal(agentSays().length, 1, 'one episode is said once');
  const before = B.provider.refreshes;
  B.agent.windowsFor('a1', KEY_ID);
  B.agent.windowsFor('a1', KEY_ID);
  assert.equal(B.provider.refreshes, before, 'painting the row started another repaint');

  fs.rmdirSync(stamp);
  fs.renameSync(`${stamp}.aside`, stamp);
  await sign(B);
  assert.equal(await sign(B), true);
  assert.equal(B.w.dialogs.length, 4, 'the stamp reads again, so a window is kept again');
});

/**
 * Run `between` at B's next look — before the look reads the stamp, or after it did. Only for a B with NO window open:
 * with one open the 2 s look timer looks too, and could be "the next look" (then `afterTheCover` of the rig).
 */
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

test('X17 a request a window in B covered is refused its signature when A\'s lock completes after B\'s first look', async (t) => {
  const modal = unanswered();
  const { A, B } = await twoWindows(t, {}, { answers: [ALLOW_WINDOW, modal.answer] });
  await sign(B);
  const lock = afterTheCover(B, () => A.vaultKeys.lock());
  B.agent.lockedElsewhere(); // the 2 s look timer, ticking between the hook and the request

  const covered = await approved(B, 'the fixture: the window covered it — its look came before the lock');
  assert.equal(lock.ran(), true, 'the fixture: A locked right after B\'s window covered the request');
  assert.equal(B.w.dialogs.length, 1, 'and nobody was asked');

  assert.equal(B.gate.stillAllowed(key, covered), false, 'the vault was locked in A before the signature, and B would still sign');
  assert.ok(B.w.logs.some((line) => line.endsWith(ENDED_ELSEWHERE)), JSON.stringify(B.w.logs));

  // A request a PERSON allowed across a lock keeps its one signature (#197 O3): it was never a window's.
  const pending = approved(B, 'the person allowed it');
  await shown(B, 2);
  A.vaultKeys.lock();
  modal.clickLate(ALLOW_ONCE);
  assert.equal(B.gate.stillAllowed(key, await pending), true, 'an answer by a person was refused its one signature');
});

test('X18 the same inside ONE window: covered, then locked here before the signature — refused', async (t) => {
  const { A } = await twoWindows(t, { answers: [ALLOW_WINDOW] }, {});
  await sign(A);
  const covered = await approved(A, 'the fixture: the window covered it');

  A.vaultKeys.lock();

  assert.equal(A.gate.stillAllowed(key, covered), false);
});
