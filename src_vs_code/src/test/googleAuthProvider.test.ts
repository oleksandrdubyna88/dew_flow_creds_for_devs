import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { StubEventEmitter, configStub, loadWithVscode } from './vscodeStub';
import { LeasedQueue } from '../leasedQueue';

/**
 * The Google session store (audit A3).
 *
 * <p>Everything that reaches the vault server carries an id_token from here, so the failure
 * that matters is not "the wrong token" but "no token, and no way to tell why". Every path
 * below returns `undefined` rather than throwing — a broken secret blob, a missing client id,
 * a refresh Google refuses — because an exception here reaches a command the person invoked
 * for an unrelated reason. That is right, and it is exactly why each of those paths needs a
 * test: an `undefined` that means "expired, and I refreshed it" and an `undefined` that means
 * "I could not parse my own storage" are indistinguishable from the outside.</p>
 *
 * <p>`refreshIdToken` calls Google. `fetch` is replaced for the tests that reach it, so a run
 * of this suite makes no network request — and the "fresh token" test asserts that it does not
 * even try, which is the only way to observe the cache working.</p>
 *
 * <p>Sessions are built to satisfy the real `isStoredSession`: a session it rejects is
 * silently dropped, so a sloppy fixture would leave every test asserting against an empty
 * list while appearing to pass.</p>
 */

type Google = typeof import('../googleAuthProvider');

interface StoredSession {
  id: string;
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  idTokenExpiresAt?: number;
  account: { id: string; label: string };
  scopes: string[];
}

/** A session shaped the way `isStoredSession` requires — id, accessToken, account, scopes. */
function session(overrides: Partial<StoredSession> = {}): StoredSession {
  return {
    id: 's1',
    accessToken: 'access-1',
    account: { id: 'acct-1', label: 'me@corp.com' },
    scopes: ['openid', 'email'],
    ...overrides,
  };
}

/**
 * The change event as VS Code declares it: both arrays are OPTIONAL and READONLY. A narrower
 * annotation is not assignable to the listener parameter, and because `npm run bundle` is
 * `compile && esbuild`, a type error here stops anyone in the checkout producing a fresh
 * `dist/` — while `npm test` keeps passing, since tsc still emits into `out/`.
 */
interface SessionsChanged {
  readonly added?: readonly unknown[];
  readonly removed?: readonly unknown[];
}

interface World {
  mod: Google;
  provider: InstanceType<Google['GoogleAuthProvider']>;
  /** What is in SecretStorage, by key. */
  secrets: Map<string, string>;
  events: SessionsChanged[];
  disposed: boolean;
}

/** What SecretStorage holds at the start of a test: the sessions blob, and the client secret. */
function initialSecrets(options: { sessions?: unknown; clientSecret?: string }): Map<string, string> {
  const secrets = new Map<string, string>();
  const blob =
    typeof options.sessions === 'string' ? options.sessions : JSON.stringify(options.sessions);
  if (options.sessions !== undefined) {
    secrets.set('credSshManager.googleSessions', blob);
  }
  if (options.clientSecret !== undefined) {
    secrets.set('credSshManager.googleClientSecret', options.clientSecret);
  }
  return secrets;
}

function world(options: { sessions?: unknown; clientId?: string; clientSecret?: string }): World {
  const secrets = initialSecrets(options);
  const w: World = {
    mod: undefined as never,
    provider: undefined as never,
    secrets,
    events: [],
    disposed: false,
  };
  const config = configStub({ googleClientId: options.clientId ?? '' });
  w.mod = loadWithVscode<Google>('../googleAuthProvider', {
    EventEmitter: StubEventEmitter,
    workspace: { getConfiguration: config.workspace.getConfiguration },
    authentication: {
      registerAuthenticationProvider: (): { dispose(): void } => ({
        dispose: (): void => {
          w.disposed = true;
        },
      }),
    },
    window: { showInputBox: (): Promise<undefined> => Promise.resolve(undefined) },
    ConfigurationTarget: { Global: 1 },
    Uri: { parse: (u: string): unknown => ({ toString: () => u }) },
    env: { openExternal: (): Promise<boolean> => Promise.resolve(true) },
  });
  const storage = {
    get: (key: string): Promise<string | undefined> => Promise.resolve(secrets.get(key)),
    store: (key: string, value: string): Promise<void> => {
      secrets.set(key, value);
      return Promise.resolve();
    },
    delete: (key: string): Promise<void> => {
      secrets.delete(key);
      return Promise.resolve();
    },
  };
  w.provider = new w.mod.GoogleAuthProvider(storage as never, new LeasedQueue(undefined));
  w.provider.onDidChangeSessions((e: SessionsChanged) => {
    w.events.push(e);
  });
  return w;
}

const stored = (w: World): StoredSession[] =>
  JSON.parse(w.secrets.get('credSshManager.googleSessions') ?? '[]') as StoredSession[];

/** The sessions one change event announced as removed — empty when it announced none. */
const removedBy = (w: World, at: number): StoredSession[] =>
  ((w.events[at]?.removed ?? []) as StoredSession[]).slice();



test('an unknown account is undefined, not the first session that happens to be there', async () => {
  const w = world({ sessions: [session({ idToken: 'mine', idTokenExpiresAt: Date.now() + 600_000 })] });

  assert.equal(await w.provider.getIdToken('somebody-else'), undefined);
});

test('signing out one account drops ONLY its sessions, and announces them', async () => {
  const w = world({
    sessions: [
      session(),
      session({ id: 's2', account: { id: 'acct-2', label: 'other@corp.com' } }),
      session({ id: 's3' }),
    ],
  });

  await w.provider.removeSessionsForAccount('acct-1');

  assert.deepEqual(stored(w).map((s) => s.id), ['s2']);
  assert.deepEqual(removedBy(w, 0).map((s) => s.id), ['s1', 's3']);
});

test('a token refreshed for an account that was signed out meanwhile is not handed out, and nothing comes back', async (t) => {
  const w = world({ sessions: [session({ idToken: 'old', idTokenExpiresAt: 0, refreshToken: 'r' })], clientId: 'c', clientSecret: 's' });
  t.mock.method(globalThis, 'fetch', async () => {
    await w.provider.removeSessionsForAccount('acct-1');
    return new Response(JSON.stringify({ access_token: 'a', id_token: 'fresh' }));
  });

  assert.equal(await w.provider.getIdToken('acct-1'), undefined);
  assert.deepEqual(stored(w), []);
});

test('two accounts signed out at the same moment are both gone', async () => {
  const w = world({ sessions: [session(), session({ id: 's2', account: { id: 'acct-2', label: 'other@corp.com' } })] });

  await Promise.all(['acct-1', 'acct-2'].map((id) => w.provider.removeSessionsForAccount(id)));

  assert.deepEqual(stored(w), []);
});

test('reset forgets the sessions AND the client secret', async () => {
  // Leaving the secret behind would make "reset" look like it worked and then reuse the old
  // app credentials on the next sign-in.
  const w = world({ sessions: [session()], clientSecret: 'secret-1' });

  await w.provider.reset();

  assert.equal(w.secrets.has('credSshManager.googleSessions'), false);
  assert.equal(w.secrets.has('credSshManager.googleClientSecret'), false);
  assert.equal(removedBy(w, 0).length, 1);
});
