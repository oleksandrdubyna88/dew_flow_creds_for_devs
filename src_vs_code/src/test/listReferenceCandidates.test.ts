import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIDDEN_REFERENCE } from '../agentNaming';
import { McpEntry, McpVaultSource, visibleMcpEntries } from '../mcpEntries';
import { stored } from '../storedSecret';
import type { EntityMetadata, TreeNode } from '../types';

/**
 * The candidates of a `creds://` token in a listed command (`research/PLAN_agent_list_fields_hidden_n1_n4_n6.md`, §2.4 and §6.10, story S6).
 *
 * <p>Each row builds two or three vaults that differ in ONE thing that the agent may not view, calls the product's own list function, and compares the
 * COMPLETE bodies with `deepEqual`: a token reads the same with that node there, with another name, and with the node taken out (so that a `parentId`
 * points to nothing). The three worlds of a row: W1 the node is there; W2 it has another name; W3 it is not there. The account is `me@x.test`; each
 * token is `creds://me@x.test/<the path>/password`.</p>
 *
 * <p><b>What these rows do not prove</b> (§6.10): the time (KG6 counts node reads for one shape); a path of more than three named folders (KD1 is the deepest
 * row); more than two accounts with one address; a vault that changes while a listing is built; the real binary (H1 carries a placeholder through it); a folder
 * that is hidden because it is in the Trash (the wall covers it).</p>
 */

const EMAIL = 'me@x.test';
const OPEN = { view: true } as const;

const folder = (id: string, name: string, parentId: string | null = null, mcp?: TreeNode['mcp']): TreeNode => ({ id, name, type: 'folder', parentId, ...(mcp === undefined ? {} : { mcp }) });

function entry(id: string, name: string, parentId: string | null, details: Partial<EntityMetadata> = {}): TreeNode {
  const base: EntityMetadata = { id, name, kind: 'ssh', isSshEnabled: true, host: 'h.example.test' };
  return { id, name, type: 'entity', parentId, details: { ...base, ...details } };
}

interface Account {
  readonly accountId: string;
  readonly email: string;
  readonly nodes: readonly TreeNode[];
}

/** A vault of accounts; `reads` counts the `getNode` calls when it is given. */
function vaultOf(accounts: readonly Account[], reads?: { count: number }): McpVaultSource {
  const nodesOf = (accountId: string): readonly TreeNode[] => accounts.find((a) => a.accountId === accountId)?.nodes ?? [];
  const none = (): Thenable<ReturnType<typeof stored>> => Promise.resolve(stored(undefined));
  return {
    getAccounts: () => accounts.map(({ accountId, email }) => ({ accountId, email })),
    getNodes: nodesOf,
    getNode: (accountId, id) => {
      if (reads !== undefined) {
        reads.count += 1;
      }
      return nodesOf(accountId).find((n) => n.id === id);
    },
    getPassword: none,
    getPrivateKey: none,
    getNotes: none,
    getTotp: none,
    getDbConnection: none,
  };
}

const ref = (path: string, address = EMAIL): string => `creds://${address}/${path}/password`;

/** The terminal entry that holds the command: it has switches of its own, so it is listed. */
const terminal = (command: string, parentId: string | null = null): TreeNode => entry('t1', 'the command', parentId, { mcp: OPEN, kind: 'terminal', isSshEnabled: false, command });

/** The complete body of the list for a vault, as the wire carries it. */
async function bodyOf(accounts: readonly Account[]): Promise<McpEntry[]> {
  return [...(await visibleMcpEntries(vaultOf(accounts)))];
}

const commandIn = (body: readonly McpEntry[]): string | undefined => body.find((row) => row.id === 't1')?.command;

/** The three worlds of a row: the complete bodies are deep-equal, and the command reads `expected` in each. */
async function assertAlike(worlds: Readonly<Record<string, readonly Account[]>>, expected: string): Promise<void> {
  const bodies = await Promise.all(Object.entries(worlds).map(async ([name, accounts]) => [name, await bodyOf(accounts)] as const));
  for (const [name, body] of bodies) {
    assert.equal(commandIn(body), expected, `${name}: the command`);
    assert.deepEqual(body, bodies[0][1], `${name}: the complete body is the body of ${bodies[0][0]}`);
  }
}

const one = (nodes: readonly TreeNode[]): readonly Account[] => [{ accountId: 'a1', email: EMAIL, nodes }];

// ---------- K1 and KG1: one folder named ----------

/** Two viewable `db`: one in an open `Team`, one with switches of its own in a folder `Team` that has no switch (W1), another name (W2), or not there (W3). */
function teamWorld(world: 'W1' | 'W2' | 'W3', command: string): readonly Account[] {
  const closedName = world === 'W2' ? 'Other' : 'Team';
  return one([
    folder('f-open', 'Team', null, OPEN),
    ...(world === 'W3' ? [] : [folder('f-closed', closedName)]),
    entry('db1', 'db', 'f-open'),
    entry('db2', 'db', 'f-closed', { mcp: OPEN }),
    terminal(command),
  ]);
}

test('K1: a viewable entry under a folder that the agent may not view is no candidate of a token that names a folder: kept, in the three worlds', async () => {
  const command = `a ${ref('Team/db')} b ${ref('TEAM/DB')}`;
  await assertAlike({ W1: teamWorld('W1', command), W2: teamWorld('W2', command), W3: teamWorld('W3', command) }, command);
});

// ---------- K2 and KG5: two folders named ----------


// ---------- KD1: three folders named ----------


test('KG3: a closed folder between two open ones: only the path that leaves it out is kept, and the closed name is in no body', async () => {
  const command = [ref('Inner/db'), ref('Outer/Inner/db'), ref('Hidden/Inner/db'), ref('Outer/Hidden/Inner/db')].join(' ');
  const world = (closed: 'there' | 'gone'): readonly Account[] =>
    one([
      folder('outer', 'Outer', null, OPEN),
      ...(closed === 'there' ? [folder('hidden', 'Hidden', 'outer', {})] : []),
      folder('inner', 'Inner', 'hidden', OPEN),
      entry('db1', 'db', 'inner', { mcp: OPEN }),
      terminal(command),
    ]);
  const expected = [ref('Inner/db'), HIDDEN_REFERENCE, HIDDEN_REFERENCE, HIDDEN_REFERENCE].join(' ');
  await assertAlike({ W1: world('there'), W3: world('gone') }, expected);
  assert.equal(JSON.stringify(await bodyOf(world('there'))).includes('Hidden'), false, 'the word Hidden is in no body');
});

// ---------- KA1 to KA3: two accounts with one address ----------

/** The second account holds a viewable `db` and the command; the first is what the world says. */
function twoAccounts(first: Account | undefined, command: string): readonly Account[] {
  const second: Account = { accountId: 'a2', email: EMAIL, nodes: [entry('db-b', 'db', null, { mcp: OPEN }), terminal(command)] };
  return first === undefined ? [second] : [first, second];
}

test('KA1: an account with the address, in which the agent may view nothing, decides nothing: kept, in each world', async () => {
  const command = ref('db');
  const mine = (email: string, nodes: readonly TreeNode[]): Account => ({ accountId: 'a0', email, nodes });
  await assertAlike(
    {
      W1: twoAccounts(mine(EMAIL, [entry('db-h', 'db', null)]), command),
      W1b: twoAccounts(mine(EMAIL, []), command),
      W1c: twoAccounts(mine('ME@X.TEST', [entry('db-h', 'db', null)]), command),
      W1d: twoAccounts(mine(EMAIL, [entry('db-b', 'db', null)]), command),
      W3: twoAccounts(undefined, command),
    },
    command,
  );
});
