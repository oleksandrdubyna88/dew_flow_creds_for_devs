import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unweaveSecret, weaveSecret } from '../wovenSecret';
import { SHUFFLE_CODES } from '../shuffle';

/**
 * Weaving one secret string — the password's half of what `paymentWeaving` does for a record.
 *
 * <p>The round trip is the test that matters: a value that cannot be read back under the method it
 * was written with is a password nobody can recover, and there is no second copy anywhere.</p>
 */

function pinnedRandom(): () => number {
  let seed = 20260903;
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

test('a password comes back under the method it was woven with — every method, every time', () => {
  const random = pinnedRandom();
  const password = 'aB3$xY9!qW';

  for (const code of SHUFFLE_CODES) {
    const stored = weaveSecret(password, code, random);
    const reading = unweaveSecret(stored, code);

    assert.ok(reading !== undefined, `${code} produced something unreadable`);
    assert.ok(
      reading.first === password || reading.second === password,
      `${code} lost the password: got "${reading.first}" and "${reading.second}"`,
    );
  }
});
