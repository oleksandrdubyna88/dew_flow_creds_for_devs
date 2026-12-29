import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type SecondInput, secondRecordFor } from '../secondSave';
import type { SecondValues } from '../secondValues';

/**
 * S5 — the save gate: one test per row of the plan's state table, and the named one first.
 *
 * <p>The named test asserts the STORED state rather than the generator. "The random was never
 * called" proves a decoy was not drawn; it says nothing about whether the typed value was ALSO
 * written to the slot, which is the thing that would hand a reader of the vault the half to
 * subtract. So these read back what the save decided to store.</p>
 */

function input(over: Partial<SecondInput> = {}): SecondInput {
  return { typed: {}, cleared: [], ownWoven: [], stored: {}, ...over };
}


/* ── the rule the whole feature stands on ─────────────────────────────────────────────────── */

test('a woven field’s second value is never stored beside it', () => {
  const stored = secondRecordFor(input({
    ownWoven: ['password'],
    typed: { password2: 'the other password' },
  }));

  assert.deepEqual(stored, {}, 'it lives inside the woven string and nowhere else');
});

test('and the field NOT being woven in the same save keeps its second value', () => {
  // The companion that stops the rule above being implemented as "drop everything": one card can
  // have a woven CVV and an ordinary second PIN, and the save must tell them apart per field.
  const stored = secondRecordFor(input({
    ownWoven: ['cvv'],
    typed: { cvv2: '481', pin2: '9137' },
  }));

  assert.deepEqual(stored, { pin2: '9137' });
});

/* ── the state table, a row at a time ─────────────────────────────────────────────────────── */

test('an untouched box KEEPS what is stored — an unrelated edit loses nothing', () => {
  const held: SecondValues = { password2: 'typed last week', cvv2: '481' };

  assert.deepEqual(secondRecordFor(input({ stored: held })), held);
  assert.deepEqual(
    secondRecordFor(input({ stored: held, typed: { cvv2: '737' } })),
    { password2: 'typed last week', cvv2: '737' },
    'and a box somebody DID touch replaces just that one',
  );
});

test('weaving a field CONSUMES a value that was stored for it in the clear', () => {
  // Somebody stored a second PIN, then came back and wove the PIN with it. The stored copy must go:
  // leaving it is precisely the "half to subtract" this rule exists to prevent, and it would be the
  // worst version of the defect because the record would look untouched.
  const stored = secondRecordFor(input({
    ownWoven: ['pin'],
    stored: { pin2: '9137', cvv2: '481' },
    typed: { pin2: '9137' },
  }));

  assert.deepEqual(stored, { cvv2: '481' });
});
