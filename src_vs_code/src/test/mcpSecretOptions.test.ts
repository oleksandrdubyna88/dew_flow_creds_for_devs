import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  readSecretOptions,
} from '../mcpSecretOptions';
import { DEFAULT_PASSWORD, generatePassword } from '../secretGenerator';

/**
 * What an agent may say about a secret the window is going to make.
 *
 * <p>The dangerous one first. `generatePassword` answers with an EMPTY STRING when no character
 * class is selected — a vault would then hold "" as though it were a password, and the entry
 * would look exactly like a working one until somebody used it. Every other test here is about
 * a wasted round trip; this one is about a silent hole.</p>
 */

test('a password with no character sets is refused, not drawn', () => {
  // The proof that the refusal is needed, from the generator itself.
  const empty = generatePassword({ ...DEFAULT_PASSWORD, lower: false, upper: false, digits: false, symbols: false });
  assert.equal(empty.value, '', 'the generator answers with an empty secret, which is why this is refused above it');

  const read = readSecretOptions({
    secretKind: 'password',
    lower: false,
    upper: false,
    digits: false,
    symbols: false,
  });

  assert.equal(read.ok, false);
  assert.match(read.ok === false ? read.message : '', /at least one character set/);
});

test('a length outside the range is refused with the range in the sentence', () => {
  for (const length of [0, 1, MIN_PASSWORD_LENGTH - 1, MAX_PASSWORD_LENGTH + 1, 100000]) {
    const read = readSecretOptions({ secretKind: 'password', length });
    assert.equal(read.ok, false, `${length} was accepted`);
    assert.match(read.ok === false ? read.message : '', /8–128 characters/);
  }
});

