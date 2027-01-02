import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { CLIENT_CONTRACT_VERSION, CONTRACT_HEADER } from '../contractVersion';
import {
  OrgMembersClient,
  isMemberSelf,
} from '../orgMembersClient';
import { StoredAccount } from '../types';
import { serverLink } from '../vaultServerFetch';

/**
 * The corporate members client against a stubbed `fetch`. What matters is what the client
 * concludes from each answer: a shape it cannot read must become a sentence, never an undefined
 * field three layers later; a refusal must carry the server's own words, because the admin UI
 * has to show WHY; and a 426 must say "update the extension" in the words every other client uses.
 */

const account: StoredAccount = { accountId: 'acct-1', email: 'anna@corp.com', provider: 'microsoft' };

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

function record(seen: Seen[], input: unknown, init: RequestInit): void {
  seen.push({
    url: String(input),
    method: init.method ?? 'GET',
    headers: new Headers(init.headers),
    body: typeof init.body === 'string' ? init.body : undefined,
  });
}

function respondWith(status: number, body: unknown, seen: Seen[] = []): Seen[] {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  serverLink.fetch = ((input: unknown, init: RequestInit = {}) => {
    record(seen, input, init);
    return Promise.resolve(new Response(text, { status }));
  }) as typeof fetch;
  return seen;
}

function client(): OrgMembersClient {
  return new OrgMembersClient('https://vault.corp.com/', async () => 'token', 5_000);
}

const ME = {
  corpMode: true,
  email: 'anna@corp.com',
  role: 'admin',
  active: true,
  isOfficer: false,
  shareDefault: 'project',
  projects: [],
  pendingFolderRemovals: [],
  policy: { export: true, share: 'any', moveOutOfProject: true },
  offlineLeaseHours: 24,
  loginKeyVersion: 0,
  serverContract: 3,
};

const ROW = {
  email: 'boris@corp.com',
  role: 'dev',
  active: true,
  shareDefault: 'none',
  projectIds: ['p1'],
  isOfficer: false,
  updatedAt: 1,
  updatedBy: 'anna@corp.com',
};


// ------------------------------------------------------------------------- the request

test('every request is authenticated and names the contract this build speaks', async () => {
  // The header is how a corp server refuses a client too old to read the policy — without it
  // the 426 floor cannot be applied and an old client is served a document it will ignore.
  const seen = respondWith(200, ME);

  await client().readMe(account);

  assert.equal(seen[0].url, 'https://vault.corp.com/api/org/me');
  assert.equal(seen[0].headers.get('Authorization'), 'Bearer token');
  assert.equal(seen[0].headers.get(CONTRACT_HEADER), String(CLIENT_CONTRACT_VERSION));
  assert.equal(seen[0].headers.get('Content-Type'), null, 'no body, no content type');
});

test('a field the admin did not change is not sent, so the server leaves it alone', async () => {
  // The upsert reads a null field as "keep"; a client that sent `shareDefault: undefined` as a
  // string would be refused, and one that sent the old value would log a change that never was.
  const seen = respondWith(200, ROW);

  await client().setMember(account, 'boris@corp.com', { role: 'member' });

  assert.deepEqual(JSON.parse(seen[0].body ?? '{}'), { role: 'member' });
});

test('a malformed policy inside an otherwise sound document is NOT a rejection', () => {
  // corpPolicy owns what a bad policy means (the most restrictive shape). Refusing the whole
  // document here would make the fetch "fail", and a failed fetch keeps the PREVIOUS answer —
  // so the restrictive fallback could never be reached.
  assert.equal(isMemberSelf({ ...ME, policy: 'nonsense' }), true);
  assert.equal(isMemberSelf({ ...ME, policy: undefined }), true);
  assert.equal(isMemberSelf({ ...ME, role: 7 }), false, 'but the role must be a string');
  assert.equal(isMemberSelf({ ...ME, isOfficer: 'yes' }), false, 'and isOfficer a boolean');
  assert.equal(isMemberSelf({ ...ME, offlineLeaseHours: '24' }), false);
});
