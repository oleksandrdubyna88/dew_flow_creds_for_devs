import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeLockNow } from '../lockNow';

/**
 * `lockNow` — the one function the idle timer and *Lock Vaults* both go through (#197, E2.1 review).
 *
 * <p>Plain fakes that record the order of what happened: the guarantee is that a lock really calls
 * `vaultKeys.lock()` (everything that ends on a lock — the SSH windows, the cached master key, the open forms — hangs on
 * that one call), and that the person is told how many forms it closed, counted before the lock because the lock
 * closes them. The repaint hangs on the lock event (`repaintOnLock`), so it follows every lock, this one too.</p>
 */

function rig(closedForms = 0, othersTold = true): { calls: string[]; messages: string[]; lockNow: (notice: string) => void } {
  const calls: string[] = [];
  const messages: string[] = [];
  const lockNow = makeLockNow({
    vaultKeys: {
      lock: () => {
        calls.push('lock');
        return othersTold;
      },
    },
    openForms: () => {
      calls.push('openForms');
      return closedForms;
    },
    say: (message) => {
      calls.push('say');
      messages.push(message);
    },
  });
  return { calls, messages, lockNow };
}

test('lockNow counts the open forms, then locks the vaults, then says so', () => {
  const { calls, lockNow } = rig();

  lockNow('Vaults locked.');

  assert.deepEqual(calls, ['openForms', 'lock', 'say'], 'a lock left a step out or did them in another order (the count must come before the lock event closes the forms)');
});

test('a lock that the other windows could not be told does not claim that they are locked', () => {
  const { messages, lockNow } = rig(0, false);

  lockNow('Vaults locked in every VS Code window of this computer.');

  assert.equal(messages.length, 1);
  assert.doesNotMatch(messages[0], /every VS Code window/);
});
