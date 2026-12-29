import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dehorizontalize,
  phraseColumns,
} from '../phraseLayout';

/**
 * Two columns, two layouts — and the arithmetic that decides which layouts exist.
 *
 * <p>The finding this file is built around: horizontal splits each phrase in half and pairs the
 * halves, so it needs an EVEN number of words. At 25 — standard Monero, and squarely inside the 6–50
 * range — that gives 13 and 12, one column of 26 tokens against one of 24, and the weave refuses. The
 * save then dies at the last step with the whole form already filled in.</p>
 *
 * <p>So these tests assert the OFFER, not only the refusal. A refusal after a form is filled is the
 * failure being prevented; a test that only checks the refusal would pass on the broken design.</p>
 */

const words = (n: number): readonly string[] => Array.from({ length: n }, (_, i) => `w${i}`);

test('the horizontal layout pairs the halves, and both columns come out equal', () => {
  const real = words(12);
  const second = words(12).map((w) => `${w}b`);

  const columns = phraseColumns(real, second, 'horizontal');

  assert.equal(columns.first.length, 12, 'first halves of both');
  assert.equal(columns.secondColumn.length, 12, 'second halves of both');
  assert.deepEqual(columns.first.slice(0, 6), real.slice(0, 6));
  assert.deepEqual(columns.first.slice(6), second.slice(0, 6));
});

test('the split and its inverse read the SAME halving, at every even length', () => {
  // A split that disagrees with its own inverse destroys the value silently: the original is nowhere,
  // so nobody could ever notice. Checked across lengths rather than at one.
  for (const length of [2, 4, 6, 8, 12, 24, 50]) {
    const real = Array.from({ length }, (_, i) => `r${i}`);
    const decoy = Array.from({ length }, (_, i) => `d${i}`);

    const columns = phraseColumns(real, decoy, 'horizontal');
    const undone = dehorizontalize(columns.first, columns.secondColumn, 'horizontal');

    assert.deepEqual(undone.real, real, `length ${length}`);
    assert.deepEqual(undone.decoy, decoy, `length ${length}`);
  }
});
