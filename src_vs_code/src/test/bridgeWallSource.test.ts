import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadBridgeModules } from './bridgeModules';
import { wallSuppliersOf } from '../bridgeWallSource';
import type { EntityMetadata, TreeNode } from '../types';
import { BRIDGED_DB_PROFILES, type DbProfileRow } from '../bridgedDbProfile';
import { BRIDGE_USE_REFUSED } from '../bridgeScope';
import { DR1, OWN_CLIENT_NOT_HERE } from '../bridgedDbSentences';
import type { McpVaultSource } from '../mcpEntries';

/**
 * The wall's suppliers as production wires them (Amendment 2, W1): everything of a `BridgeWallSource` that comes from the
 * vault, over one `McpVaultSource`. The wall world of the scenarios builds its wall from this function and defines none of
 * the four itself, so S22, S23 and L4 exercise what E2 will wire and not a copy that could drift.
 */

const { scope: { AGENT_FORWARD_REFUSED }, runPlan: { referenceTextsOf } } = loadBridgeModules();

/** The gate the suppliers are given: the production table, which serves no pair, on this system. */
const GATE = { profiles: BRIDGED_DB_PROFILES, platform: process.platform };

/** A vault of one entry with the details a test chooses; every secret reader is absent, as the suppliers must not need them. */
function vaultWith(details: Partial<EntityMetadata>): McpVaultSource {
  const node: TreeNode = { id: 'e1', name: 'prod', type: 'entity', parentId: null, details: { id: 'e1', name: 'prod', kind: 'ssh', ...details } as EntityMetadata };
  const none = (): Thenable<undefined> => Promise.resolve(undefined);
  return {
    getAccounts: () => [{ accountId: 'a1' }],
    getNodes: () => [node],
    getNode: (_account, id) => (id === 'e1' ? node : undefined),
    getPassword: none, getPrivateKey: none, getNotes: none, getTotp: none, getDbConnection: none,
  };
}

test('W1: storedTexts is referenceTextsOf the live entity — a command and its arguments, a script and its variables', () => {
  const command = { command: 'deploy creds://a@x.test/F/e/password', commandArgs: [{ value: '--flag' }, { value: 'creds://a@x.test/F/f/password', disabled: true }] };
  assert.deepEqual(wallSuppliersOf(vaultWith(command), GATE).storedTexts('a1', 'e1'), referenceTextsOf(command));
  assert.deepEqual(wallSuppliersOf(vaultWith(command), GATE).storedTexts('a1', 'e1'), ['deploy creds://a@x.test/F/e/password', '--flag', 'creds://a@x.test/F/f/password']);
  const script = { isScript: true, script: 'run ${A}', scriptVars: [{ name: 'A', value: 'creds://a@x.test/F/e/password' }] };
  assert.deepEqual(wallSuppliersOf(vaultWith(script), GATE).storedTexts('a1', 'e1'), referenceTextsOf(script));
  assert.deepEqual(wallSuppliersOf(vaultWith(script), GATE).storedTexts('a1', 'e1'), ['run ${A}', 'creds://a@x.test/F/e/password']);
});

test('W1: storedTexts reads the entity of the account it is asked about, not another account\'s of the same id', () => {
  const entity = (command: string): TreeNode => ({ id: 'e1', name: 'prod', type: 'entity', parentId: null, details: { id: 'e1', name: 'prod', kind: 'ssh', command } as EntityMetadata });
  const nodes: Record<string, TreeNode> = { a1: entity('one'), a2: entity('two') };
  const none = (): Thenable<undefined> => Promise.resolve(undefined);
  const vault: McpVaultSource = {
    getAccounts: () => [{ accountId: 'a2' }, { accountId: 'a1' }],
    getNodes: (account) => [nodes[account]],
    getNode: (account, id) => (id === 'e1' ? nodes[account] : undefined),
    getPassword: none, getPrivateKey: none, getNotes: none, getTotp: none, getDbConnection: none,
  };
  assert.deepEqual(wallSuppliersOf(vault, GATE).storedTexts('a1', 'e1'), ['one']);
  assert.deepEqual(wallSuppliersOf(vault, GATE).storedTexts('a2', 'e1'), ['two']);
});

/* ---------------------------------------------------------------------------------------------------------------
 * E1.7 V5 (§S7.8, BW3): the wall's entry refusal for a database entry whose pair the table does not serve
 * ------------------------------------------------------------------------------------------------------------- */

const SERVES_PSQL: readonly DbProfileRow[] = [{ client: 'psql', platform: 'linux', served: true }];
const AT_LINUX = (profiles: readonly DbProfileRow[]): { profiles: readonly DbProfileRow[]; platform: NodeJS.Platform } => ({ profiles, platform: 'linux' });

/** A vault of one entry that counts every read of its stored connection: the wall may read the entry's details and never that. */
function countingVault(details: Partial<EntityMetadata>, reads: { count: number }): McpVaultSource {
  const vault = vaultWith(details);
  return {
    ...vault,
    getDbConnection: (accountId, entityId) => {
      reads.count += 1;
      return vault.getDbConnection(accountId, entityId);
    },
  };
}

test('BW3 (V5, T79): a database entry whose pair the table does not serve is refused with the code not_supported, the generic message and DR1 as its detail; one whose pair it serves, a database entry with no type and an entry that forwards the agent are not', () => {
  const reads = { count: 0 };
  const refusal = (details: Partial<EntityMetadata>, profiles: readonly DbProfileRow[], platform: NodeJS.Platform = 'linux'): ReturnType<ReturnType<typeof wallSuppliersOf>['entryRefusal']> =>
    wallSuppliersOf(countingVault(details, reads), { profiles, platform }).entryRefusal('a1', 'e1');

  assert.deepEqual(refusal({ kind: 'db', dbType: 'postgres' }, []), { code: 'not_supported', message: BRIDGE_USE_REFUSED('prod'), detail: DR1('psql', 'linux') }, 'an unserved psql');
  assert.deepEqual(refusal({ kind: 'db', dbType: 'mysql' }, SERVES_PSQL), { code: 'not_supported', message: BRIDGE_USE_REFUSED('prod'), detail: DR1('mysql', 'linux') }, 'a served psql does not serve mysql');
  assert.deepEqual(refusal({ kind: 'db', dbType: 'mssql' }, SERVES_PSQL, 'win32'), { code: 'not_supported', message: BRIDGE_USE_REFUSED('prod'), detail: DR1('sqlcmd', 'win32') }, 'nor does Linux serve Windows');
  assert.equal(refusal({ kind: 'db', dbType: 'mongodb' }, []), undefined, 'a type the extension asks itself needs no client');
  assert.deepEqual(refusal({ kind: 'db', dbType: 'mongodb' }, [], 'darwin'), { code: 'not_supported', message: BRIDGE_USE_REFUSED('prod'), detail: OWN_CLIENT_NOT_HERE('mongodb', 'darwin') }, 'but a system where that was measured');
  assert.equal(refusal({ kind: 'db', dbType: 'postgres' }, SERVES_PSQL), undefined, 'a served pair is not refused');
  assert.equal(refusal({ kind: 'db' }, []), undefined, 'a database entry with no type: nothing');
  assert.equal(refusal({ kind: 'ssh' }, []), undefined, 'an entry of another kind: nothing');
  assert.deepEqual(refusal({ kind: 'ssh', agentForward: true }, []), { code: 'denied', message: AGENT_FORWARD_REFUSED('prod') }, 'the agent-forwarding refusal, as today, with no detail');
  assert.deepEqual(refusal({ kind: 'db', dbType: 'postgres', agentForward: true }, []), { code: 'denied', message: AGENT_FORWARD_REFUSED('prod') }, 'and it comes first');
  assert.equal(wallSuppliersOf(vaultWith({ kind: 'db', dbType: 'postgres' }), AT_LINUX([])).entryRefusal('a1', 'nobody'), undefined, 'an entry that is not there is not refused by this');
  assert.equal(reads.count, 0, 'the stored connection was never read');
});
