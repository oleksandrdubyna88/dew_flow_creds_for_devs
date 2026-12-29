import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serializeSecondValues, type SecondValues } from '../secondValues';
import { withheldNoteFor } from '../shareWithheld';
import { loadWithVscode } from './vscodeStub';

/**
 * S7 — what a share sends, asserted at the BOUNDARY rather than at an allowlist.
 *
 * <p>The distinction is the whole point of the story. A unit test over a list of permitted fields
 * passes for a payload a generic serializer picked the slot up into; this builds a REAL payload from
 * a vault that holds a second value of every kind and asserts against what would be sealed. If a
 * future change spreads the record into the payload, the allowlist test stays green and this one does
 * not.</p>
 */

const HELD: SecondValues = {
  password2: 'SECOND-PASSWORD',
  number2: '4242424242424242',
  cvv2: '737',
  pin2: '4821',
  iban2: 'DE02120300000000202051',
  accountNumber2: '12345678',
};

const DETAILS = { id: 'e1', name: 'prod-db', isSshEnabled: false } as const;

/** A vault holding an ordinary secret AND a second value of every kind. */
function vault(): Record<string, unknown> {
  const nothing = (): Promise<undefined> => Promise.resolve(undefined);
  return {
    getNotes: nothing,
    getTotp: nothing,
    getPassword: () => Promise.resolve('hunter2x'),
    getPrivateKey: nothing,
    getVpnConfig: nothing,
    getDbConnection: nothing,
    getConfigBody: nothing,
    getFieldsRaw: nothing,
    getPaymentRaw: nothing,
    getSecondRaw: () => Promise.resolve(serializeSecondValues(HELD)),
  };
}

test('a real share payload carries NO second value of any kind', async () => {
  const mod = loadWithVscode<typeof import('../sharePayloadBuild')>('../sharePayloadBuild', {});
  const node = { id: 'e1', name: 'prod-db', type: 'entity', details: DETAILS } as never;

  const payload = await mod.buildSharePayload(vault() as never, 'a1', node, false);

  const sealed = JSON.stringify(payload);
  for (const value of Object.values(HELD)) {
    assert.ok(!sealed.includes(value), `${value} must not leave this vault`);
  }
  assert.equal(payload.secrets.password, 'hunter2x', 'and the share still carries what it is for');
  assert.ok(!('second' in payload.secrets), 'there is no field for one, which is why there is no value');
});

test('the sender is TOLD, by name, what was not sent', async () => {
  const note = await withheldNoteFor(
    vault() as never,
    'a1',
    [{ node: { id: 'e1', details: { isPayment: false } } }],
  );

  assert.match(note, /Not sent, and they cannot be/);
  for (const label of ['Second password', 'Second CVV', 'Second PIN', 'Second IBAN']) {
    assert.ok(note.includes(label), `${label} is named`);
  }
  for (const value of Object.values(HELD)) {
    assert.ok(!note.includes(value), 'names, never values — this reaches a notification, and those are logged');
  }
});
