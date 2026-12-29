import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHUFFLE_CODES, shuffleTokens } from '../shuffle';
import { phraseColumns } from '../phraseLayout';
import { reassemble } from '../phraseReassembly';
import { wordsOf } from '../wordlists';

/**
 * Reassembly that hints at nothing.
 *
 * <p>The trap the parent plan names: a "valid BIP-39" tick beside the result turns twelve methods into
 * one second of enumeration, for exactly the person this scheme defends against. So the property being
 * tested here is a NEGATIVE one — a correct method and a wrong one must produce answers identical in
 * FORM — and it is the requirement, not a nicety.</p>
 */

const REAL = wordsOf(
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
);
const DECOY = wordsOf(
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
);

function wovenUnder(code: (typeof SHUFFLE_CODES)[number], layout: 'vertical' | 'horizontal') {
  const columns = phraseColumns(REAL, DECOY, layout);
  return shuffleTokens(columns.first, columns.secondColumn, code);
}

test('the right method gives the phrase back, under either layout', () => {
  for (const layout of ['vertical', 'horizontal'] as const) {
    for (const code of SHUFFLE_CODES) {
      const reading = reassemble(wovenUnder(code, layout), code, layout);
      assert.deepEqual(reading.real, REAL, `${layout}/${code} did not give the phrase back`);
      assert.deepEqual(reading.decoy, DECOY);
    }
  }
});
