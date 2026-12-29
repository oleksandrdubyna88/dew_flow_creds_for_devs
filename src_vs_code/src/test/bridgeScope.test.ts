import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BridgeContext } from '../bridgeContext';
import type { BridgeScopes as BridgeScopesT, BridgeWallSource, ScopeFile } from '../bridgeScope';
import { readRouteBody } from '../brokerReadRoutes';
import type { McpUseLookup } from '../brokerRequests';
import { NO_SUPPLIERS, SCOPES_TEST_DIR, loadBridgeModules, memoryScopeFs, memoryScopes, present, put } from './bridgeModules';

/**
 * The scope store and the door view (E1.3, S13 and S17, and the view's own behaviour).
 *
 * <p>Pure, driven over fakes: what these show is what each wrapped function does with a scope read at the moment
 * it is called. The real broker is in `bridgeScopeWalk.test.ts`.</p>
 */

const M = loadBridgeModules();
const { NO_SCOPE, doorView } = M.scope;

const A1 = 'a1';
const S1 = 'server1';
const CTX: BridgeContext = { bridgeId: 'b1', accountId: A1, serverEntityId: S1, serverName: 'prod server', target: '', remoteOs: undefined };

/** A scope over a fresh store, holding `entries` for (a1, server1). */
async function wallWith(entries: string[], quiet = false): Promise<BridgeWallSource> {
  const scopes = memoryScopes(M, () => 1_000);
  await put(scopes, A1, S1, entries, quiet);
  return { scopes, storedTexts: () => [], refSource: { accounts: () => [], entities: () => [] }, ...NO_SUPPLIERS };
}

/** The file a well-behaved writer leaves for (a1, server1), as text. */
const GOOD: ScopeFile = { v: 1, accountId: A1, serverEntityId: S1, entries: ['e1'], quiet: true, revision: 'rev-3', at: 1 };

/** The scopes over a disk holding `text` as the file of (a1, server1). */
function holding(text: string): BridgeScopesT {
  const io = memoryScopeFs();
  io.held.set(`${SCOPES_TEST_DIR}/${M.scope.scopeFileName(A1, S1)}`, text);
  return memoryScopes(M, () => 1, io);
}

test('S17: a malformed file, in any of its parts, is an empty scope at NO_SCOPE with quiet off', () => {
  const bad: unknown[] = [
    'junk', 5, null, [], { ...GOOD, entries: 'e1' }, { ...GOOD, entries: [1, 2] }, { ...GOOD, entries: ['e1', 7] }, { ...GOOD, quiet: 'yes' },
    { ...GOOD, at: 'now' }, { ...GOOD, v: 2 }, { ...GOOD, v: undefined }, { ...GOOD, revision: 1 }, { ...GOOD, revision: '' }, { ...GOOD, revision: NO_SCOPE }, { ...GOOD, revision: undefined }, { ...GOOD, revision: null },
    { ...GOOD, accountId: undefined }, { ...GOOD, serverEntityId: 7 },
    { ...GOOD, accountId: 'a2' }, { ...GOOD, serverEntityId: 'server2' },
  ];
  for (const record of bad) {
    for (const text of [JSON.stringify(record), `${JSON.stringify(record)}{`]) {
      const scope = holding(text).read(A1, S1);
      assert.equal(scope.entries.size, 0, text);
      assert.equal(scope.quiet, false, text);
      assert.equal(scope.revision, NO_SCOPE, text);
    }
  }
  assert.equal(holding('').read(A1, S1).revision, NO_SCOPE, 'an empty file');
  const control = holding(JSON.stringify(GOOD)).read(A1, S1);
  assert.deepEqual([...control.entries], ['e1'], 'positive control: the well-formed file reads');
  assert.equal(control.quiet, true);
  assert.equal(control.revision, 'rev-3');
});



type Server = { accountId: string; serverEntityId: string };

/** A real lookup's arms, scripted by id, recording how it was asked. */
function scriptedLookup(): { real: (id: string, action: string, server?: Server) => McpUseLookup; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const target = (accountId: string, entityId: string) => ({ accountId, entityId, entityName: entityId, kind: 'ssh' });
  const answers: Record<string, McpUseLookup> = {
    in: { kind: 'usable', target: target(A1, 'in'), preConsented: true, rungs: 'quiet' },
    out: { kind: 'usable', target: target(A1, 'out'), preConsented: true, rungs: 'quiet' },
    'closed-in': { kind: 'closed', entityName: 'in', needed: 'use' },
    'closed-out': { kind: 'closed', entityName: 'out', needed: 'use' },
    // Same id as an entry in scope, other account: the narrowing should never let it in, and `admits` must not either.
    'in-other-account': { kind: 'usable', target: target('a2', 'in-other-account') },
  };
  return {
    calls,
    real: (id, action, server) => {
      calls.push([id, action, server]);
      return answers[id];
    },
  };
}


test('E1.4 resolveUse: quiet is read from the scope at each call — turning it off takes the next call back to asking, and on again back to the policy', async () => {
  const wall = await wallWith(['in'], true);
  const resolve = present(doorView(CTX, wall).resolveUse(scriptedLookup().real), 'a resolver');
  const quietOf = (): unknown => (resolve('in', 'exec') as { preConsented?: boolean; rungs?: string } | undefined);
  assert.equal((quietOf() as { preConsented: boolean }).preConsented, true);
  await put(wall.scopes, A1, S1, ['in'], false);
  assert.deepEqual(quietOf(), { kind: 'usable', target: { accountId: A1, entityId: 'in', entityName: 'in', kind: 'ssh' }, preConsented: false, rungs: '', remembers: false, quiet: false }, 'off: not pre-consented and no fingerprint to record a stamp under');
  await put(wall.scopes, A1, S1, ['in'], true);
  assert.equal((quietOf() as { preConsented: boolean }).preConsented, true);
});

type Target = { accountId: string; entityId: string; entityName: string; kind: string };

test('sources.aliases (Amendment 6 review): a row is built by name — a field planted on a hook row is not served, through doorView and readRouteBody', async () => {
  const view = doorView(CTX, await wallWith(['in']));
  const target: Target = { accountId: A1, entityId: 'in', entityName: 'in', kind: 'ssh' };
  const planted = { name: 'mine', kind: 'ssh', entityId: 'in', keyPath: '/planted/zq-key' };
  const body = await readRouteBody('/v1/aliases', view.sources({ aliases: () => [planted] }, () => target));
  assert.equal(JSON.stringify(body), JSON.stringify({ aliases: [{ name: 'mine', kind: 'ssh' }] }));
});

/* ---------------------------------------------------------------------------------------------------------------
 * The strict read (parent §4.2, the re-review for epoch 6): only ENOENT is an absent file, and `set` alone is strict
 * ------------------------------------------------------------------------------------------------------------- */


