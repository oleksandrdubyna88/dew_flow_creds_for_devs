import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LockState } from '../lockState';

/**
 * What "locked" is allowed to mean.
 *
 * The bug this exists for: pressing *Lock Vaults* cleared the cached master key and
 * nothing else, so the next automatic sync — five minutes later by default — silently
 * re-opened the vault using the Sync PIN saved in the OS keychain. The button said the
 * next sync "will ask for the PIN or a key touch". It did not ask. It just used it.
 *
 * So locking has to do more than forget: it has to REFUSE the stored secret until a
 * person says otherwise.
 */

const MINUTE = 60_000;

test('auto-lock waits for the idle window and then fires', () => {
  const state = new LockState();
  state.noteUnlocked(0);

  assert.equal(state.dueForAutoLock(59 * MINUTE, 60), false);
  assert.equal(state.dueForAutoLock(60 * MINUTE, 60), true);
});

test('BACKGROUND sync does not postpone auto-lock', () => {
  // The defect this pins: auto-lock measured "time since the vault key was last used",
  // and auto-sync uses it every five minutes. With auto-sync on, the window never
  // elapsed and auto-lock silently never fired — two features cancelling each other.
  const state = new LockState();
  state.noteUnlocked(0);

  for (let t = 5 * MINUTE; t <= 90 * MINUTE; t += 5 * MINUTE) {
    state.noteBackgroundUnlock(t);
  }

  assert.equal(
    state.dueForAutoLock(61 * MINUTE, 60),
    true,
    'idle means the PERSON has been idle, not that nothing has run',
  );
});

test('a LOCKED vault refuses the secret already on this machine, even to a person', () => {
  // The hole this closes: Lock is for an unattended machine, and Unlock asked for
  // nothing. The stored Sync PIN opened the vault before the security-key branch was
  // ever reached, so anyone who walked up and clicked Unlock was in — and the vault
  // reported itself "unlocked" without a single gesture.
  const state = new LockState();

  assert.equal(state.requiresPresence(), false);

  state.lock();
  assert.equal(state.requiresPresence(), true);
  // The silent rule still holds too: neither kind of caller gets a free pass.
  assert.equal(state.allowsSilentUnlock(), false);
});
