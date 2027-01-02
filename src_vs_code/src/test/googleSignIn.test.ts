import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import * as net from 'node:net';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { waitForCallback } from '../googleCallback';
import { startLoopbackServer } from '../loopbackServer';
import { StubEventEmitter, configStub, loadWithVscode } from './vscodeStub';

/**
 * Google's redirect, caught by the real local listener. The `openExternal` stub below is the browser: it is told
 * where Google would send it back to and with which `state`, and asks as a browser or a stranger would. Google's
 * token endpoint is a stub, so nothing leaves this computer.
 */

type Google = typeof import('../googleAuthProvider');

interface Redirect {
  port: number;
  state: string;
}

interface World {
  provider: InstanceType<Google['GoogleAuthProvider']>;
  /** The codes that were exchanged for a token. */
  exchanged: string[];
  /** Presses Cancel in the notification. */
  cancel(): void;
}

const ID_TOKEN = `h.${Buffer.from(JSON.stringify({ sub: 'acct-1', email: 'me@corp.com' })).toString('base64url')}.s`;

function world(t: TestContext, openExternal: (to: Redirect) => Promise<boolean>): World {
  const w: World = { provider: undefined as never, exchanged: [], cancel: () => assert.fail('nothing to cancel yet') };
  const secrets = new Map([['credSshManager.googleClientSecret', 'secret']]);
  const mod = loadWithVscode<Google>('../googleAuthProvider', {
    EventEmitter: StubEventEmitter,
    workspace: { getConfiguration: configStub({ googleClientId: 'client' }).workspace.getConfiguration },
    authentication: { registerAuthenticationProvider: () => ({ dispose: () => undefined }) },
    ProgressLocation: { Notification: 15 },
    Uri: { parse: (u: string) => u },
    env: {
      openExternal: (url: string): Promise<boolean> => {
        const query = new URL(url).searchParams;
        return openExternal({ port: Number(new URL(query.get('redirect_uri') ?? '').port), state: query.get('state') ?? '' });
      },
    },
    window: {
      withProgress: (_o: unknown, task: (p: unknown, c: unknown) => Promise<unknown>): Promise<unknown> =>
        task({}, { onCancellationRequested: (cb: () => void) => (w.cancel = cb) }),
    },
  });
  t.mock.method(globalThis, 'fetch', (_url: string, init: { body: string }) => {
    w.exchanged.push(new URLSearchParams(init.body).get('code') ?? '');
    return Promise.resolve(new Response(JSON.stringify({ access_token: 'a', id_token: ID_TOKEN })));
  });
  w.provider = new mod.GoogleAuthProvider({
    get: (key: string) => Promise.resolve(secrets.get(key)),
    store: (key: string, value: string) => Promise.resolve(void secrets.set(key, value)),
    delete: (key: string) => Promise.resolve(void secrets.delete(key)),
  } as never);
  return w;
}

/** One request with its target sent as it stands: a URL's own path would be tidied up first. */
function ask(port: number, path: string): Promise<{ status?: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path, agent: false }, (response) => {
        let body = '';
        response.on('data', (chunk) => (body += String(chunk)));
        response.on('end', () => resolve({ status: response.statusCode, body }));
      })
      .on('error', reject);
  });
}

/** Fails instead of hanging when the sign-in does not end. */
function soon<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('the sign-in did not end')), 2000);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** What the code of the listener throws where nobody can catch it, kept from ending the test process. */
function uncaught(t: TestContext): Error[] {
  const seen: Error[] = [];
  const others = process.listeners('uncaughtException');
  const note = (error: Error): number => seen.push(error);
  process.removeAllListeners('uncaughtException').on('uncaughtException', note);
  t.after(() => {
    process.off('uncaughtException', note);
    others.forEach((other) => process.on('uncaughtException', other));
  });
  return seen;
}

test('a request whose target is not a URL is a 404, and the redirect after it signs in, also after "No" to the link', async (t) => {
  const thrown = uncaught(t);
  let browser: Promise<unknown[]> = Promise.resolve([]);
  const w = world(t, ({ port, state }) => {
    browser = (async (): Promise<unknown[]> => {
      const odd = await soon(ask(port, '//')).catch(() => undefined);
      return [odd?.status, (await ask(port, `/?state=${state}&code=good`)).body.includes('</html>')];
    })();
    return Promise.resolve(false); // the question also offers to copy the link
  });

  const session = await soon(w.provider.createSession(['openid']));

  assert.equal(session.account.label, 'me@corp.com');
  assert.deepEqual(w.exchanged, ['good']);
  assert.deepEqual(await browser, [404, true], 'the browser got its whole page before the connection was cut');
  assert.deepEqual(thrown, []);
});

test('Cancel ends the sign-in while VS Code still asks about the link, and cuts a request that never ended', async (t) => {
  let stranger: net.Socket | undefined;
  const w = world(t, ({ port }) => {
    stranger = net.connect(port, '127.0.0.1', () => {
      stranger?.write('GET / HTTP/1.1\r\nHost: x\r\n\r\nGET /?code=');
    });
    stranger.once('data', () => w.cancel()); // the answer to the first request: the listener holds the connection
    stranger.on('error', () => undefined);
    return new Promise(() => undefined);
  });
  t.after(() => stranger?.destroy());

  await assert.rejects(soon(w.provider.createSession(['openid'])), /Google sign-in cancelled\./);

  const cut = stranger as net.Socket | undefined;
  assert.ok(cut !== undefined);
  if (!cut.closed) {
    await soon(once(cut, 'close'));
  }
  assert.deepEqual(w.exchanged, []);
});

test('a redirect with another state ends the sign-in, and its code is never exchanged', async (t) => {
  const w = world(t, ({ port }) => {
    void ask(port, '/?state=other&code=theirs').catch(() => undefined);
    return Promise.resolve(true);
  });

  await assert.rejects(soon(w.provider.createSession(['openid'])), /State mismatch/);
  assert.deepEqual(w.exchanged, []);
});

test('a link that cannot be opened ends the sign-in with that reason', async (t) => {
  const w = world(t, () => Promise.reject(new Error('no browser')));

  await assert.rejects(soon(w.provider.createSession(['openid'])), /no browser/);
});

test('the time limit ends the wait', async () => {
  const { server } = await startLoopbackServer();
  try {
    await assert.rejects(soon(waitForCallback(server, 'state', 20).answer), /Timed out waiting for the Google sign-in/);
  } finally {
    server.close();
  }
});
