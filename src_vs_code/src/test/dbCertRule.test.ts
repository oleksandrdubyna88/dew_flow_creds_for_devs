import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import type { DbTlsVerdict } from '../bridgedDbRoad';
import { DbTlsInput, judgeDbTls } from '../dbCertRule';
import { CA, MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';

const scope = cleanupScope();
after(() => scope.close());

const HOST = 'db.example.test';
const skip = NO_OPENSSL;
const hashOf = (made: MadeCertificate): string => createHash('sha256').update(made.der).digest('hex');

function world() {
  const make = certificatesIn(scope);
  const ca = make('ca', '/CN=Private CA', CA);
  return {
    ca,
    /** The same name as `ca`, another key. */
    impostor: make('impostor', '/CN=Private CA', CA),
    leaf: make('leaf', '/CN=db', SERVER(`DNS:other.example.test,DNS:${HOST}`), 'ca'),
    sibling: make('sibling', '/CN=db', SERVER(`DNS:${HOST}`), 'ca'),
    oddNames: make('odd', '/CN=db', SERVER('DNS:*.example.org,DNS:-F,DNS:.example.test'), 'ca'),
    self: make('self', '/CN=SSL_Self_Signed_Fallback', 'basicConstraints=CA:FALSE'),
  };
}

const W = skip === false ? world() : undefined;
const w = (): NonNullable<typeof W> => W as NonNullable<typeof W>;

const showing = (...chain: MadeCertificate[]): DbTlsInput['seen'] => ({ tls: true, chain: chain.map((made) => made.der), publicCa: 'none' });
/** What the probe says of a certificate of a public CA; the test's own CA is not one. */
const PUBLIC: Extract<DbTlsInput['seen'], { tls: true }> = { tls: true, chain: skip === false ? [w().leaf.der] : [], publicCa: 'names-host' };
const judge = (over: Partial<DbTlsInput>): DbTlsVerdict =>
  judgeDbTls({ dbType: 'postgres', seen: { tls: false }, host: HOST, acceptsSelfSigned: true, remembered: undefined, entryTls: 'any', ...over });
const whyNot = (over: Partial<DbTlsInput>): string => {
  const verdict = judge(over);
  return verdict.ok ? `accepted: ${verdict.tls.kind}` : verdict.why;
};

test('with the checkbox off nothing but a publicly trusted certificate is accepted, the remembered one neither', { skip }, () => {
  const off = { acceptsSelfSigned: false };
  assert.equal(whyNot({ ...off, seen: showing(w().self) }), 'not-accepted-by-setting');
  assert.equal(whyNot({ ...off, seen: showing(w().leaf, w().ca) }), 'not-accepted-by-setting');
  assert.equal(whyNot({ ...off, seen: showing(w().self), remembered: hashOf(w().self) }), 'not-accepted-by-setting');
  assert.equal(whyNot(off), 'not-accepted-by-setting');
  assert.deepEqual(judge({ ...off, seen: PUBLIC }), { ok: true, tls: { kind: 'public', name: HOST }, remember: 'public' });
  assert.equal(whyNot({ ...off, seen: { ...PUBLIC, publicCa: 'other-name' }, host: 'localhost' }), 'not-accepted-by-setting');
});

test('after a public certificate nothing less is a first contact, with the checkbox off too: another certificate is a changed one, no TLS is refused', { skip }, () => {
  for (const acceptsSelfSigned of [true, false]) {
    assert.deepEqual(judge({ acceptsSelfSigned, seen: showing(w().self), remembered: 'public' }), { ok: false, why: 'changed', shown: hashOf(w().self) });
    assert.equal(whyNot({ acceptsSelfSigned, seen: { ...PUBLIC, publicCa: 'other-name' }, host: 'localhost', remembered: 'public' }), 'changed');
    assert.equal(whyNot({ acceptsSelfSigned, remembered: 'public' }), 'tls-missing');
  }
});

test('a public certificate for another name is held to that name, and refused when it has no plain one', { skip }, () => {
  const seen = { ...PUBLIC, publicCa: 'other-name' } as const;
  assert.deepEqual(judge({ seen, host: 'localhost' }), { ok: true, tls: { kind: 'public', name: 'other.example.test' }, remember: hashOf(w().leaf) });
  assert.equal(whyNot({ seen: { ...seen, chain: [w().oddNames.der] }, host: 'localhost' }), 'cannot-be-held');
});

test('another certificate than the remembered one is refused, also one of the same CA', { skip }, () => {
  const remembered = hashOf(w().leaf);
  assert.deepEqual(judge({ seen: showing(w().leaf, w().ca), remembered }), { ok: true, tls: { kind: 'anchor', pem: w().ca.cert, name: HOST }, remember: remembered });
  assert.deepEqual(judge({ seen: showing(w().sibling, w().ca), remembered }), { ok: false, why: 'changed', shown: hashOf(w().sibling) });
  assert.equal(whyNot({ seen: showing(w().self), remembered }), 'changed');
});

test('no TLS is refused where a certificate is remembered, where the entry asks for TLS, and for SQL Server', () => {
  assert.deepEqual(judge({}), { ok: true, tls: { kind: 'none' } });
  assert.equal(whyNot({ remembered: 'a'.repeat(64) }), 'tls-missing');
  assert.equal(whyNot({ entryTls: 'required' }), 'tls-missing');
  assert.equal(whyNot({ entryTls: 'ca' }), 'tls-missing');
  assert.equal(whyNot({ dbType: 'mssql' }), 'tls-missing');
});

test('an entry that asks for a CA check does not get a self-signed or a private one', { skip }, () => {
  assert.equal(whyNot({ entryTls: 'ca', seen: showing(w().self) }), 'entry-asks-for-ca');
  assert.equal(whyNot({ entryTls: 'ca', seen: showing(w().leaf, w().ca) }), 'entry-asks-for-ca');
});

test('the client is given as its anchor only a certificate that really signed the server\'s', { skip }, () => {
  const alone = showing(w().leaf);
  const forged = showing(w().leaf, w().impostor);
  for (const seen of [alone, forged]) {
    for (const dbType of ['postgres', 'mysql', 'mssql'] as const) {
      assert.equal(whyNot({ seen, dbType }), 'cannot-be-held', dbType);
    }
  }
  assert.deepEqual(judge({ seen: showing(w().self), dbType: 'mssql' }), { ok: true, tls: { kind: 'anchor', pem: w().self.cert, name: 'SSL_Self_Signed_Fallback' }, remember: hashOf(w().self) });
});

test('with no name the client could check, a CA is no anchor: the second connection would take any certificate it signed', { skip }, () => {
  // Its names are a wildcard, one that reads as an option and one with a leading dot: none may reach the client.
  for (const dbType of ['postgres', 'mysql', 'mssql'] as const) {
    assert.equal(whyNot({ seen: showing(w().oddNames, w().ca), dbType }), 'cannot-be-held', dbType);
  }
});
