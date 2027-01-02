import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { OrgRecoveryClient } from '../orgRecoveryClient';
import { StoredAccount } from '../types';
import { serverLink } from '../vaultServerFetch';

/**
 * The corporate-recovery half of the server API, against a stubbed `fetch`. What matters here
 * is not the happy path — it is what the client concludes from each refusal, because those
 * conclusions are what decide whether a vault enrols.
 */

const account: StoredAccount = {
  accountId: 'acct-1',
  email: 'alice@example.com',
  provider: 'microsoft',
};

const realFetch = serverLink.fetch;


afterEach(() => {
  serverLink.fetch = realFetch;
});

interface Seen {
  url: string;
  method: string;
  headers: Headers;
  body?: string;
}

/**
 * 204/205/304 forbid a body — the Response constructor throws rather than ignoring one, which
 * is a detail a stub has to honour or it tests a request that never happened.
 */
const BODYLESS = new Set([204, 205, 304]);

function bodyFor(status: number, body: unknown): string | null {
  if (BODYLESS.has(status)) {
    return null;
  }
  return typeof body === 'string' ? body : JSON.stringify(body);
}

function record(seen: Seen[], input: unknown, init: RequestInit): void {
  const body = init.body;
  seen.push({
    url: String(input),
    method: init.method === undefined ? 'GET' : init.method,
    headers: new Headers(init.headers),
    body: typeof body === 'string' ? body : undefined,
  });
}

function respondWith(status: number, body: unknown, seen: Seen[] = []): Seen[] {
  serverLink.fetch = ((input: unknown, init: RequestInit = {}) => {
    record(seen, input, init);
    return Promise.resolve(new Response(bodyFor(status, body), { status }));
  }) as typeof fetch;
  return seen;
}

function client(): OrgRecoveryClient {
  return new OrgRecoveryClient('https://vault.example.com/', async () => 'token', 5_000);
}

const CONFIG = {
  enabled: true,
  officerEmails: ['cto@example.com', 'lead@example.com', 'devops@example.com'],
  threshold: 2,
  setupComplete: true,
  orgPublicKey: 'AAAA',
  orgPublicKeyFingerprint: 'FFFF',
  rosterFingerprint: 'ros',
  publishedAt: 1,
};

test('the config comes back parsed, and the request is authenticated', async () => {
  const seen = respondWith(200, CONFIG);

  const config = await client().readConfig(account);

  assert.equal(config.enabled, true);
  assert.equal(config.threshold, 2);
  assert.equal(seen[0].url, 'https://vault.example.com/api/org-recovery/config');
  assert.equal(seen[0].headers.get('Authorization'), 'Bearer token');
});

test('the config carries the id of the published set-up; an older server sends none, and one that is no text is refused', async () => {
  respondWith(200, { ...CONFIG, setupId: 's1' });
  assert.equal((await client().readConfig(account)).setupId, 's1');
  respondWith(200, CONFIG);
  assert.equal((await client().readConfig(account)).setupId, undefined);
  respondWith(200, { ...CONFIG, setupId: 7 });
  await assert.rejects(client().readConfig(account));
});

test('the target vault comes back with its ETag, so the write-back can be conditional', async () => {
  serverLink.fetch = (() =>
    Promise.resolve(
      new Response('the-ciphertext', { status: 200, headers: { ETag: '"abc123"' } }),
    )) as typeof fetch;

  const vault = await client().readTargetVault(account, 's1');

  assert.equal(vault.content, 'the-ciphertext');
  assert.equal(vault.etag, '"abc123"', 'without this the re-key would clobber a concurrent write');
});

test('the write-back sends If-Match when it has one, and omits it when it does not', async () => {
  let seen = respondWith(204, '');
  await client().writeTargetVault(account, 's1', 'rekeyed', '"abc123"');
  assert.equal(seen[0].headers.get('If-Match'), '"abc123"');
  assert.equal(seen[0].method, 'PUT');

  seen = respondWith(204, '');
  await client().writeTargetVault(account, 's1', 'rekeyed', undefined);
  assert.equal(seen[0].headers.get('If-Match'), null);
});

test('a 412 on the write-back says the vault moved, so the officer can re-read and retry', async () => {
  respondWith(412, 'That vault changed while the quorum was being collected.');
  await assert.rejects(
    () => client().writeTargetVault(account, 's1', 'rekeyed', '"stale"'),
    /changed while the quorum/,
  );
});
