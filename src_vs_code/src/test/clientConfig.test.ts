import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ClientConfigCache,
  isSafeAdvertisedScope,
  resolveMicrosoftScope,
} from '../clientConfig';

/**
 * The goal this serves, in the operator's words: a developer signs in, points at
 * the server, and is done. No settings.json, no pasted scope, nothing to run.
 *
 * So the discovery step has to be invisible when it works and harmless when it
 * does not — a server that never answers must leave sign-in exactly where it was,
 * not break it.
 */

function fetcher(responses: Record<string, { ok: boolean; body?: unknown }>) {
  const calls: string[] = [];
  return {
    calls,
    fetch: async (url: string) => {
      calls.push(url);
      const hit = responses[url];
      if (hit === undefined) {
        throw new Error('unreachable');
      }
      return { ok: hit.ok, json: async () => hit.body };
    },
  };
}

test('the scope the server advertises is used, so nobody configures anything', async () => {
  const f = fetcher({
    'https://vault.corp.com/api/client-config': {
      ok: true,
      body: { microsoftScope: 'api://abc/vault.access' },
    },
  });
  const cache = new ClientConfigCache(f.fetch);

  const config = await cache.forLocation('https://vault.corp.com');

  assert.equal(config?.microsoftScope, 'api://abc/vault.access');
});

test('a server-advertised first-party scope is refused — the confused-deputy guard', () => {
  // The server names the scope, the extension mints a token for it and hands it BACK to
  // that server. If the server could name a Graph scope, it would get a Graph token for
  // the user. Only an app-specific api://…/scope is honoured.
  assert.equal(isSafeAdvertisedScope('api://d0757763-25f7/vault.access'), true);
  assert.equal(isSafeAdvertisedScope('api://contoso.com/api/vault.access'), true);
  assert.equal(isSafeAdvertisedScope('https://graph.microsoft.com/User.Read'), false);
  assert.equal(isSafeAdvertisedScope('User.Read'), false);
  assert.equal(isSafeAdvertisedScope('.default'), false);
  assert.equal(isSafeAdvertisedScope('api://x/scope with space'), false);
  assert.equal(isSafeAdvertisedScope(''), false);
});

test('an advertised Graph scope is dropped, and the explicit setting still wins', () => {
  assert.equal(resolveMicrosoftScope(undefined, 'https://graph.microsoft.com/.default'), '');
  assert.equal(resolveMicrosoftScope(undefined, 'User.Read'), '');
  // A typed value is trusted even when the server tries to advertise a Graph scope.
  assert.equal(
    resolveMicrosoftScope('api://mine/vault.access', 'https://graph.microsoft.com/.default'),
    'api://mine/vault.access',
  );
});

test('the cache does not even fetch a scope over plaintext http to a remote host', async () => {
  // If load() short-circuits, the fetcher is never called — proven by it throwing if it is.
  const f = fetcher({});
  const cache = new ClientConfigCache(f.fetch);

  assert.equal(await cache.forLocation('http://vault.corp.com'), undefined);
  assert.deepEqual(f.calls, []); // no request left the machine
});
