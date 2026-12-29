import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwovenWarning, wovenSave } from '../wovenPasswordSave';
import { unweaveSecret } from '../wovenSecret';
import { SHUFFLE_CODES } from '../shuffle';

/**
 * The four states a save meets: typed or not, marked or not, already woven or not, and a method
 * that may be nonsense because it came off a page message.
 */

function pinnedRandom(): () => number {
  let seed = 20260903;
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

/* ── the person's OWN second half (#52) ───────────────────────────────────────────────────── */

test('a typed second half is woven in, and BOTH values come back under the method', () => {
  // The whole point of #52: not "a value and a decoy" but "two values of mine". Both halves of the
  // reading are real, which is what "seed 1, seed 2" asks for.
  const saved = wovenSave('hunter2x', true, SHUFFLE_CODES[3], false, pinnedRandom(), {
    own: true,
    typed: 'flyfish7',
  });

  assert.equal(saved.woven, true);
  assert.equal(saved.refusal, '');
  const reading = unweaveSecret(saved.value, SHUFFLE_CODES[3]);
  assert.deepEqual(
    [reading?.first, reading?.second].sort(),
    ['flyfish7', 'hunter2x'],
    'the pair, and nothing says which row is which',
  );
});

/* ── owner decision 4: a pair that cannot pair is REFUSED, never put as a question ─────────── */


test('the question never speaks for the pair: it cannot even be told about one', () => {
  // `unwovenWarning` lost its second-half parameter, so it can only be about the password and the
  // method. What it still asks is unchanged — pinned so the split did not drop a question.
  assert.match(String(unwovenWarning('a', true, SHUFFLE_CODES[0], false)), /cannot be woven[\s\S]*in the clear\?/);
  assert.match(String(unwovenWarning('hunter2x', true, 'f99', false)), /No weaving method/);
  assert.equal(unwovenWarning('hunter2x', true, SHUFFLE_CODES[0], false), undefined);
});
