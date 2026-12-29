import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wordlistOf, wordsOf } from '../wordlists';
import { generateDecoyPhrase } from '../decoyPhrase';


/** The same words, two of them swapped: every word is real, and the checksum no longer holds. */
const REORDERED = wordsOf(
  'legal winner thank year wave sausage worth useful legal winner yellow thank',
);


/**
 * A source that always draws exactly the phrase it is hiding.
 *
 * <p>No test seam in the production code: this drives the real generator into the one state it cannot
 * accept — every candidate equals the original — which is what the bound exists for. Written this way
 * after the first version added a `mustDiffer` flag to the module itself, which is a hatch that would
 * have outlived the test.</p>
 */
function alwaysDraws(words: readonly string[]): () => number {
  const list = wordlistOf('bip39-en');
  const draws = words.map((word) => list.indexOf(word) / list.length + 1e-9);
  let at = 0;
  return () => draws[at++ % draws.length];
}

test('the refusal says what could not be done, without quoting the phrase', () => {
  try {
    generateDecoyPhrase({ words: REORDERED, from: 'bip39-en', to: 'bip39-en' }, alwaysDraws(REORDERED));
    assert.fail('it should have refused');
  } catch (error) {
    const message = (error as Error).message;
    assert.match(message, /decoy/i);
    for (const word of REORDERED) {
      assert.ok(!message.includes(word), `the phrase leaked into the refusal: ${word}`);
    }
  }
});
