import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paymentCardMarkup } from '../paymentViewCard';
import {
  copyTextFor,
  paymentCardFor,
  plainValues,
  readingFor,
  rowOf,
} from '../paymentViewMessages';
import { PaymentFields } from '../paymentFields';
import { SHUFFLE_CODES, shuffleTokens } from '../shuffle';
import { phraseColumns } from '../phraseLayout';
import { displayed } from '../rowFlip';

/**
 * The read-only payment card — the surface that had never existed, which is why six modules of this
 * feature had no caller and why the weave boxes had to be switched off.
 *
 * <p>The first test is the one that matters most and it is deliberately blunt: every value in the
 * record is a distinctive token, and NONE of them may appear anywhere in the generated HTML. That is
 * the rule this kind adds, and the reason it is worth a test rather than a comment is that it fails
 * silently — a page that leaks a CVV looks exactly like a page that does not.</p>
 */

/** A card whose every value is unmistakable, so a leak cannot hide behind a plausible string. */
const CARD: PaymentFields = {
  number: 'NUMBER-4111111111111111',
  expiry: 'EXPIRY-12/29',
  holder: 'HOLDER-A-PERSON',
  cvv: 'CVV-737',
  pin: 'PIN-4821',
  address: 'ADDRESS-SOMEWHERE',
  brand: 'BRAND-visa',
};

const random = (): number => 0.5;

test('no value from the record reaches the page — the rule this kind adds, on the read side', () => {
  const view = paymentCardFor('e1', 'card', CARD, random);

  const html = paymentCardMarkup(view);

  for (const value of Object.values(CARD)) {
    assert.ok(
      !html.includes(value as string),
      `the card rendered ${String(value)} into the page; every value must arrive by message`,
    );
  }
  // And the negative half: it did render the row, so the test above is not passing on an empty page.
  assert.ok(html.includes('id="pay_number"'), 'the row itself is there');
  assert.ok(html.includes('data-entity="e1"'), 'and it is stamped with the entry it belongs to');
});

test('plainValues withholds what must be asked for, and nothing else', () => {
  const woven: PaymentFields = { ...CARD, shuffledFields: ['number'] };

  const values = plainValues(woven, 'card');

  assert.equal(values.holder, 'HOLDER-A-PERSON');
  assert.equal(values.cvv, undefined, 'a CVV is asked for');
  assert.equal(values.pin, undefined, 'so is a PIN');
  assert.equal(values.number, undefined, 'and a woven value is never sent as if it were plain');
});

test('a woven card number is rebuilt under the right method and unreadable under none', () => {
  const original = '4111111111111111';
  const decoy = '4111222233334444';
  const code = SHUFFLE_CODES[3];
  const fields: PaymentFields = {
    number: shuffleTokens([...original], [...decoy], code).join(''),
    shuffledFields: ['number'],
  };

  const right = readingFor(fields, 'card', 'number', code);
  const wrong = readingFor(fields, 'card', 'number', SHUFFLE_CODES[4]);

  // `a` and `b` are the two ROWS, not the real value and the decoy. This test used to read
  // `copyTextFor(right, 'a') === original`, and it passed because the host put the person's value
  // in row one every time, under every correct method — the defect the row order removes. What is
  // asserted now is that a copy returns whatever was DRAWN into the row the button names.
  const asRead = displayed({ first: right!.real, second: right!.decoy }, 'as-read');
  const swapped = displayed({ first: right!.real, second: right!.decoy }, 'swapped');
  assert.equal(copyTextFor(asRead, 'a', 'number'), original, 'row a holds the real value under as-read');
  assert.equal(copyTextFor(asRead, 'b', 'number'), decoy, 'and row b holds the other reading');
  assert.equal(copyTextFor(swapped, 'a', 'number'), decoy, 'row a is whatever was drawn into row a');
  assert.equal(copyTextFor(swapped, 'b', 'number'), original, 'and row b likewise');
  // The property, not the value: a wrong method answers in the SAME shape as a right one. Anything
  // that could tell them apart here is the enumeration hint the whole design withholds.
  const wrongShown = displayed({ first: wrong!.real, second: wrong!.decoy }, 'as-read');
  assert.equal(rowOf(wrongShown, 'a').length, rowOf(asRead, 'a').length);
  assert.equal(rowOf(wrongShown, 'b').length, rowOf(asRead, 'b').length);
  assert.notEqual(copyTextFor(wrongShown, 'a', 'number'), original);
});

test('a phrase woven under the horizontal layout comes back as the ORIGINAL words', () => {
  // The round trip S4.5 was built for, now through the viewer's own path. A test that only checked
  // the two columns come back is exactly the test that missed this the first time.
  const real = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
  const second = ['zulu', 'yankee', 'xray', 'whiskey', 'victor', 'uniform'];
  const code = SHUFFLE_CODES[7];
  const columns = phraseColumns(real, second, 'horizontal');
  const fields: PaymentFields = {
    mixed: shuffleTokens(columns.first, columns.secondColumn, code),
    layout: 'horizontal',
    shuffledFields: ['mixed'],
  };

  const reading = readingFor(fields, 'phrase', 'mixed', code);
  const shown = displayed({ first: reading!.real, second: reading!.decoy }, 'as-read');

  assert.deepEqual(rowOf(shown, 'a'), real);
  assert.deepEqual(rowOf(shown, 'b'), second);
  assert.equal(copyTextFor(shown, 'a', 'mixed'), real.join(' '), 'the clipboard is the one join');
});
