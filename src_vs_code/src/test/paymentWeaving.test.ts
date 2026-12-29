import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unshuffleTokens } from '../shuffle';
import { PaymentFields } from '../paymentFields';
import { weavePaymentFields } from '../paymentWeaving';


/** A source that walks a fixed cycle, so a decoy differs from the original without being random. */
function cycling(): () => number {
  let at = 0;
  return () => ((at++ % 9) + 1) / 10;
}

const CARD: PaymentFields = {
  number: '4111111111111111',
  cvv: '123',
  pin: '4321',
  holder: 'A Person',
};

test('the woven value unweaves back to the original — with the code, and only with it', () => {
  const woven = weavePaymentFields(CARD, ['cvv'], { cvv: 'f3' }, cycling());
  const halves = unshuffleTokens([...(woven.cvv ?? '')], 'f3');

  assert.equal(halves.first.join(''), '123', 'the right code gives the value back');
  assert.notEqual(unshuffleTokens([...(woven.cvv ?? '')], 'f1').first.join(''), '123', 'the wrong one does not');
});

test('an already-woven record is not woven a second time', () => {
  // The destruction S3.4 refuses at the form; asserted here too, because the form is not the only
  // caller a record can reach and this is where the damage would actually be done.
  const once = weavePaymentFields(CARD, ['cvv'], { cvv: 'f1' }, cycling());
  const twice = weavePaymentFields(once, ['cvv'], { cvv: 'f1' }, cycling());

  assert.equal(twice.cvv, once.cvv, 'the second pass left it alone');
});
