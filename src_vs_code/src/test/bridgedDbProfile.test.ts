import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BridgedDbConnection, bridgedDbConnection, entryTlsOf } from '../bridgedDbProfile';
import type { DbType } from '../types';
import { ENTRY, REFUSED, SENTINEL, stored } from './bridgedDbCases';









const build = (dbType: DbType, text: string): BridgedDbConnection => bridgedDbConnection(dbType, text, ENTRY);


/** The sentence of a connection that must be refused. */
function refusal(dbType: DbType, text: string): string {
  const answer = build(dbType, text);
  assert.equal(answer.ok, false, `built: ${JSON.stringify(answer)}`);
  return (answer as { sentence: string }).sentence;
}

const GROUPS: ReadonlyArray<readonly [string, string, number]> = [
  ['DP4', 'a key of the stored URI outside the profile is refused by name, whatever its value', 22],
  ['DP5', 'a key spelled another way, doubled, malformed or in a fragment is refused', 13],
  ['DP6', 'a setting of the profile with a value of the wrong shape is refused', 7],
  ['DP7', 'no user, or no password, is refused for every type and dialect, naming which', 15],
  ['DP8', 'no host, a socket folder and a list of hosts are refused', 13],
  ['DP10', 'a database name that psql would read as a connection string, or that holds a line break, is refused', 5],
  ['DP11', 'a key the profile does not carry in a mysql URI or a key-value string is refused, the known keys named', 15],
  ['field', 'a port, a host, a user, a password or a text outside its shape is refused', 32],
];

for (const [group, what, count] of GROUPS) {
  test(`${group} (§S6.15 Z4): ${what}, with the sentence of its rule`, () => {
    const cases = REFUSED.filter((refused) => (group === 'field' ? !refused.id.startsWith('DP') : refused.id.startsWith(`${group} `)));
    assert.equal(cases.length, count, `the ${group} cases are all there`);
    for (const refused of cases) {
      assert.equal(refusal(refused.dbType, stored(refused)), refused.sentence, refused.id);
    }
  });
}

test('DP13 (T54): no sentence holds the sentinel that stands in every value of every refused case, nor the entry\'s text', () => {
  for (const refused of REFUSED) {
    const sentence = refusal(refused.dbType, refused.stored(SENTINEL));
    assert.equal(sentence.includes(SENTINEL), false, refused.id);
    assert.equal(sentence.includes('db.example'), false, `${refused.id}: no host`);
    assert.equal(sentence.includes('orders'), false, `${refused.id}: no database`);
  }
});





/** What the entry asks of its server on the container road (#519), or the refusal. */
function asked(dbType: DbType, text: string): string {
  const answer = bridgedDbConnection(dbType, text, ENTRY, 'container');
  return answer.ok ? entryTlsOf(dbType, answer.settings) : 'refused';
}

test('#519: an entry that asks for a checked certificate, or for TLS, is read so on the container road', () => {
  const pg = (mode: string): string => asked('postgres', `postgresql://app:pw@localhost/orders?sslmode=${mode}`);
  const mysql = (mode: string): string => asked('mysql', `mysql://app:pw@localhost/orders?ssl-mode=${mode}`);
  assert.deepEqual(['disable', 'prefer', 'require', 'verify-ca', 'verify-full'].map(pg), ['any', 'any', 'required', 'ca', 'ca']);
  assert.deepEqual(['DISABLED', 'PREFERRED', 'required', 'verify_ca', 'VERIFY_IDENTITY'].map(mysql), ['any', 'any', 'required', 'ca', 'ca']);
  assert.equal(asked('mssql', 'Server=::1;User Id=sa;Password=pw;Encrypt=False;TrustServerCertificate=True'), 'required');
});

test('#519: a MongoDB entry keeps what it says about TLS and its login, in any letter case, and nothing twice', () => {
  const mongo = (query: string): string => asked('mongodb', `mongodb://app:pw@localhost/orders?${query}`);
  assert.deepEqual(['ssl=true', 'TLS=TRUE', 'tls=false', 'directConnection=true'].map(mongo), ['required', 'required', 'any', 'any']);
  assert.deepEqual(['tls=true&TLS=false', 'authSource=a&authsource=b', 'authMechanism=PLAIN', 'authSource=$external', 'tlsInsecure=true'].map(mongo), Array.from({ length: 5 }, () => 'refused'));
  const built = bridgedDbConnection('mongodb', 'mongodb://app:pw@localhost/orders?authSource=admin&authMechanism=SCRAM-SHA-1', ENTRY, 'container');
  assert.deepEqual(built.ok && built.settings, { authsource: 'admin', authmechanism: 'SCRAM-SHA-1' });
});
