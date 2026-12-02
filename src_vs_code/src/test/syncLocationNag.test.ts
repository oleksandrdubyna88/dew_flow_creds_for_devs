import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAG_EVERY_MS, NAG_FIRST_MS, NAG_SET, nagText, unsyncedEmails } from '../syncLocationNag';

/** An account with no sync location is said in red every 60 minutes (the owner, 2026-12-01). */

interface Account {
  email: string;
  location: string | undefined;
}

const accounts: readonly Account[] = [
  { email: 'a@corp.com', location: undefined },
  { email: 'b@corp.com', location: 'C:\\sync' },
  { email: 'c@corp.com', location: undefined },
];

test('SN1 only the accounts with no location are named, in order', () => {
  assert.deepEqual(
    unsyncedEmails(accounts, (account) => account.location),
    ['a@corp.com', 'c@corp.com'],
  );
});

test('SN2 every account has a location: nobody is named', () => {
  assert.deepEqual(unsyncedEmails(accounts, () => 'https://vault.example'), []);
  assert.deepEqual(unsyncedEmails([], () => undefined), []);
});

test('SN3 one account: named by itself, and the data can be lost', () => {
  const text = nagText(['a@corp.com']);
  assert.match(text, /^No sync location for a@corp\.com: /);
  assert.match(text, /can be lost/);
  assert.match(text, /Set a sync location\.$/);
});

test('SN4 several accounts: the count and every email', () => {
  const text = nagText(['a@corp.com', 'c@corp.com']);
  assert.match(text, /^No sync location for 2 accounts \(a@corp\.com, c@corp\.com\): /);
  assert.match(text, /can be lost/);
});

test('SN5 every 60 minutes, the first after one minute, and the button sets a location', () => {
  assert.equal(NAG_EVERY_MS, 60 * 60 * 1000);
  assert.equal(NAG_FIRST_MS, 60 * 1000);
  assert.equal(NAG_SET, 'Set Sync Location…');
});
