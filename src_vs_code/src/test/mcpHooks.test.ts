import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { ConsentStampStore } from '../mcpConsentPolicy';
import type { McpUseLookup } from '../brokerRequests';
import type { McpVaultSource } from '../mcpEntries';
import type { McpAskPolicy } from '../mcpAccess';
import type { TreeNode } from '../types';

/**
 * Where issue #95 becomes true in a real window (S2.4).
 *
 * <p>Everything before this story is reachable only from a test: the door reads `preConsented`,
 * the ceiling bounds the quiet path, the stamp store knows how to remember — and the window hands
 * the broker a lookup with no store and no clock, so `preConsented` is always false and a person's
 * answer is never written down. One factory closes that, and these are the properties it has to
 * have.</p>
 *
 * <p>The one that matters most is the round trip: <b>the side that READS a stamp and the side that
 * WRITES one must mean the same store.</b> The second is subtler and is why the store is memoized
 * rather than constructed per caller: two `ConsentStamps` over one `Memento` are two `SerialQueue`s,
 * and a queue each is how two concurrent writes both compose onto the map they read before either
 * ran, so one of them is lost. Reading a store and sharing a queue are different guarantees and
 * they get different tests — a test that only reads back would pass with the memo deleted.</p>
 */

const NOW = 1_700_000_000_000;
const A1 = 'a1';
const E1 = 'e1';
const E2 = 'e2';

interface Hooks {
  resolveMcpUse: (entryId: string, action: string, server?: { accountId: string; serverEntityId: string }) => McpUseLookup;
  rememberMcpConsent: (accountId: string, entityId: string, rungs: string, serverEntityId?: string) => Promise<void>;
}

interface Factory {
  mcpUseHooks: (
    storage: Pick<McpVaultSource, 'getAccounts' | 'getNode'>,
    state: ConsentStampStore,
    now?: () => number,
  ) => Hooks;
}

/**
 * The module, freshly loaded.
 *
 * <p>`loadWithVscode` evicts the whole graph, so every call here is a NEW module — and a new memo
 * with it, since the memo is module state in `mcpConsentPolicy.ts`. That is why the two tests about
 * sharing take the module ONCE and call the factory twice. Production loads it once, for the
 * window's life.</p>
 */
function factory(): Factory {
  return loadWithVscode<Factory>('../mcpHooks', { window: {} });
}

/** A `Memento` that holds what it was given, and reports which keys were actually written. */
function memento(defer = false): ConsentStampStore & { keys: () => string[] } {
  const held = new Map<string, unknown>();
  return {
    keys: () => [...held.keys()],
    get: <T,>(key: string): T | undefined => held.get(key) as T | undefined,
    update: (key: string, value: unknown): Thenable<void> =>
      defer
        ? new Promise<void>((resolve) => {
            setImmediate(() => {
              held.set(key, value);
              resolve();
            });
          })
        : Promise.resolve(void held.set(key, value)),
  };
}

/** One folder and two entries, built as `TreeNode`s rather than cast into them. */
function vault(ask?: McpAskPolicy): Pick<McpVaultSource, 'getAccounts' | 'getNode'> {
  const folder: TreeNode = {
    id: 'f1',
    name: 'Agents',
    type: 'folder',
    parentId: null,
    mcp: ask === undefined ? { use: true } : { use: true, ask },
  };
  const nodes: TreeNode[] = [folder, entry(E1, 'prod'), entry(E2, 'staging')];
  return {
    getAccounts: () => [{ accountId: A1 }],
    getNode: (_accountId: string, id: string) => nodes.find((node) => node.id === id),
  };
}

function entry(id: string, name: string): TreeNode {
  return {
    id,
    name,
    type: 'entity',
    parentId: 'f1',
    details: { id, name, kind: 'ssh', isSshEnabled: true },
  };
}

/** The usable verdict, or a failure that says what came back instead — so no assertion reads a union. */
function usable(lookup: McpUseLookup): { preConsented?: boolean; rungs?: string } {
  if (lookup !== undefined && lookup.kind === 'usable') {
    return lookup;
  }
  return assert.fail(`the lookup answered ${kindOf(lookup)}`);
}

function kindOf(lookup: McpUseLookup): string {
  return lookup === undefined ? 'nothing' : lookup.kind;
}

/** The ladder this window resolved, which is what a stamp has to be recorded against. */
function rungsOf(hooks: Hooks, entryId = E1): string {
  return usable(hooks.resolveMcpUse(entryId, 'exec')).rungs ?? '';
}





/* ---------------------------------------------------------------------------------------------------------------
 * E1.4 — a stamp given through a Remote Bridge is that server's alone (C6, Q1, Q2)
 * ------------------------------------------------------------------------------------------------------------- */

const SERVER_A = { accountId: A1, serverEntityId: 'server-A' };
const SERVER_B = { accountId: A1, serverEntityId: 'server-B' };

test('C6: the lookup reads the stamp of the server it is given — A is quiet after A\'s answer, B and the local door ask', async () => {
  const state = memento();
  const hooks = factory().mcpUseHooks(vault('every12h'), state, () => NOW);
  await hooks.rememberMcpConsent(A1, E1, rungsOf(hooks), 'server-A');

  assert.equal(usable(hooks.resolveMcpUse(E1, 'exec', SERVER_A)).preConsented, true, 'A was answered');
  assert.equal(usable(hooks.resolveMcpUse(E1, 'exec', SERVER_B)).preConsented, false, 'B was not');
  assert.equal(usable(hooks.resolveMcpUse(E1, 'exec')).preConsented, false, 'and neither was local use');
});

test('C6, reversed: a local answer silences neither server', async () => {
  const state = memento();
  const hooks = factory().mcpUseHooks(vault('every12h'), state, () => NOW);
  await hooks.rememberMcpConsent(A1, E1, rungsOf(hooks));

  assert.equal(usable(hooks.resolveMcpUse(E1, 'exec')).preConsented, true, 'the fixture: local use is quiet');
  assert.equal(usable(hooks.resolveMcpUse(E1, 'exec', SERVER_A)).preConsented, false, 'server A still asks');
  assert.equal(usable(hooks.resolveMcpUse(E1, 'exec', SERVER_B)).preConsented, false, 'and so does B');
});
