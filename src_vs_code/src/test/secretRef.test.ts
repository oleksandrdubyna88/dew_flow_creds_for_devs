import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RefSource,
  resolveSecretRefs,
} from '../secretRef';

// ---- resolution against a fake vault ----------------------------------------

const source: RefSource = {
  accounts: () => [
    { accountId: 'w', email: 'work@corp.com' },
    { accountId: 'p', email: 'me@personal.io' },
  ],
  entities: (accountId) =>
    accountId === 'w'
      ? [
          { id: 'db1', name: 'prod-db', path: ['prod-db'] },
          { id: 's1', name: 'gw', path: ['Servers', 'gw'] },
          { id: 's2', name: 'gw', path: ['Other', 'gw'] }, // deliberately duplicate name
        ]
      : [],
  fieldReading: (accountId, entityId, field) =>
    Promise.resolve(
      accountId === 'w' && entityId === 'db1' && field === 'password'
        ? ({ kind: 'value', value: 'hunter2' } as const)
        : ({ kind: 'absent' } as const),
    ),
};

/** The same vault, with the one password WITHHELD rather than missing. */
const withheldSource: RefSource = {
  ...source,
  fieldReading: () => Promise.resolve({ kind: 'withheld', reason: 'It is woven with a decoy.' } as const),
};

test('a reference resolves to the field value by account email and entity name', async () => {
  const out = await resolveSecretRefs(['creds://work@corp.com/prod-db/password'], source);
  assert.equal(out.ok, true);
  assert.deepEqual(out.ok ? out.values : null, { 'creds://work@corp.com/prod-db/password': 'hunter2' });
});

test('a duplicate entity name is refused as ambiguous unless a folder path disambiguates', async () => {
  const ambiguous = await resolveSecretRefs(['creds://work@corp.com/gw/password'], source);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.ok ? '' : ambiguous.error, /ambiguous/i);

  const byPath = await resolveSecretRefs(['creds://work@corp.com/Servers/gw/password'], source);
  // The path names one entity, so it is no longer ambiguous (its field is empty here, a
  // different, clearer error than ambiguity).
  assert.equal(byPath.ok, false);
  assert.match(byPath.ok ? '' : byPath.error, /has no|empty/i);
});

/** The risk: a command runs with the secret of the wrong account, and nothing says so (#506). */
test('two accounts with one email: an entry in both is refused before any value is read, one in the second is found', async () => {
  const reads: string[] = [];
  const twoAccounts = (holders: readonly string[]): RefSource => ({
    accounts: () => [
      { accountId: 'g', email: 'me@corp.com', provider: 'google' },
      { accountId: 'm', email: 'Me@corp.com', provider: 'microsoft' },
    ],
    entities: (accountId) => (holders.includes(accountId) ? [{ id: 'db', name: 'prod-db', path: ['prod-db'] }] : []),
    fieldReading: (accountId) => {
      reads.push(accountId);
      return Promise.resolve({ kind: 'value', value: `secret-of-${accountId}` } as const);
    },
  });
  const ref = 'creds://me@corp.com/prod-db/password';

  const both = await resolveSecretRefs([ref], twoAccounts(['g', 'm']));
  assert.match(both.ok ? '' : both.error, /ambiguous.*"prod-db" \(google\), "prod-db" \(microsoft\)/, 'the message names the entry of each account');
  assert.deepEqual(reads, [], 'no value was read');

  assert.deepEqual(await resolveSecretRefs([ref], twoAccounts(['m'])), { ok: true, values: { [ref]: 'secret-of-m' } });
});

/**
 * A reviewer's finding, and the reachable half of it: this resolver knew two answers where there
 * are three. A woven password IS stored and may not be used, and reporting that as "has no
 * password stored ... resolves to nothing" is false in both halves — to a person reading the error
 * and to an agent deciding what to do next.
 */
test('a WITHHELD field reports why, and never as an absence', async () => {
  const out = await resolveSecretRefs(['creds://work@corp.com/prod-db/password'], withheldSource);

  assert.equal(out.ok, false);
  const error = out.ok ? '' : out.error;
  assert.match(error, /woven with a decoy/, 'the policy own sentence reaches the person');
  assert.ok(!/has no password stored/.test(error), 'and the false one does not');
  assert.ok(!/resolves to nothing/.test(error), 'it resolves to something nobody may use');
});
