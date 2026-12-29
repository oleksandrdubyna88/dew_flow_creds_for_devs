import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pinFeedback,
  validatePin,
} from '../pinPolicy';

/**
 * PIN strength. This PIN is not an online password: it wraps ciphertext that
 * deliberately sits where other people can read it — a NAS folder, a vault
 * server, a colleague's share inbox. The attacker who matters already holds the
 * file and guesses offline, unthrottled, so NIST 800-63B's rate-limited-login
 * floor is the wrong yardstick.
 *
 * Measured cost at the shipped scrypt parameters (N=2^17, r=8, p=1): an
 * all-digit eight-character PIN is 10^8 guesses, which a single modern GPU
 * works through in tens of hours. A share PIN is worse than the vault's,
 * because on the server transport the other half of the passphrase is the
 * recipient's EMAIL — public, and often guessable from a name.
 *
 * So the floor rejects only what is demonstrably weak and leaves everything
 * else to the advisory estimate, per the decision recorded in the plan: a floor
 * high enough to matter is high enough that people write PINs on monitors.
 */

test('empty and short PINs are rejected, long ones accepted', () => {
  assert.match(validatePin('') ?? '', /must not be empty/);
  assert.match(validatePin('123') ?? '', /at least/);
  assert.equal(validatePin('correct horse battery'), undefined);
});

test('an all-digit PIN is rejected below twelve characters', () => {
  // 10^8 offline guesses. The length floor alone accepted this.
  assert.match(validatePin('12345678') ?? '', /digits/);
  assert.match(validatePin('19850214') ?? '', /digits/);
  assert.equal(validatePin('123456789012'), undefined, 'twelve digits is 10^12 — allowed');
});

// eslint-disable-next-line complexity
test('the obvious passwords are rejected by name, case and leetspeak included', () => {
  assert.match(validatePin('password') ?? '', /too common/);
  assert.match(validatePin('PASSWORD') ?? '', /too common/);
  assert.match(validatePin('qwertyuiop') ?? '', /too common/);
  assert.match(validatePin('letmein!') ?? '', /too common/);
});

test('the vault scope is the default: a caller that names no scope still refuses 1234', () => {
  const feedback = pinFeedback('1234', 'choosing');
  assert.equal(feedback?.kind, 'error');
  assert.match(feedback?.message ?? '', /at least 8/);
  assert.deepEqual(pinFeedback('1234', 'choosing', 'vault'), feedback, 'and naming it changes nothing');
});

// ---------------------------------------------------------------------------
// The floor counts what a PERSON typed. `value.length` is UTF-16 code units, so one flag emoji
// is four of them and cleared the entry floor by itself; a woman-technologist is seven and
// cleared the VAULT's floor of eight with one keypress. The automated reviewer on PR #78 found
// the entry half (CWE-521); the vault half is the same defect against the stricter floor.
//
// It applies when a PIN is being CHOSEN and never when one is being TYPED BACK. An entry PIN is
// stored nowhere and has no recovery, so refusing a PIN somebody already set is not a stricter
// policy — it is a shredder.
// ---------------------------------------------------------------------------

/** One character each: a regional-indicator pair, and a ZWJ sequence of two emoji plus a joiner. */
const FLAG = '\u{1F1FA}\u{1F1F8}';

test('a PIN already set is never refused at the box that unlocks it', () => {
  // `entryPinGate` blocks Enter on a refusal, and the value it guards has no recovery at all.
  // Someone who set a one-emoji PIN before this rule existed must still be able to type it back.
  assert.equal(pinFeedback(FLAG, 'entering', 'entry'), undefined);
  assert.equal(pinFeedback(FLAG + FLAG, 'entering'), undefined, 'the vault box too');
  assert.match(pinFeedback('ab', 'entering', 'entry')?.message ?? '', /at least 4/, 'and a typo is still caught');
});
