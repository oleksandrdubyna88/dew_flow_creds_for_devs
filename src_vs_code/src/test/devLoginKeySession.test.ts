import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoginKeySession } from '../devLoginKeySession';
import { LoginKeyOutcome, OrgLoginKeyClient } from '../orgLoginKeyClient';
import { StoredAccount } from '../types';

const account: StoredAccount = { accountId: 'acct-1', email: 'alice@example.com', provider: 'microsoft' };

/** A client that answers what a test wants and counts how often it was asked. */
function clientAnswering(...outcomes: LoginKeyOutcome[]): { client: OrgLoginKeyClient; asked: () => number } {
  let asked = 0;
  const client = {
    location: 'https://vault.example.com',
    fetchLoginKey: () => {
      asked += 1;
      return Promise.resolve(outcomes[Math.min(asked - 1, outcomes.length - 1)]);
    },
  } as unknown as OrgLoginKeyClient;
  return { client, asked: () => asked };
}

/** Not a wiped buffer — the property a caller mid-write depends on. */
const usable = (key: Buffer): boolean => key.some((b) => b !== 0);

const issued = (fingerprint = 'abc'): LoginKeyOutcome => ({
  kind: 'issued',
  key: Buffer.alloc(32, 3),
  fingerprint,
});

test('a held key is revalidated, so blocking reaches a window that is already open', async () => {
  // The code round's finding, and the one that decided whether this feature works at all: without a
  // bound on how long a cached key is trusted, an administrator blocking somebody has no effect
  // until they close VS Code — every later call is served from memory and the server is never asked.
  const { client, asked } = clientAnswering(issued(), { kind: 'blocked' });
  const locked: string[] = [];
  let now = 1_000;
  const session = new LoginKeySession(() => client, (a) => locked.push(a.email), undefined, () => now, 60_000);
  assert.notEqual(await session.resolve(account), undefined);

  now += 30_000;
  assert.notEqual(await session.resolve(account), undefined, 'still fresh: no second request');
  assert.equal(asked(), 1);

  now += 40_000;
  const after = await session.resolve(account);

  assert.equal(asked(), 2, 'past the horizon the server is asked again');
  assert.equal(after, undefined);
  assert.deepEqual(locked, ['alice@example.com'], 'and the blocked answer evicts and locks');
});

test('no key and an unreachable server both change nothing', async () => {
  const nothing = new LoginKeySession(() => clientAnswering({ kind: 'none' }).client, () => assert.fail('not blocked'));
  const down = new LoginKeySession(
    () => clientAnswering({ kind: 'unavailable', why: 'ECONNREFUSED' }).client,
    () => assert.fail('an unreachable server must never read as blocked'),
  );

  assert.equal(await nothing.resolve(account), undefined);
  assert.equal(await down.resolve(account), undefined);
});

test('forgetting wipes what the session holds WITHOUT clobbering a caller mid-write', async () => {
  // This test used to assert the opposite — that the handed-out buffer is zeroed — and the security
  // review is what showed that was the hazard rather than the guarantee: a caller already sealing a
  // wrap with that same Buffer would have written the vault under HKDF(base ‖ 0^32), which nothing
  // can ever open. The session still zeroes ITS copy on forget; callers get their own.
  const { client } = clientAnswering(issued());
  const session = new LoginKeySession(() => client, () => undefined);
  const mine = await session.resolve(account);

  session.forget(account.accountId);

  assert.ok(mine !== undefined);
  assert.ok(usable(mine.key), 'the caller keeps usable bytes');
  assert.equal(session.current(account.accountId), undefined, 'and the session keeps nothing');
});
