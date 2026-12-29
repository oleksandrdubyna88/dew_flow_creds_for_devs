import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_INPUT_IDS, cardFieldsFrom, cardInputsFrom } from '../cardFormFields';

test('a filled form becomes the record, under the record’s own names', () => {
  const fields = cardFieldsFrom({
    cardNumber: '4111 1111 1111 1111',
    cardExpiry: '12/29',
    cardHolder: 'A Person',
    cardCvv: '123',
    cardPin: '4321',
    cardAddressLine1: '1 Somewhere Road',
    cardPhone: '+31 6 1234 5678',
    cardCountry: 'NL',
  });

  assert.deepEqual(fields, {
    // Digits, though the box was typed with spaces: grouping is presentation and the record keeps
    // what can be woven. A stored space would be permuted in among the digits by shuffleTokens and
    // the original could never be rebuilt. See cardNumberFormat.ts.
    number: '4111111111111111',
    expiry: '12/29',
    holder: 'A Person',
    cvv: '123',
    pin: '4321',
    addressLine1: '1 Somewhere Road',
    // Derived from the cells, in the country's own order — the block a courier reads. Every seam
    // that already carried a billing address goes on seeing this one field.
    address: '1 Somewhere Road\nNL',
    phone: '+31 6 1234 5678',
    country: 'NL',
  });
});

test('the two directions agree — what the form writes, the form can be given back', () => {
  const typed = {
    cardNumber: '4111111111111111',
    cardExpiry: '12/29',
    cardHolder: 'A Person',
    cardCvv: '123',
    cardPin: '4321',
    cardAddressLine1: 'Somewhere',
    cardPhone: '+1 555',
    cardCountry: 'US',
  };

  const back = cardInputsFrom(cardFieldsFrom(typed));

  for (const [id, value] of Object.entries(typed)) {
    // The number is the ONE field whose displayed form differs from its stored form: it goes back
    // to the box in the groups the card is printed in, and `cardFieldsFrom` strips them again. So
    // the round trip is asserted where it is actually required to hold — on the RECORD.
    const expected = id === 'cardNumber' ? '4111 1111 1111 1111' : value;
    assert.equal(back[id], expected, `${id} did not survive the round trip`);
  }
  assert.deepEqual(
    cardFieldsFrom(back),
    cardFieldsFrom(typed),
    'form -> record -> form -> record is stable, which is what "the two directions agree" means',
  );
  // Every id is answered, card and bank alike, because one record holds both forms and the boxes
  // that are not on screen have to be blanked rather than left as they were — plus the payment
  // system, which is a CHOICE offered as a list rather than a typed box, and has to come back so a
  // card corrected once stays corrected.
  assert.equal(Object.keys(back).length, CARD_INPUT_IDS.length + 1);
  assert.equal(back.cardBrand, '', 'nothing was chosen and nothing was detectable from the record');
});
