import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, test } from 'node:test';
import {
  OrgBackupClient,
} from '../orgBackupClient';
import { StoredAccount } from '../types';
import { serverLink } from '../vaultServerFetch';

/**
 * The backup client against a stubbed `fetch`: what it sends, and what it concludes from each
 * answer.
 *
 * <p>The properties worth pinning here are the ones an administrator finds out about at the worst
 * moment — a settings save that quietly dropped their destinations, a status shape this build cannot
 * read passed on as undefined fields, and a 400 MB archive pulled into memory.</p>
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
  body: string | undefined;
}

function respondWith(status: number, body: unknown, headers: Record<string, string> = {}): Seen[] {
  const seen: Seen[] = [];
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  serverLink.fetch = ((input: unknown, init: RequestInit = {}) => {
    seen.push(sent(input, init));
    // A 204 is what a successful save answers, and the Response constructor refuses a body with one
    // — which is a fact about the real thing, so the stub honours it rather than working around it.
    return Promise.resolve(new Response(status === 204 ? null : text, { status, headers }));
  }) as typeof fetch;
  return seen;
}

/** One request as the stub saw it. Out of the arrow so the arrow decides one thing. */
function sent(input: unknown, init: RequestInit): Seen {
  return {
    url: String(input),
    method: init.method ?? 'GET',
    headers: new Headers(init.headers),
    body: typeof init.body === 'string' ? init.body : undefined,
  };
}

function client(): OrgBackupClient {
  return new OrgBackupClient('https://vault.corp.com/', async () => 'token', 5_000);
}

test('a settings save that names no targets sends no targets member at all', async () => {
  // The distinction the server draws and the one a client is most likely to erase: omitted means
  // unchanged, an empty array means remove them all. A client that defaulted the field to [] would
  // wipe every configured destination each time somebody edited the schedule.
  const seen = respondWith(204, '');

  await client().saveSettings(account, { scheduleHourUtc: 4, retentionDays: 14 });

  const sent = JSON.parse(seen[0].body ?? '{}') as Record<string, unknown>;
  assert.equal('targets' in sent, false, 'omitted, not null and not an empty array');
  assert.equal(seen[0].method, 'PUT');
});

test('the minted key comes back with its words and its entropy, once', async () => {
  const seen = respondWith(200, { key: 'BK1-ABCDE-FGHJK-MNPQR-STVWX-YZ123-45678-9ABC', entropyBits: 150 });

  const minted = await client().mintKey(account);

  assert.match(minted.key, /^BK1-/);
  assert.equal(minted.entropyBits, 150);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, 'https://vault.corp.com/api/org/backup/key');
});

test('a mint answered in a shape this build cannot read is a sentence, not an empty key', async () => {
  // The worst possible silent failure in this feature: a dialog showing an empty string, dismissed,
  // and a deployment whose archives nobody can open.
  respondWith(200, { entropyBits: 150 });

  await assert.rejects(() => client().mintKey(account), /shape this build cannot read/);
});

const HOSTILE_NAMES: readonly [string, string][] = [
  ['/home/dev/.ssh/config', 'an absolute POSIX path'],
  ['C:\\Users\\dev\\.ssh\\config', 'an absolute Windows path'],
  ['../../../.bashrc', 'traversal'],
  ['sub/dir/thing.cvbk', 'a separator of any kind'],
  ['..', 'the parent itself'],
  ['', 'nothing at all'],
];

test('a filename the SERVER chose can never be a path', async () => {
  // The Save dialog opens at `defaultUri`, so a compromised or hostile server answering
  // `Content-Disposition: attachment; filename="/home/dev/.ssh/config"` would put the administrator
  // one Enter away from overwriting their own ssh config with archive bytes. Only a basename is
  // taken, and anything that is not one falls back to the neutral name.
  for (const [hostile, why] of HOSTILE_NAMES) {
    respondWith(200, 'bytes', {
      'content-disposition': `attachment; filename="${hostile}"`,
    });

    const download = await client().downloadArchive(account);

    assert.equal(download.name, 'cred-vault-backup.cvbk', `${why} is refused: ${hostile}`);
  }
});

test('an ordinary filename still comes through untouched', () => {
  // So the test above cannot pass by refusing everything.
  respondWith(200, 'bytes', {
    'content-disposition': 'attachment; filename="cred-vault-20260907-030405Z.cvbk"',
  });

  return client().downloadArchive(account).then((download) => {
    assert.equal(download.name, 'cred-vault-20260907-030405Z.cvbk');
  });
});

/**
 * The document both halves assert — the EXACT array the route answers, so it is fed in whole.
 *
 * <p>The server's own test compares its route's answer to this file byte for byte; this feeds the same
 * bytes to `readTargets`. The LIVE check between the two is `scripts/backup-targets-live.cjs`, which
 * drives this compiled client against a running server in the `.http` contract job.</p>
 */
function sharedTargets(): unknown[] {
  const file = path.join(__dirname, '..', '..', '..', 'contract', 'backup-targets-v1.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown[];
}

test('the destinations are read from the admin route and accepted exactly as the shared fixture spells them', async () => {
  // contract/backup-targets-v1.json is what the SERVER's own test holds its route to; if a field is
  // renamed on one side, this goes red on the other (plan gate, codex). One document rather than two
  // lists — and the wire document itself, not an envelope around it (code gate, gemini).
  const seen = respondWith(200, sharedTargets());

  const targets = await client().readTargets(account);

  assert.equal(seen[0].url, 'https://vault.corp.com/api/org/backup/targets');
  assert.deepEqual(targets, sharedTargets(), 'every field, verbatim');
  assert.equal(targets?.[1].credentials, 'unopenable', 'the row the form says "re-enter" on');
});

test('a server older than destination editing answers UNDEFINED, which is not an empty list', async () => {
  // Opposite facts that arrive as the same 404: "this server holds no destination" and "this server
  // has no such route". The tab must not offer the form on the second — PUT /settings replaces the
  // whole list, so a save without the list would erase the destinations this build cannot see.
  respondWith(404, '');

  assert.equal(await client().readTargets(account), undefined);
});

test('a row is projected onto the six contract fields, so whatever a server adds never reaches a page', async () => {
  // A hostile or compromised server answering a row with a credential in it must not hand that
  // credential to the renderer through this client.
  respondWith(200, [{ ...(sharedTargets()[0] as object), secretAccessKey: 'leaked', iv: 'AAAA' }]);

  const targets = await client().readTargets(account);

  assert.deepEqual(Object.keys(targets?.[0] ?? {}).sort(), ['bucket', 'credentials', 'endpoint', 'kind', 'prefix', 'region']);
  assert.ok(!JSON.stringify(targets).includes('leaked'));
});

