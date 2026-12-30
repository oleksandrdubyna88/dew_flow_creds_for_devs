import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import type { DbCertKey } from '../bridgedDbRoad';
import { DbCertStore } from '../dbCertStore';

const scope = cleanupScope();
after(() => scope.close());

const KEY: DbCertKey = { accountId: 'a1', entityId: 'e1', serverAccountId: 'a1', serverEntityId: 's1', address: { host: 'localhost', port: 5432 } };
const ONE = '1'.repeat(64);
const TWO = '2'.repeat(64);

test('a damaged record throws in every read, and is never a first contact', () => {
  const dir = ownedDir(scope, 'damaged');
  const store = new DbCertStore(dir);
  store.remember(KEY, ONE);
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  for (const damage of ['', 'null', '{"v":1}', `{"v":2,"sha256":"${ONE}"}`, `{"v":1,"sha256":"${ONE.slice(1)}"}`]) {
    fs.writeFileSync(file, damage);
    assert.throws(() => store.remembered(KEY), `read: ${damage}`);
    assert.throws(() => store.remember(KEY, TWO), `written over: ${damage}`);
  }
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.throws(() => store.remembered(KEY), 'a file that cannot be read');
});

test('the first certificate stays: another window\'s later one is told apart, and only the person\'s word replaces it', () => {
  const dir = ownedDir(scope, 'windows');
  const [a, b] = [new DbCertStore(dir), new DbCertStore(dir)];
  assert.equal(a.remember(KEY, ONE), 'kept');
  assert.equal(b.remember(KEY, TWO), 'other');
  assert.equal(b.remember(KEY, ONE), 'kept');
  assert.equal(b.remembered(KEY), ONE);
  b.trust(KEY, TWO);
  assert.equal(a.remembered(KEY), TWO);
  assert.equal(fs.readdirSync(dir).length, 1, 'no draft is left');
});

test('a certificate accepted for one entry, server or address is not accepted for another', () => {
  const store = new DbCertStore(ownedDir(scope, 'keys'));
  store.remember({ ...KEY, accountId: 'a', entityId: 'bc' }, ONE);
  const others: DbCertKey[] = [
    { ...KEY, accountId: 'ab', entityId: 'c' },
    { ...KEY, accountId: 'a', entityId: 'bc', serverEntityId: 's2' },
    { ...KEY, accountId: 'a', entityId: 'bc', serverAccountId: 'a2' },
    { ...KEY, accountId: 'a', entityId: 'bc', address: { host: 'localhost', port: 5433 } },
    { ...KEY, accountId: 'a', entityId: 'bc', address: { host: 'localhost5', port: 432 } },
  ];
  assert.deepEqual(others.map((key) => store.remembered(key)), others.map(() => undefined));
});

test('the mark of a public certificate is kept and read back, and no certificate is taken in its place without the person', () => {
  const store = new DbCertStore(ownedDir(scope, 'mark'));
  store.trust(KEY, 'public');
  assert.equal(store.remembered(KEY), 'public');
  assert.equal(store.remember(KEY, ONE), 'other');
  assert.throws(() => store.trust(KEY, 'anything'));
});
