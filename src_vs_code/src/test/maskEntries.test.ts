import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SecretSource, maskEntriesFor } from '../maskEntries';
import { stored } from '../storedSecret';
import { EntityMetadata } from '../types';
import { buildMaskTable, maskText, placeholderFor } from '../secretMasker';

/**
 * What goes into the mask table, and — as much as the point — what does not: the table is
 * built from ONE entity, the one the grant points at. A table over the whole vault would put
 * a keychain read per secret on every agent call, which is the cost 0.57.0 removed elsewhere.
 */

interface Stub extends SecretSource {
  reads: string[];
}

function source(
  secrets: Partial<Record<'password' | 'privateKey' | 'vpnConfig' | 'dbConnection' | 'notes', string>>,
  details?: Partial<EntityMetadata>,
  secondsJson?: string,
): Stub {
  const reads: string[] = [];
  const read = (name: keyof typeof secrets) => (accountId: string, entityId: string) => {
    reads.push(`${name}:${accountId}:${entityId}`);
    // As the keychain answers: a stored secret (T5).
    return Promise.resolve(stored(secrets[name]));
  };
  return {
    reads,
    getSecondRaw: () => Promise.resolve(stored(secondsJson)),
    getNode: () => ({
      details: { id: 'e1', name: 'prod-db', isSshEnabled: false, ...details } as EntityMetadata,
    }),
    getPassword: read('password'),
    getPrivateKey: read('privateKey'),
    getVpnConfig: read('vpnConfig'),
    getDbConnection: read('dbConnection'),
    getNotes: read('notes'),
  };
}

test('every stored secret of the entity becomes an entry, with a field label', async () => {
  const stub = source({ password: 'hunter2-hunter2', notes: 'a long enough note to mask' });
  const entries = await maskEntriesFor(stub, 'a1', 'e1');

  assert.deepEqual(
    entries.map((e) => e.label).sort(),
    ['NOTES', 'PASSWORD'],
  );
  assert.equal(entries.some((e) => e.value === 'hunter2-hunter2'), true);
});

test('the password inside a connection string is masked on its own too', async () => {
  // A client prints the password by itself (PGPASSWORD, its own error text), not only as
  // part of the URL it was parsed from.
  const stub = source({ dbConnection: 'postgres://u:p%40ssw0rd-long@host:5432/db' });
  const entries = await maskEntriesFor(stub, 'a1', 'e1');
  const table = buildMaskTable(entries);

  assert.equal(maskText('psql: FATAL password "p@ssw0rd-long" failed', table).hits, 1);
  assert.equal(maskText('DSN=postgres://u:p%40ssw0rd-long@host:5432/db', table).hits >= 1, true);
});

test('a_login_as_http_basic_sends_it_is_masked_whatever_the_length_of_the_user', async () => {
  for (const user of ['a', 'ab', 'abc']) {
    const table = buildMaskTable(await maskEntriesFor(source({ dbConnection: `https://${user}:s3cret-Pa55word@host:9200` }), 'a1', 'e1'));
    const sent = Buffer.from(`${user}:s3cret-Pa55word`).toString('base64');
    assert.equal(maskText(`403 for Authorization: Basic ${sent}`, table).text.includes(sent), false, user);
  }
});

test('the MSSQL password is actually masked out of text that only contains the password', async () => {
  const stub = source({
    dbConnection: 'Server=sql.example.com,1433;Database=orders;User Id=svc_app;Password=S3cret-Pa55word',
  });
  const table = buildMaskTable(await maskEntriesFor(stub, 'a1', 'e1'));

  const masked = maskText('Login failed for user with password S3cret-Pa55word.', table);

  assert.equal(masked.text.includes('S3cret-Pa55word'), false, masked.text);
  assert.equal(masked.text.includes(placeholderFor('DB_PASSWORD')), true, masked.text);
});

/**
 * A second value is masked ONE BY ONE, not as the record that carries them.
 *
 * <p>What a tool prints is a password; it never prints the JSON object the vault stores them in. A
 * masker that matched the serialised record would match nothing and leave every second value in the
 * clear, in output an agent is about to read.</p>
 */
test('every second value is masked on its own, under a label naming which it was', async () => {
  const stub = source({}, undefined, '{"password2":"other-secret","cvv2":"481"}');

  const entries = await maskEntriesFor(stub, 'a1', 'e1');

  assert.deepEqual(
    entries.map((e) => ({ value: e.value, label: e.label })).sort((a, b) => a.label.localeCompare(b.label)),
    [
      { value: '481', label: 'SECOND_CVV' },
      { value: 'other-secret', label: 'SECOND_PASSWORD' },
    ],
  );
  // The companion: the JSON itself is never what gets matched, so it must not appear as an entry.
  assert.ok(!entries.some((e) => e.value.includes('password2')), 'the record is not masked as a value');
});
