import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ServerTransport } from '../serverTransport';
import { CLIENT_CONTRACT_VERSION } from '../contractVersion';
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


// --- conditional writes -----------------------------------------------------
//
// Two of one person's machines syncing at once is ordinary. The server refuses a
// write whose precondition no longer holds; the transport's job is to SEND that
// precondition, and to report a refusal as something the sync cycle can act on
// rather than as a generic HTTP failure.

/** Records what the transport actually put on the wire. */
function recordingServer(responses: Array<{ status: number; body?: string; etag?: string }>) {
  const seen: Array<{ method: string; ifMatch: string | null; ifNoneMatch: string | null }> = [];
  let i = 0;
  // eslint-disable-next-line complexity
  serverLink.fetch = ((_input: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({
      method: init?.method ?? 'GET',
      ifMatch: headers.get('If-Match'),
      ifNoneMatch: headers.get('If-None-Match'),
    });
    const r = responses[Math.min(i++, responses.length - 1)];
    const out = new Headers();
    if (r.etag !== undefined) {
      out.set('ETag', r.etag);
    }
    // 204 and 304 are defined as bodiless; the Response constructor rejects a body
    // with either, even an empty string.
    const bodiless = r.status === 204 || r.status === 304;
    return Promise.resolve(
      new Response(bodiless ? null : (r.body ?? ''), { status: r.status, headers: out }),
    );
  }) as typeof fetch;
  return seen;
}

test('a write after a read carries the version that was read', async () => {
  const seen = recordingServer([
    { status: 200, body: 'ciphertext', etag: '"v1"' },
    { status: 204, etag: '"v2"' },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  await transport.readVault(account);
  await transport.writeVault(account, 'new-ciphertext');

  assert.equal(seen[1].method, 'PUT');
  assert.equal(seen[1].ifMatch, '"v1"', 'without this the server cannot detect a stale write');
});

test('after a conflict the retry does NOT go out unconditional', async () => {
  // What "drop the stale version" used to mean, and the hole in it: the version was forgotten,
  // and an absent version means no precondition — so a retry that skipped the re-read sent a
  // bare PUT and overwrote exactly the write the 412 had just protected. Forgetting is not
  // enough; the transport has to REMEMBER that it must look again.
  const seen = recordingServer([
    { status: 200, body: 'ciphertext', etag: '"v1"' },
    { status: 412 },
    { status: 204 },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  await transport.readVault(account);
  await assert.rejects(() => transport.writeVault(account, 'a'));

  await assert.rejects(() => transport.writeVault(account, 'b'), (error: Error) => {
    assert.match(error.message, /re-read/i, 'and it says what the caller has to do');
    return true;
  });
  assert.equal(seen.length, 2, 'the retry never reached the wire, so nothing could be overwritten');
});

test('re-reading after a conflict restores the precondition, and the write goes through', async () => {
  const seen = recordingServer([
    { status: 200, body: 'ciphertext', etag: '"v1"' },
    { status: 412 },
    { status: 200, body: 'theirs', etag: '"v2"' },
    { status: 204, etag: '"v3"' },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  await transport.readVault(account);
  await assert.rejects(() => transport.writeVault(account, 'a'));
  await transport.readVault(account);
  await transport.writeVault(account, 'merged');

  assert.equal(seen[3].ifMatch, '"v2"', 'built on what the other machine wrote, not on what we held');
});

// --- the FIRST write, when there is no vault yet (audit 2026-09-09, finding #5) -------------
//
// `If-Match` covers every write except the one that creates the vault, and that one is the write
// a new account makes: two machines signed into the same account on the same afternoon both read
// 404, both wrote with no precondition, and the second silently replaced the first. Everything
// only in the losing vault is gone, with no error anywhere and nothing to merge from. The server
// has understood `If-None-Match: *` since conditional writes landed; the client never sent it.

test('a write after a read that found NOTHING asks to be the first, and says so', async () => {
  const seen = recordingServer([
    { status: 404 },
    { status: 204, etag: '"v1"' },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  assert.equal(await transport.readVault(account), undefined);
  await transport.writeVault(account, 'the first ciphertext');

  assert.equal(seen[1].ifNoneMatch, '*', 'without this the create is a blind overwrite');
  assert.equal(seen[1].ifMatch, null, 'and there is no version to match — nothing exists yet');
});

test('a later read that FINDS a vault clears the absence, so the write stops asking to be first', async () => {
  // Otherwise a stale "there was nothing here" would make every subsequent write 412 forever —
  // the create precondition is the one that gets MORE wrong the longer it is held.
  const seen = recordingServer([
    { status: 404 },
    { status: 200, body: 'somebody else got there', etag: '"v7"' },
    { status: 204, etag: '"v8"' },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  await transport.readVault(account);
  await transport.readVault(account);
  await transport.writeVault(account, 'merged');

  assert.equal(seen[2].ifNoneMatch, null);
  assert.equal(seen[2].ifMatch, '"v7"');
});

test('a re-read that carries NO version does not turn a conflict back into a blind write', async () => {
  // The hole the gate found in the fix for the hole. `MUST_REREAD` refuses until the client looks
  // again — but a read through an older server, or a proxy that strips the header, answers 200
  // with no ETag, and forgetting on an ETag-less read means forgetting the conflict too. The next
  // write would then go out with no precondition at all, which is the overwrite the 412 stopped.
  const seen = recordingServer([
    { status: 200, body: 'ciphertext', etag: '"v1"' },
    { status: 412 },
    { status: 200, body: 'theirs' },
    { status: 204 },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  await transport.readVault(account);
  await assert.rejects(() => transport.writeVault(account, 'a'));
  await transport.readVault(account);

  await assert.rejects(() => transport.writeVault(account, 'b'), (error: Error) => {
    assert.match(error.message, /re-read/i);
    return true;
  });
  assert.equal(seen.length, 3, 'the write never reached the wire');
});

test('a successful write adopts the version the server returned', async () => {
  const seen = recordingServer([
    { status: 200, body: 'ciphertext', etag: '"v1"' },
    { status: 204, etag: '"v2"' },
    { status: 204, etag: '"v3"' },
  ]);
  const transport = new ServerTransport('https://vault.example.com', async () => 'token');

  await transport.readVault(account);
  await transport.writeVault(account, 'a');
  await transport.writeVault(account, 'b');

  assert.equal(seen[2].ifMatch, '"v2"', 'the second write must build on the first, without re-reading');
});

// --- the contract handshake (0.66.0) -------------------------------------------------------
//
// Built before anything is broken, which is the only time it can be: on the day a response shape
// changes, every old extension is already installed and has no way to say what it speaks.

/** A stub that records what was sent and answers with what a test wants back. */
function installServer(status: number, contract: string | undefined, body = ''): { sent: Headers[] } {
  const sent: Headers[] = [];
  serverLink.fetch = ((_input: unknown, init?: RequestInit) => {
    sent.push(new Headers(init?.headers));
    const headers = new Headers();
    if (contract !== undefined) {
      headers.set('X-Creds-Contract', contract);
    }
    return Promise.resolve(new Response(body, { status, headers }));
  }) as typeof fetch;
  return { sent };
}

const transportFor = (warn: (m: string) => void = () => undefined): ServerTransport =>
  new ServerTransport('https://vault.example.com', () => Promise.resolve('a-token'), 5_000, warn);

test('every request says which contract this extension speaks', async () => {
  const { sent } = installServer(200, '1', '[]');

  await transportFor().listShares(account);

  // Against the constant, not a literal: this header exists to say what THIS build speaks, so
  // a bump that forgot to update the request would pass a test pinned to the old number.
  assert.equal(sent[0].get('X-Creds-Contract'), String(CLIENT_CONTRACT_VERSION));
});

// --- taking a share back (0.66.0) ----------------------------------------------------------
//
// The server side has its own tests. These are the other half: that this client reads the
// receipts, and — the part that matters — that it does not report success for a share that was
// already accepted. Being told a withdrawal worked when it did not is worse than being told
// nothing, because the point of asking was to stop a secret reaching someone.

/** Like installServer, but it also records the URL each call went to. */
function installRecordingServer(status: number, body = ''): { urls: string[] } {
  const urls: string[] = [];
  serverLink.fetch = ((input: unknown) => {
    urls.push(String(input));
    // 204 has no body by definition, and `new Response('', {status: 204})` THROWS — which the
    // transport would then report as an unreachable server, from a stub that meant to say yes.
    return Promise.resolve(new Response(status === 204 ? null : body, { status }));
  }) as typeof fetch;
  return { urls };
}



test('a withdrawal that worked is reported as such', async () => {
  installRecordingServer(204);

  assert.equal(await transportFor().withdrawSent(account, 'abc'), 'withdrawn');
});

test('a share the recipient already took is NOT reported as withdrawn', async () => {
  // 409 is the server saying it is beyond recall. Flattening that into success would tell someone
  // their secret is safe at the exact moment it is not.
  installRecordingServer(409, 'Already accepted or declined');

  assert.equal(await transportFor().withdrawSent(account, 'abc'), 'alreadyTaken');
});

/**
 * The outcome the recipient reports, on the route the server shipped for it.
 *
 * <p>What matters is the URL: the server reads `?outcome=` off the query string, records
 * `share.accepted` or `share.declined` from it, and records `share.unknown` when there is none —
 * which is what every released client sends and what this transport must keep sending when nobody
 * says otherwise.</p>
 */
function recordUrls(urls: string[]): void {
  serverLink.fetch = ((input: unknown) => {
    urls.push(String(input));
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as typeof fetch;
}

const pending = {
  accountId: 'acct-1',
  item: {
    id: '11111111-1111-1111-1111-111111111111',
    fromEmail: 'alice@example.com',
    toEmail: 'bob@example.com',
    entityName: 'prod database',
    entityKind: 'db',
    createdAt: 1,
    salt: '',
    iv: '',
    tag: '',
    data: '',
  },
} as unknown as Parameters<ServerTransport['removeShare']>[1];

test('accepting a share says so on the wire', async () => {
  const urls: string[] = [];
  recordUrls(urls);

  await new ServerTransport('https://vault.example.com', async () => 'token', 500)
    .removeShare(account, pending, 'accepted');

  assert.equal(
    urls[0],
    'https://vault.example.com/api/shares/11111111-1111-1111-1111-111111111111?outcome=accepted',
  );
});
