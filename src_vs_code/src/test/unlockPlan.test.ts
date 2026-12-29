import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unlockPlan } from '../unlockPlan';

/**
 * WHO decides how a wrapped vault opens. The cascade lived inline in vaultKeys and broke
 * three times (silent reopen after Lock, one salt for all credentials, version-number
 * routing); this is it, extracted, with the one thing it never had: when a human is
 * about to be prompted anyway and both ways in exist, the human chooses.
 */

const base = {
  interactive: true,
  needsGesture: false,
  hasStoredPin: false,
  hasPinWrap: true,
  hasKeyWrap: true,
  hasRecoveryWrap: false,
};

test('a stored PIN opens silently — no prompt, no picker, nothing changed for sync', () => {
  assert.deepEqual(unlockPlan({ ...base, hasStoredPin: true }), { kind: 'silentPin' });
  // Background callers keep the same silent path.
  assert.deepEqual(
    unlockPlan({ ...base, hasStoredPin: true, interactive: false }),
    { kind: 'silentPin' },
  );
});

test('a background caller with no silent path is refused, never prompted', () => {
  assert.deepEqual(unlockPlan({ ...base, interactive: false }), { kind: 'refuse' });
  assert.deepEqual(
    unlockPlan({ ...base, interactive: false, hasStoredPin: true, needsGesture: true }),
    { kind: 'refuse' },
  );
});
