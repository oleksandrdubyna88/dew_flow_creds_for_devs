import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PaymentFields,
  parsePaymentFields,
  serializePaymentFields,
} from '../paymentFields';

test('a round trip preserves every key the record can hold', () => {
  const full: PaymentFields = {
    number: '4111111111111111',
    expiry: '12/29',
    holder: 'A Person',
    cvv: '123',
    pin: '4321',
    address: '1 Somewhere',
    phone: '+100000000',
    country: 'PL',
    brand: 'visa',
    beneficiary: 'A Person',
    bank: 'A Bank',
    iban: 'PL61109010140000071219812874',
    accountNumber: '123456789',
    swift: 'AAAAPLPX',
    intermediary: 'Another Bank',
    bankAddress: '2 Elsewhere',
    wordlistFirst: 'bip39-en',
    wordlistSecond: 'bip39-en',
    layout: 'vertical',
    ownWords: true,
    mixed: ['alpha', 'mike', 'bravo', 'november'],
    shuffledFields: ['cvv', 'pin'],
  };
  assert.deepEqual(parsePaymentFields(serializePaymentFields(full)), full);
});
