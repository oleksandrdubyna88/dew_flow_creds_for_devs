import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PaymentFields } from '../paymentFields';
import { validatePayment } from '../paymentValidation';

const CARD_TYPO = '4111111111111112';

function warningsFor(fields: PaymentFields, mixed: readonly string[] = []) {
  return validatePayment(fields, mixed);
}

test('the SAME card is a CONFIRM when it is marked to be mixed', () => {
  // Remove this distinction and the test above still passes — which is why it is asserted as a pair.
  const [warning] = warningsFor({ number: CARD_TYPO }, ['number']);

  assert.equal(warning.severity, 'confirm');
  assert.match(warning.text, /woven|mixed|no way back|cannot be checked/i, 'and it says WHY it is different');
});
