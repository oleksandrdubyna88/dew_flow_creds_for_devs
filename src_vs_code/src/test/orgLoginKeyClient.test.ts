import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { OrgLoginKeyClient } from '../orgLoginKeyClient';
import { StoredAccount } from '../types';
import { serverLink } from '../vaultServerFetch';

const account: StoredAccount = {
  accountId: 'acct-1',
  email: 'alice@example.com',
  provider: 'microsoft',
};

const realFetch = serverLink.fetch;

afterEach(() => {
  serverLink.fetch = realFetch;
});

function answering(status: number, body: unknown, headers: Record<string, string> = {}): void {
  serverLink.fetch = (() =>
    Promise.resolve(
      new Response(body === undefined ? '' : JSON.stringify(body), { status, headers }),
    )) as typeof fetch;
}

const client = (): OrgLoginKeyClient =>
  new OrgLoginKeyClient('https://vault.example.com', () => Promise.resolve('a-token'), 5_000);

const key32 = Buffer.alloc(32, 7).toString('base64');

test('a key comes back with its fingerprint', async () => {
  answering(200, { loginKey: key32, fingerprint: '0123456789abcdef' });

  const outcome = await client().fetchLoginKey(account);

  assert.equal(outcome.kind, 'issued');
  assert.equal(outcome.kind === 'issued' && outcome.key.length, 32);
  assert.equal(outcome.kind === 'issued' && outcome.fingerprint, '0123456789abcdef');
});

test('a deactivated account is its own outcome, not a network failure', async () => {
  // This is the moment the epic exists for: the caller must purge what it holds and lock, which it
  // can only do if this answer is distinguishable from "the server is down".
  answering(403, '', { 'X-Creds-Reason': 'account-deactivated' });

  assert.deepEqual(await client().fetchLoginKey(account), { kind: 'blocked' });
});

test('a 403 that is NOT about this account is unavailable, never blocked', async () => {
  // A domain refusal, or a proxy. Reading it as "blocked" would lock somebody out of their own
  // vault over a misconfigured gateway.
  answering(403, { error: 'Recipient is outside your domain.' });

  assert.equal((await client().fetchLoginKey(account)).kind, 'unavailable');
});
