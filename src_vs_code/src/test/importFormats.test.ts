import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hostFrom,
  parseCsv,
  parseCsvExport,
  parseJsonExport,
  toTreeNodes,
} from '../importFormats';

// ---- ~/.ssh/config -----------------------------------------------------------


// ---- CSV --------------------------------------------------------------------

test('the CSV reader handles quotes, doubled quotes and newlines inside a field', () => {
  const rows = parseCsv('a,b\n"x,1","he said ""hi"""\n"multi\nline",z\n');
  assert.deepEqual(rows, [
    ['a', 'b'],
    ['x,1', 'he said "hi"'],
    ['multi\nline', 'z'],
  ]);
});

test('a Bitwarden CSV becomes entities, with the folder it came from', () => {
  const csv = [
    'folder,favorite,type,name,notes,fields,login_uri,login_username,login_password,login_totp',
    'Servers,,login,prod-db,some note,,https://db.corp.com:5432/x,dbadmin,s3cret,',
    ',,login,github,,,https://github.com,octocat,hunter2,otpauth://totp/x?secret=JBSW',
  ].join('\n');

  const { entities, skipped } = parseCsvExport(csv, 'Bitwarden');

  assert.deepEqual(skipped, []);
  assert.equal(entities.length, 2);
  assert.equal(entities[0].name, 'prod-db');
  assert.equal(entities[0].folder, 'Servers');
  assert.equal(entities[0].details.user, 'dbadmin');
  assert.equal(entities[0].details.host, 'db.corp.com', 'the scheme, port and path are stripped');
  assert.equal(entities[0].secrets.password, 's3cret');
  assert.equal(entities[1].secrets.totp, 'otpauth://totp/x?secret=JBSW');
  assert.equal(entities[1].details.hasTotp, true);
});

// ---- JSON --------------------------------------------------------------------

const BITWARDEN_JSON = JSON.stringify({
  items: [
    {
      name: 'prod-db',
      notes: 'the main one',
      login: { username: 'dbadmin', password: 's3cret', totp: 'otpauth://totp/x?secret=JBSW', uris: [{ uri: 'ssh://db.corp.com' }] },
    },
    { name: 'my card', card: { number: '4111' } },
    { login: { username: 'nameless' } },
  ],
});

test('a JSON export becomes entities, and non-login items are skipped WITH the reason', () => {
  const { entities, skipped } = parseJsonExport(BITWARDEN_JSON);

  assert.equal(entities.length, 1);
  assert.equal(entities[0].name, 'prod-db');
  assert.equal(entities[0].details.user, 'dbadmin');
  assert.equal(entities[0].details.host, 'db.corp.com');
  assert.equal(entities[0].secrets.password, 's3cret');
  assert.equal(entities[0].secrets.notes, 'the main one');

  assert.equal(skipped.length, 2);
  assert.match(skipped.join(' '), /"my card" — not a login item/);
  assert.match(skipped.join(' '), /no name/);
});

test('hostFrom strips the scheme, the credentials, the port and the path', () => {
  assert.equal(hostFrom('https://user:pw@example.com:8443/path?q=1'), 'example.com');
  assert.equal(hostFrom('ssh://box.local'), 'box.local');
  assert.equal(hostFrom('plain.host'), 'plain.host');
  assert.equal(hostFrom(''), undefined);
  assert.equal(hostFrom(undefined), undefined);
});

test('the secrets travel beside the node, never inside its metadata', () => {
  // Metadata is the plaintext half that syncs; a password in there would be a leak by design.
  const { entities } = parseCsvExport('name,login_password\nx,s3cret\n');
  const made = toTreeNodes(entities, () => 'id-1', () => null);

  assert.equal(made[0].secrets.password, 's3cret');
  assert.equal(JSON.stringify(made[0].node).includes('s3cret'), false);
});
