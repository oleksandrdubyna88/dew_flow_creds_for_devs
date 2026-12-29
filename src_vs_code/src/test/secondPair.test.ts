import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weaveSecret, unweaveSecret } from '../wovenSecret';
import { SHUFFLE_CODES } from '../shuffle';

/**
 * The two choke points, where a typed second value replaces the decoy.
 *
 * <p>The assertion that matters is not that the pair round-trips — it is that the decoy generator is
 * NEVER REACHED. `phraseForm.test.ts` already proves it for the phrase with a random source that
 * throws; these do the same for the other two, because "we did not call it" is a claim only a
 * throwing random can settle.</p>
 */
test('a typed second password is woven as it is, and no decoy is drawn at all', () => {
  const explode = (): number => {
    throw new Error('a decoy was drawn for a second value that was typed');
  };

  const stored = weaveSecret('hunter2!', SHUFFLE_CODES[3], explode, 'Passw0rd');

  const back = unweaveSecret(stored, SHUFFLE_CODES[3]);
  assert.equal(back?.first, 'hunter2!', 'the password comes back');
  assert.equal(back?.second, 'Passw0rd', 'and so does the value the person typed');
});
