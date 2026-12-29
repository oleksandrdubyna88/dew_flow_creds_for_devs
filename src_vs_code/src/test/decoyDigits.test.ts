import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DecoySpec, generateDecoy } from '../decoyDigits';

/**
 * A decoy that does not look like the thing it hides is not a decoy.
 *
 * <p>The hardest correctness story in the plan, and the one whose failure is <b>silent</b>. Weaving a
 * card number with a decoy half only helps if a reader cannot tell which half is which — so a decoy
 * card number has to pass Luhn and carry a BIN of the same system, and a decoy IBAN has to converge
 * mod-97 with the same country code. A decoy that is "just digits" separates the two halves at a
 * glance, and the person is left believing they have protection they do not have.</p>
 *
 * <p>The inverse matters just as much. An <b>internal account number</b> gets a decoy of the same
 * length and alphabet and <b>nothing more</b> — no country code, no checksum. Giving it standard
 * structure beside a non-standard real value separates the halves just as surely, in the other
 * direction.</p>
 */

/** A deterministic source: hands back the numbers it was given, then repeats the last one. */
function scripted(...draws: number[]): () => number {
  let at = 0;
  return () => draws[Math.min(at++, draws.length - 1)];
}


const CVV: DecoySpec = { kind: 'digits', original: '123' };

test('THE COLLISION GUARD: a draw equal to the original is discarded and redrawn', () => {
  // One in a thousand at a CVV, and not theoretical. In that state the "decoy" IS the real CVV, the
  // record shows it twice, and the person never finds out. The guard lives next to the generator so
  // one implementation covers every field kind, rather than being remembered once per kind.
  //
  // The scripted source yields the original first and something else second.
  const draws = drawsProducing('123', '456');
  const decoy = generateDecoy(CVV, scripted(...draws));

  assert.notEqual(decoy, '123', 'the generator handed back the original');
  assert.equal(decoy, '456');
});

/** The unit-interval draws that make the digit generator produce these two values, in order. */
function drawsProducing(first: string, second: string): number[] {
  return [...first, ...second].map((digit) => Number(digit) / 10 + 0.001);
}
