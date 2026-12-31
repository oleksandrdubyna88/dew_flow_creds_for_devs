import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { CURRENT_RP_ID, LEGACY_RP_ID } from '../webauthnRp';

/**
 * The security-key flow, driven by a stand-in browser (audit A3).
 *
 * <p>This module opens a loopback page, hands it a challenge, and waits for the browser to
 * post back a PRF secret. The `openExternal` stub below IS the browser: it fetches the page
 * the way a real one would and posts the result, so these are end-to-end runs of the real
 * server and the real gating rather than assertions about strings.</p>
 *
 * <p><b>Two properties carry the security of the whole flow.</b> Everything is behind an
 * unguessable path segment, so another local process cannot even FETCH the page — and
 * therefore cannot read the challenge or the nonce. And a posted result whose nonce does not
 * match is ignored rather than accepted, so a stale or foreign post cannot satisfy a flow it
 * did not belong to. Both are tested by making the request a hostile process could make.</p>
 *
 * <p>The PRF secret length is checked too: a key that answers with something other than 32
 * bytes must be refused rather than used to derive a wrap nothing can open again.</p>
 */

type Prf = typeof import('../webauthnPrf');

interface Browser {
  /** What the "browser" does once the extension opens the URL. */
  visit(url: string): Promise<void>;
  /** VS Code is still asking whether to open the link. */
  asking?: true;
}

interface World {
  mod: Prf;
  opened: string[];
  cancelled: boolean;
  /** Presses Cancel in the notification. */
  cancel(): void;
}

/**
 * Load the module with `openExternal` wired to a stand-in browser.
 *
 * <p>`withProgress` is called with the real waiting promise, so cancelling is exercised by
 * invoking the cancellation callback the module registers.</p>
 */
function world(browser: Browser, options: { cancel?: boolean } = {}): World {
  const w: World = { mod: undefined as never, opened: [], cancelled: false, cancel: () => assert.fail('nothing to cancel yet') };
  w.mod = loadWithVscode<Prf>('../webauthnPrf', {
    env: {
      openExternal: (uri: { toString(): string }): Promise<boolean> => {
        const url = uri.toString();
        w.opened.push(url);
        void browser.visit(url);
        return browser.asking === true ? new Promise(() => undefined) : Promise.resolve(true);
      },
    },
    Uri: { parse: (u: string): { toString(): string } => ({ toString: () => u }) },
    ProgressLocation: { Notification: 15 },
    window: {
      withProgress: (
        _o: unknown,
        task: (p: unknown, c: { onCancellationRequested(cb: () => void): void }) => Promise<unknown>,
      ): Promise<unknown> =>
        task(
          {},
          {
            onCancellationRequested: (cb: () => void): void => {
              w.cancel = cb;
              if (options.cancel === true) {
                w.cancelled = true;
                setTimeout(cb, 20);
              }
            },
          },
        ),
    },
  });
  return w;
}

interface Asked {
  method?: string;
  /** Sent as it stands, unlike the path of a URL, which is tidied up first. */
  path?: string;
  headers?: Record<string, string>;
  body?: string;
}

interface Answered {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * One request as a browser sends it: to loopback, under the name in the URL. A real browser resolves `.localhost`
 * by itself (RFC 6761, and measured in Edge); the OS resolver under Node may not, so the address is given here.
 */
function send(url: string, asked: Asked = {}): Promise<Answered> {
  const { host, port, pathname, search } = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, agent: false, method: asked.method ?? 'GET', path: asked.path ?? pathname + search, headers: { Host: host, ...asked.headers } },
      (response) => {
        let body = '';
        response.on('data', (chunk) => (body += String(chunk)));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }));
      },
    );
    request.on('error', reject);
    request.end(asked.body);
  });
}

function fetchPage(url: string): Promise<Answered> {
  return send(url);
}

/** What the page's own script posts, from the page's own origin unless the test says otherwise. */
function postResult(url: string, nonce: unknown, payload: unknown, headers: Record<string, string> = {}): Promise<Answered> {
  return send(`${url}/result?nonce=${String(nonce)}`, {
    method: 'POST',
    headers: { Origin: new URL(url).origin, ...headers },
    body: JSON.stringify(payload),
  });
}

/**
 * The `const CONFIG = {...};` line the page is configured from — the challenge, the nonce and
 * the per-credential salts all live there.
 */
function pageData(html: string): Record<string, unknown> {
  const found = /const CONFIG = (\{.*?\});/s.exec(html);
  assert.ok(found !== null, `no CONFIG object in the page:
${html.slice(0, 400)}`);
  return JSON.parse(found[1]) as Record<string, unknown>;
}

const SECRET32 = Buffer.alloc(32, 9).toString('base64');

/** A browser that fetches the page, then posts `payload` back with the page's own nonce. */
function goodBrowser(payload: (data: Record<string, unknown>) => unknown, captured?: { html?: string; data?: Record<string, unknown> }): Browser {
  return {
    visit: async (url): Promise<void> => {
      const page = await fetchPage(url);
      if (captured !== undefined) {
        captured.html = page.body;
      }
      const data = pageData(page.body);
      if (captured !== undefined) {
        captured.data = data;
      }
      await postResult(url, data.nonce, payload(data));
    },
  };
}

test('a registration completes and hands back the credential id and a 32-byte secret', async () => {
  const w = world(goodBrowser(() => ({ credentialId: 'cred-1', prf: SECRET32 })));

  const result = await w.mod.registerSecurityKey('me@corp.com', Buffer.alloc(32, 1).toString('base64'));

  assert.equal(result.credentialId, 'cred-1');
  assert.equal(result.secret.length, 32);
  assert.deepEqual(result.secret, Buffer.alloc(32, 9));
});

test('the page is served ONLY at the unguessable path — the root is a 404', async () => {
  // Another local process must not be able to fetch the page, because the page carries the
  // challenge and the nonce. Guessing the port is trivial; guessing the token is not.
  let rootStatus = -1;
  let guessStatus = -1;
  const probe = async (url: string): Promise<void> => {
    const origin = new URL(url).origin;
    rootStatus = (await fetchPage(`${origin}/`)).status;
    guessStatus = (await fetchPage(`${origin}/not-the-token`)).status;
  };
  const w = world({
    visit: async (url): Promise<void> => {
      await probe(url);
      await goodBrowser(() => ({ credentialId: 'c', prf: SECRET32 })).visit(url);
    },
  });

  await w.mod.registerSecurityKey('me@corp.com', Buffer.alloc(32, 1).toString('base64'));

  assert.equal(rootStatus, 404, 'the root serves nothing');
  assert.equal(guessStatus, 404, 'and neither does a guessed path');
});

test('a result posted with the WRONG nonce is ignored, and the flow keeps waiting', async () => {
  // A stale post from an earlier flow, or a foreign one, must not satisfy this flow.
  let ignoredFirst = false;
  const browser: Browser = {
    visit: async (url): Promise<void> => {
      const data = pageData((await fetchPage(url)).body);
      await postResult(url, 'not-the-nonce', { credentialId: 'attacker', prf: SECRET32 });
      ignoredFirst = true;
      await postResult(url, data.nonce, { credentialId: 'real', prf: SECRET32 });
    },
  };
  const w = world(browser);

  const result = await w.mod.registerSecurityKey('me@corp.com', Buffer.alloc(32, 1).toString('base64'));

  assert.equal(ignoredFirst, true);
  assert.equal(result.credentialId, 'real', 'the foreign post did not win the race');
});

test('a PRF secret of the wrong length is REFUSED, not used', async () => {
  // Deriving a wrap from a short secret produces a slot nothing can open again — a vault
  // locked by a bug rather than by a key.
  const w = world(goodBrowser(() => ({ credentialId: 'c', prf: Buffer.alloc(16, 1).toString('base64') })));

  await assert.rejects(
    () => w.mod.registerSecurityKey('me@corp.com', Buffer.alloc(32, 1).toString('base64')),
    (e: unknown) => e instanceof Error && e.name === 'WebAuthnError' && /length/.test(e.message),
  );
});

/** Run one registration and hand back the configuration its page was given. */
async function configOfOneRun(): Promise<Record<string, unknown>> {
  const captured: { data?: Record<string, unknown> } = {};
  const w = world(goodBrowser(() => ({ credentialId: 'c', prf: SECRET32 }), captured));
  await w.mod.registerSecurityKey('me@corp.com', Buffer.alloc(32, 1).toString('base64'));
  assert.ok(captured.data !== undefined, 'the page was never fetched');
  return captured.data;
}

test('the page carries a FRESH challenge and nonce every time', async () => {
  // A reused challenge is a replayable assertion; a reused nonce would let one flow's result
  // satisfy another.
  const first = await configOfOneRun();
  const second = await configOfOneRun();

  assert.notEqual(first.challenge, second.challenge);
  assert.notEqual(first.nonce, second.nonce);
});

test('the URL opened names the RP ID — our own .localhost name, never a routable host — and carries the path token', async () => {
  const captured: { data?: Record<string, unknown> } = {};
  const w = world(goodBrowser(() => ({ credentialId: 'c', prf: SECRET32 }), captured));

  await w.mod.registerSecurityKey('me@corp.com', Buffer.alloc(32, 1).toString('base64'));

  const url = new URL(w.opened[0]);
  assert.equal(url.hostname, CURRENT_RP_ID, 'the page is served under the RP ID, loopback per RFC 6761');
  assert.ok(url.pathname.length > 20, `the path token is the gate: ${url.pathname}`);
  assert.equal(captured.data?.rpId, CURRENT_RP_ID, 'and the page registers under that same RP ID');
});

test('a legacy credential is asked for under the bare localhost it was created for', async () => {
  // A credential is scoped by the RP it was created under; a pre-0.81 wrap can only answer
  // there. The caller says which, the page follows — and nothing here defaults to legacy.
  const captured: { data?: Record<string, unknown> } = {};
  const w = world(goodBrowser(() => ({ credentialId: 'cred-old', prf: SECRET32 }), captured));

  await w.mod.authenticateSecurityKey('me@corp.com', { 'cred-old': Buffer.alloc(32, 1).toString('base64') }, LEGACY_RP_ID);

  assert.equal(new URL(w.opened[0]).hostname, LEGACY_RP_ID);
  assert.equal(captured.data?.rpId, LEGACY_RP_ID);
});

test('a cancel is final, a browser refusal is not — that is what lets the unlock try the other RP ID', async () => {
  const refused = world(goodBrowser(() => ({ error: 'NotAllowedError: the operation was refused' })));
  await assert.rejects(
    refused.mod.authenticateSecurityKey('me@corp.com', { c: SECRET32 }),
    (error: unknown) => error instanceof refused.mod.WebAuthnError && error.final === false,
  );
  const cancelled = world({ visit: () => Promise.resolve() }, { cancel: true });
  await assert.rejects(
    cancelled.mod.authenticateSecurityKey('me@corp.com', { c: SECRET32 }),
    (error: unknown) => error instanceof cancelled.mod.WebAuthnError && error.final === true,
  );
});

test('authenticate narrows the prompt to the credentials this vault knows, each with its own salt', async () => {
  // A vault with two keys registered must offer both, and each key needs ITS salt to
  // reproduce the secret — one shared salt would make the second key open the first key's wrap.
  const captured: { data?: Record<string, unknown> } = {};
  const w = world(goodBrowser(() => ({ credentialId: 'cred-a', prf: SECRET32 }), captured));

  await w.mod.authenticateSecurityKey('me@corp.com', {
    'cred-a': Buffer.alloc(32, 1).toString('base64'),
    'cred-b': Buffer.alloc(32, 2).toString('base64'),
  });

  assert.deepEqual(captured.data?.credentialIds, ['cred-a', 'cred-b']);
  const salts = captured.data?.saltsByCredential as Record<string, string>;
  assert.equal(Object.keys(salts).length, 2);
  assert.notEqual(salts['cred-a'], salts['cred-b'], 'each key carries its own salt');
});

const SALT = Buffer.alloc(32, 1).toString('base64');

test('a request whose path is not a URL is a 404, and the flow goes on', async () => {
  let status = 0;
  const w = world({
    visit: async (url): Promise<void> => {
      status = (await send(url, { path: '//' })).status;
      await goodBrowser(() => ({ credentialId: 'c', prf: SECRET32 })).visit(url);
    },
  });

  assert.equal((await w.mod.registerSecurityKey('me@corp.com', SALT)).credentialId, 'c');
  assert.equal(status, 404);
});

test('a cancel ends the flow at once, also while a request is still being received', { timeout: 10_000 }, async () => {
  const w = world({
    visit: async (url): Promise<void> => {
      const { nonce } = pageData((await fetchPage(url)).body);
      const { host, port, origin, pathname } = new URL(url);
      const unfinished = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `${pathname}/result?nonce=${String(nonce)}`,
        headers: { Host: host, Origin: origin, 'Content-Length': 9, Expect: '100-continue' },
      });
      // "100 Continue" means that the server holds the request and waits for the rest of it.
      unfinished.on('error', () => undefined).on('continue', () => w.cancel());
      unfinished.flushHeaders();
    },
  });

  await assert.rejects(w.mod.registerSecurityKey('me@corp.com', SALT), /cancelled/);
});

test('a cancel ends the flow also while VS Code still asks whether to open the link', { timeout: 10_000 }, async () => {
  const w = world({ asking: true, visit: () => Promise.resolve() }, { cancel: true });

  await assert.rejects(w.mod.registerSecurityKey('me@corp.com', SALT), /cancelled/);
});

test('the page answers to its own name only, takes an answer from its own origin only, and is not kept', async () => {
  const seen: number[] = [];
  let kept: string | undefined;
  const foreign = { credentialId: 'foreign', prf: SECRET32 };
  const w = world({
    visit: async (url): Promise<void> => {
      seen.push((await send(url, { headers: { Host: 'evil.example' } })).status);
      const page = await fetchPage(url);
      kept = page.headers['cache-control'];
      const { nonce } = pageData(page.body);
      seen.push((await postResult(url, nonce, foreign, { Host: 'evil.example' })).status);
      seen.push((await postResult(url, nonce, foreign, { Origin: 'https://evil.example' })).status);
      await postResult(url, nonce, { credentialId: 'own', prf: SECRET32 });
    },
  });

  assert.equal((await w.mod.registerSecurityKey('me@corp.com', SALT)).credentialId, 'own');
  assert.deepEqual(seen, [404, 404, 403]);
  assert.equal(kept, 'no-store');
});

test('a reload gets the page again', async () => {
  const w = world({
    visit: async (url): Promise<void> => {
      const cookie = (await fetchPage(url)).headers['set-cookie']?.[0].split(';')[0] ?? '';
      const { nonce } = pageData((await send(url, { headers: { Cookie: `other=1; ${cookie}` } })).body);
      await postResult(url, nonce, { credentialId: 'reloaded', prf: SECRET32 });
    },
  });

  assert.equal((await w.mod.registerSecurityKey('me@corp.com', SALT)).credentialId, 'reloaded');
});

test('a second reader is refused and does not get the page, and the flow ends and says why', async () => {
  let read: (second: Answered) => void = () => undefined;
  const second = new Promise<Answered>((resolve) => (read = resolve));
  const w = world({
    visit: async (url): Promise<void> => {
      const { nonce } = pageData((await fetchPage(url)).body);
      read(await fetchPage(url));
      // On a server that is still there this answer would be taken.
      await postResult(url, nonce, { credentialId: 'late', prf: SECRET32 }).catch(() => undefined);
    },
  });

  await assert.rejects(
    w.mod.registerSecurityKey('me@corp.com', SALT),
    (error: unknown) => error instanceof w.mod.WebAuthnError && error.final && /opened a second time/.test(error.message),
  );
  const { status, body } = await second;
  assert.equal(status, 410);
  assert.doesNotMatch(body, /CONFIG/);
});
