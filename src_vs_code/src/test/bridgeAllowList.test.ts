import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGE_NOT_SERVED, BRIDGE_ROUTES, BRIDGE_UNKNOWN_PATH, bridgeRouteRefusal, refusedOnBridge } from '../bridgeAllowList';
import { BridgeContext } from '../bridgeContext';
import { ErrorCode } from '../brokerProtocol';

/**
 * The allow-list of a Remote Bridge (E1.2's table of one route, filled by E1.3): default deny, every contract
 * route named, and the table able to notice a route it has never seen.
 */

const CONTEXT: BridgeContext = { bridgeId: 'b1', accountId: 'a1', serverEntityId: 'e1', serverName: 'prod', target: '', remoteOs: undefined };

function spies(): { headers: [string, string][]; answers: [ErrorCode, string][]; res: { setHeader(n: string, v: string): void }; respond(c: ErrorCode, m: string): void } {
  const headers: [string, string][] = [];
  const answers: [ErrorCode, string][] = [];
  return {
    headers,
    answers,
    res: { setHeader: (name, value) => void headers.push([name, value]) },
    respond: (code, message) => void answers.push([code, message]),
  };
}

/**
 * What a bridge may do, written out — deliberately NOT derived from the table. This is the authorization
 * decision itself, and a test that took its expectation from the thing it checks would agree with a third
 * served route. Adding one is a change to this list, in the same commit, and a reviewer reads it.
 */
const SERVED: readonly string[] = [
  'GET /v1/health',
  'GET /v1/mcp/kinds',
  'GET /v1/mcp/kind-help',
  'GET /v1/aliases',
  'GET /v1/mcp/entries',
  'GET /v1/mcp/config-snippet',
  'GET /v1/mcp/folders',
  'POST /v1/mcp/use/exec',
  'POST /v1/mcp/use/query',
  'POST /v1/mcp/use/run',
  'POST /v1/alias/exec',
  'POST /v1/alias/query',
  'POST /v1/alias/run',
  'POST /v1/use/exec',
  'POST /v1/use/query',
  'POST /v1/use/run',
];

/** The served routes that touch the vault, and so go through the wall. */
const WALLED: readonly string[] = SERVED.filter((route) => !['GET /v1/health', 'GET /v1/mcp/kinds', 'GET /v1/mcp/kind-help'].includes(route));

const named = (route: { method: string; path: string }): string => `${route.method} ${route.path}`;

test('the table serves exactly the routes the authorization decision names, and walls every one that reaches the vault', () => {
  const served = BRIDGE_ROUTES.filter((route) => route.decision.served);
  assert.deepEqual(served.map(named).sort(), [...SERVED].sort());
  const walled = served.filter((route) => route.decision.served && route.decision.walled).map(named);
  assert.deepEqual(walled.sort(), [...WALLED].sort());
  for (const route of BRIDGE_ROUTES) {
    assert.ok(route.decision.why.length > 10, `${named(route)} says why`);
  }
});

test('row 11 and 12: terminal, up, down, rotate, delete, create, the folder verbs and the config read are not served (run is, since S4: the entry decides where)', () => {
  for (const route of ['/v1/use/run', '/v1/alias/run', '/v1/mcp/use/run']) {
    assert.equal(bridgeRouteRefusal('POST', route), undefined, `${route} is served: decideRunSite refuses per entry, before any dialog`);
  }
  const refused = [
    '/v1/use/terminal', '/v1/use/up', '/v1/use/down', '/v1/alias/terminal', '/v1/alias/up', '/v1/alias/down',
    '/v1/mcp/use/terminal', '/v1/mcp/use/up', '/v1/mcp/use/down', '/v1/mcp/use/rotate', '/v1/mcp/use/endSession', '/v1/mcp/use/putImage',
    '/v1/config/read', '/v1/mcp/create', '/v1/mcp/delete', '/v1/mcp/folder/create', '/v1/mcp/folder/edit', '/v1/mcp/folder/delete',
  ];
  for (const route of refused) {
    assert.deepEqual(bridgeRouteRefusal('POST', route), { code: 'not_supported', message: BRIDGE_NOT_SERVED }, route);
  }
});

test('row 13: any other method or path is refused with the sentence that promises nothing, whether or not such a route exists', () => {
  const refused: [string | undefined, string][] = [
    ['POST', '/v1/health'], ['HEAD', '/v1/health'], ['get', '/v1/health'], [undefined, '/v1/health'], ['GET', '/v1/health/'], ['GET', '/v1/health/x'],
    ['GET', '/v1/use/exec'], ['GET', '/v1/alias/exec'], ['GET', '/v1/mcp/use/exec'], ['GET', '/v1/use/exportEnv'], ['PUT', '/v1/use/exec'],
    ['POST', '/v1/aliases'], ['POST', '/v1/mcp/entries'], ['POST', '/v1/mcp/folders'], ['POST', '/v1/mcp/config-snippet'],
    ['POST', '/v1/use/Exec'], ['POST', '/v1/use/exec/'], ['POST', '/v1/use/'], ['POST', '/v1/use/exec?x=1'], ['POST', '/V1/use/exec'],
    ['POST', '/v1/use/future'], ['POST', '/v1/mcp/use/future'], ['POST', '/v1/alias/future'], ['GET', '/v1/mcp/future'],
    ['GET', '/v1/nope'], ['GET', '/'], ['GET', ''], ['DELETE', '/v1/mcp/delete'],
  ];
  for (const [method, route] of refused) {
    assert.deepEqual(bridgeRouteRefusal(method, route), { code: 'not_supported', message: BRIDGE_UNKNOWN_PATH }, `${String(method)} ${route}`);
  }
});

test('D14: on a bridge, a served route passes and anything else is refused with Connection: close', () => {
  const served = spies();
  assert.equal(refusedOnBridge(CONTEXT, 'GET', '/v1/health', served.res, served.respond), false);
  assert.equal(refusedOnBridge(CONTEXT, 'POST', '/v1/use/exec', served.res, served.respond), false);
  assert.deepEqual([served.headers, served.answers], [[], []]);

  const refused = spies();
  assert.equal(refusedOnBridge(CONTEXT, 'POST', '/v1/use/terminal', refused.res, refused.respond), true);
  assert.deepEqual(refused.headers, [['Connection', 'close']]);
  assert.deepEqual(refused.answers, [['not_supported', BRIDGE_NOT_SERVED]]);
});




