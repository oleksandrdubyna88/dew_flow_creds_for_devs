import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { KEY_ID } from './sshAgentWorld';
import { LONGER } from './sshAgentLongerRig';
import { lockRig } from './vaultLockRig';

/**
 * Every lock of the vault ends every SSH signing window (#197, E2.1).
 *
 * <p>The three roads to a lock — the idle timer, *Lock Vaults*, a corporate deactivation — all end in
 * `VaultKeys.lock()`, so the guarantee is stated at that one method on a REAL `VaultKeys`, and the manager is
 * the one `wireSshAgent` builds: the wiring itself is under test, not only the helper it calls. Both are loaded
 * into ONE module graph (the world's `also`), because `loadWithVscode` evicts the whole graph on every call
 * and two loads would hand each module its own copy of the other.</p>
 *
 * <p>What a window MEANS is `allowWindows.test.ts`; how the manager gates is `sshAgentManagerWindows.test.ts`.
 * What is only true here is that the lock reaches the agent, ends the windows and nothing else.</p>
 */

const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
const login = { kind: 'ssh-login', user: 'me', service: 'ssh-connection' };

/** A real `VaultKeys` and a real manager joined by `wireSshAgent`, with one key loaded and the gate in hand (`vaultLockRig.ts`). */
const rig = lockRig;

test('every lock ends the SSH windows: Lock Vaults and the idle timer, through VaultKeys.lock()', async () => {
  const { w, vaultKeys, gate } = await rig({ answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  await gate.confirm(key, login);
  assert.equal(await gate.confirm(key, login), true, 'the window covers the second signature');
  assert.equal(w.dialogs.length, 1, 'and it is covered without a dialog (the guard that a window was open)');

  vaultKeys.lock();
  await gate.confirm(key, login);

  assert.equal(w.dialogs.length, 2, 'the lock left the window open');
});

test('a silent signature is not presence', async () => {
  // I7: only a human answering counts. A signature a window covers is not the person being there.
  const { w, gate } = await rig({ answers: [ALLOW_WINDOW] });
  await gate.confirm(key, login);
  assert.equal(w.presence, 1, 'the answer was presence');

  assert.equal(await gate.confirm(key, login), true);

  assert.equal(w.presence, 1, 'a covered signature counted as presence');
});

/**
 * The login windows and the wiring (#197, E3.3): what `connectAgentToSettings` tells the manager, and what it does
 * when auto-lock is turned off. The manager's own rules are `sshAgentManagerLonger.test.ts`; these are about the
 * SEAM — a deleted assignment is a prompt that never offers the button, or a window that outlives its auto-lock.
 */
const gitSignature = { kind: 'sshsig', namespace: 'git' };
const FOUR = ['Allow once', 'Allow for 10 minutes', 'Allow longer…', 'Deny'];
const THREE = ['Allow once', 'Allow for 10 minutes', 'Deny'];

test('W1 setting idle auto-lock to 0 ends every login window, keeps the 10-minute ones, tells the person once and repaints the row', async () => {
  const { w, agent, gate, provider } = await rig({ answers: [LONGER, ALLOW_WINDOW] });
  w.pickAnswers.push('4 hours');
  await gate.confirm(key, login);
  await gate.confirm(key, gitSignature);
  assert.deepEqual(Object.keys(agent.windowsFor('a1', KEY_ID)).sort(), ['all', 'login'], 'the control: both windows are open');
  const repaints = provider.refreshes;

  w.changeSetting('autoLockMinutes', 0);

  assert.deepEqual(Object.keys(agent.windowsFor('a1', KEY_ID)), ['all'], 'only the 10-minute window is left');
  assert.deepEqual(w.infos, ['Idle auto-lock is off, so the login windows of 1 key were ended — a long window needs idle auto-lock to end it.']);
  assert.ok(provider.refreshes > repaints, 'the row was repainted');
  w.changeSetting('autoLockMinutes', 60);
  assert.deepEqual(Object.keys(agent.windowsFor('a1', KEY_ID)), ['all'], 'the login window was ENDED, not hidden: turning auto-lock back on does not bring it back');
  w.changeSetting('autoLockMinutes', 0);
  w.changeSetting('somethingElse', 1);
  assert.equal(w.infos.length, 1, 'with no login window open the person is told nothing, and an unrelated setting does nothing');
});

test('W2 wireSshAgent tells the manager whether the vault is locked, whether auto-lock is overdue and what it is set to', async (t) => {
  // Unlocked, auto-lock at its default (720), not overdue: the prompt offers the button.
  const open = await rig({ answers: [ALLOW_ONCE] });
  await open.gate.confirm(key, login);
  assert.deepEqual(open.w.buttons[0], FOUR, 'the control: wired, a login prompt offers Allow longer…');

  // Locked: the same prompt does not.
  const locked = await rig({ answers: [ALLOW_ONCE] });
  locked.vaultKeys.lock();
  await locked.gate.confirm(key, login);
  assert.deepEqual(locked.w.buttons[0], THREE, 'a locked vault offers no longer window');
  assert.ok(locked.w.dialogs[0].includes('Longer windows need the vault unlocked'), locked.w.dialogs[0]);

  // Auto-lock off in the settings: nor does this one.
  const off = await rig({ answers: [ALLOW_ONCE] });
  off.w.settings.autoLockMinutes = 0;
  await off.gate.confirm(key, login);
  assert.deepEqual(off.w.buttons[0], THREE, 'auto-lock 0 offers no longer window');

  // Overdue: a granted window is not honoured once the idle time has passed, whatever the timer has not yet done.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 21, 9, 0, 0) });
  const overdue = await rig({ answers: [LONGER, ALLOW_ONCE] });
  overdue.w.settings.autoLockMinutes = 60; // shorter than the 4-hour window, so what ends it below is the idle time, not its own end
  overdue.w.pickAnswers.push('4 hours');
  await overdue.gate.confirm(key, login);
  assert.equal(await overdue.gate.confirm(key, login), true);
  assert.equal(overdue.w.dialogs.length, 1, 'the control: the window covers while the vault was used a moment ago');

  t.mock.timers.tick(61 * 60_000);

  assert.deepEqual(overdue.agent.windowsFor('a1', KEY_ID), {}, 'overdue: the row hides the window');
  await overdue.gate.confirm(key, login);
  assert.equal(overdue.w.dialogs.length, 2, 'overdue: the login prompts although the idle timer has not locked yet');
});

test('W3 a login window granted on a vault that was never unlocked still has an auto-lock to end it', async () => {
  // `dueForAutoLock` is false while `lastActivity` is unset (a vault never unlocked would never lock). The click on
  // the prompt IS activity — through `onUserPresent` — and that is what gives the window its end.
  const { w, vaultKeys, gate } = await rig({ answers: [LONGER] });
  w.pickAnswers.push('4 hours');
  const later = Date.now() + 2 * 60 * 60_000;
  assert.equal(vaultKeys.dueForAutoLock(later, 60), false, 'the control: no activity yet, so nothing is due');

  await gate.confirm(key, login);

  assert.equal(vaultKeys.dueForAutoLock(later, 60), true, 'the pick counted as activity, so the vault is due for auto-lock');
});
