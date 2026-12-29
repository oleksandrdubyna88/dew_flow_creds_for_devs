import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIDDEN_DEPENDENCY, HIDDEN_REFERENCE } from '../agentNaming';
import type { McpAccess } from '../mcpAccess';
import { McpEntry, McpVaultSource, visibleMcpEntries } from '../mcpEntries';
import { stored } from '../storedSecret';
import type { EntityMetadata, TreeNode } from '../types';

/**
 * The list answers name no node that the agent may not view (`research/PLAN_agent_list_fields_hidden_n1_n4_n6.md`, §6).
 *
 * <p>Each row builds its own small vault and calls the product's own list function: no row reads a source file. A hidden node has a
 * name and an id that a plain text search finds, so a row that asserts "the body holds no hidden name" can fail. The pair rows (E1 to
 * E4) compare the two whole bodies of two vaults that differ in one thing: the second node is hidden in the first, and not there in
 * the second (rule A of `research/PLAN_agent_refusal_names_unlisted_entry.md`).</p>
 *
 * <p><b>What these rows do not prove</b> (§6.9): a real window with a real `creds-mcp` and a real agent (H1 runs the real binary over
 * a stub window, the class test runs the real broker over a test vault); free text (a command, a name or a host that a person typed can
 * hold any word, also the name of another entry); Windows; the four translations of the help; the time of a hidden node and of a
 * missing id, because the pair rows compare bodies, not durations.</p>
 */

/** Every switch on: the node is hidden for another reason (the Trash, a PIN), not for want of a switch. */
const ALL: McpAccess = { view: true, use: true, edit: true, create: true, delete: 'any', folderCreate: true, folderEdit: true, folderDelete: 'any' };

function folder(id: string, name: string, extra: Partial<TreeNode> = {}): TreeNode {
  return { id, name, type: 'folder', parentId: null, ...extra };
}

function entry(id: string, name: string, details: Partial<EntityMetadata> = {}, parentId: string | null = null): TreeNode {
  const base: EntityMetadata = { id, name, kind: 'ssh', isSshEnabled: true, host: 'h.example.test' };
  return { id, name, type: 'entity', parentId, details: { ...base, ...details } };
}

interface Account {
  readonly accountId: string;
  readonly email: string;
  readonly nodes: readonly TreeNode[];
}

/** A vault of one or more accounts; no secret is stored anywhere. */
function vaultOf(...accounts: readonly Account[]): McpVaultSource {
  const nodesOf = (accountId: string): readonly TreeNode[] => accounts.find((a) => a.accountId === accountId)?.nodes ?? [];
  const none = (): Thenable<ReturnType<typeof stored>> => Promise.resolve(stored(undefined));
  return {
    getAccounts: () => accounts.map(({ accountId, email }) => ({ accountId, email })),
    getNodes: nodesOf,
    getNode: (accountId, id) => nodesOf(accountId).find((n) => n.id === id),
    getPassword: none,
    getPrivateKey: none,
    getNotes: none,
    getTotp: none,
    getDbConnection: none,
  };
}

const EMAIL = 'me@x.test';

/** A vault of one account `a1`. */
const vault = (nodes: readonly TreeNode[]): McpVaultSource => vaultOf({ accountId: 'a1', email: EMAIL, nodes });

/** The rows of the list, by id. */
async function rowsOf(source: McpVaultSource): Promise<Map<string, McpEntry>> {
  return new Map((await visibleMcpEntries(source)).map((row) => [row.id, row]));
}

async function rowOf(source: McpVaultSource, id: string): Promise<McpEntry> {
  const row = (await rowsOf(source)).get(id);
  assert.notEqual(row, undefined, `the list has no row ${id}`);
  return row as McpEntry;
}

/** No text of a hidden node is anywhere in the body of the list. */
async function assertBodyHolds(source: McpVaultSource, hidden: readonly string[]): Promise<void> {
  const body = JSON.stringify(await visibleMcpEntries(source));
  assert.deepEqual(hidden.filter((text) => body.includes(text)), [], 'the body of the list holds the name or the id of a hidden node');
}

// ---------- S1 · N1, `dependsOn` ----------

/** The entry that the agent may view, which depends on the ids in `needs`. */
const needy = (needs: readonly string[], extra: readonly TreeNode[]): McpVaultSource =>
  vault([entry('e1', 'needy', { mcp: { view: true }, dependsOn: [...needs] }), ...extra]);

test('D4: one dependency that the agent may view, then three that it may not: its name, then ONE placeholder, at the end', async () => {
  const source = needy(
    ['h1', 'v1', 'h2', 'h3'],
    [
      entry('h1', 'DEP-hidden-1'),
      entry('v1', 'DEP-visible', { mcp: { view: true } }),
      entry('h2', 'DEP-hidden-2', { mcp: ALL, pinProtected: true }),
      folder('t1', 'Trash', { isTrash: true, mcp: ALL }),
      entry('h3', 'DEP-hidden-3', { mcp: ALL }, 't1'),
    ],
  );
  assert.deepEqual((await rowOf(source, 'e1')).dependsOn, ['DEP-visible', HIDDEN_DEPENDENCY]);
  await assertBodyHolds(source, ['DEP-hidden-1', 'DEP-hidden-2', 'DEP-hidden-3', 'h1', 'h2', 'h3']);
});

test('E1: a hidden dependency and an id that no node has give the same body of the list', async () => {
  const hidden = needy(['d1'], [entry('d1', 'DEP-no-switch-name')]);
  const missing = needy(['d1'], []);
  assert.deepEqual(await visibleMcpEntries(hidden), await visibleMcpEntries(missing));
});

test('DG2: the wall is asked in the entry\'s own account: an id that a second account holds as an entry the agent may view is not named, and the row is exactly the placeholder', async () => {
  const own: Account = { accountId: 'a1', email: EMAIL, nodes: [entry('e1', 'needy', { mcp: { view: true }, dependsOn: ['shared-id'] })] };
  const other: Account = { accountId: 'a2', email: 'you@x.test', nodes: [entry('shared-id', 'DEP-in-other-account', { mcp: { view: true } })] };
  const source = vaultOf(own, other);
  const row = await rowOf(source, 'e1');
  assert.deepEqual(row.dependsOn, [HIDDEN_DEPENDENCY], 'the id is not in the entry\'s own account, so it reads as a dependency that is not open, and the name of the other account\'s entry is not there');
});

// ---------- S1 · the Remote Bridge never serves the placeholder (X1) ----------





// ---------- S2 · N4, `folder` ----------

/** A folder that the agent may view: `view` on. */
const OPEN = { view: true } as const;


// ---------- S3 · N5, `command` ----------

/** The terminal entry that holds `command`, in a world: it has switches of its own, so it is listed. */
const terminal = (id: string, command: string): TreeNode => entry(id, `terminal ${id}`, { mcp: OPEN, kind: 'terminal', isSshEnabled: false, command });

/** Hidden: no switch (`H`), a PIN of its own, the Trash, and a folder with no switch (`HF`). Viewable: `V` in an open folder, `V2` with switches of its own in `HF`. */
const HID = { entry: 'Hid-entry', pin: 'Hid-pin', trashed: 'Hid-trashed', folder: 'Hid-folder' } as const;
const VIS = { entry: 'Vis-entry', two: 'Vis-two', folder: 'Open-folder' } as const;

const hiddenEntry = entry('h', HID.entry);
const hiddenFolder = folder('hf', HID.folder);

/** The nodes that every row of S3 has, but `hiddenEntry` and `hiddenFolder`, which the pair rows take out. */
const COMMON: readonly TreeNode[] = [
  folder('of', VIS.folder, { mcp: OPEN }),
  entry('v', VIS.entry, {}, 'of'),
  entry('p', HID.pin, { mcp: ALL, pinProtected: true }),
  folder('tr', 'Trash', { isTrash: true, mcp: ALL }),
  entry('tr1', HID.trashed, { mcp: ALL }, 'tr'),
];

const SECOND = entry('v2', VIS.two, { mcp: OPEN }, 'hf');

const HIDDEN_WORDS = [HID.entry, HID.pin, HID.trashed, HID.folder];

/** The command of the terminal entry `t1` in the list, for a world and a stored command. */
async function listedCommand(command: string, nodes: readonly TreeNode[] = [hiddenEntry, hiddenFolder, SECOND]): Promise<string | undefined> {
  return (await rowOf(vault([...COMMON, ...nodes, terminal('t1', command)]), 't1')).command;
}

const ref = (path: string, field = 'password', account = EMAIL): string => `creds://${account}/${path}/${field}`;

test('R6: a token that the parser does not read is replaced, also when it starts with a name that the agent may view', async () => {
  for (const token of [`creds://${EMAIL}/${VIS.entry}`, ref(VIS.entry, 'salary'), ref(VIS.entry, 'Password'), `${ref(VIS.entry)}.`]) {
    assert.equal(await listedCommand(token), HIDDEN_REFERENCE, token);
  }
});

test('R7: the scheme in any letter case is a reference for the list, and the decision is the one of R1', async () => {
  assert.equal(await listedCommand(`CREDS://${EMAIL}/${HID.entry}/password`), HIDDEN_REFERENCE);
  assert.equal(await listedCommand(`Creds://ME@X.TEST/${HID.entry.toLowerCase()}/password`), HIDDEN_REFERENCE);
});

/** The two whole bodies of the list for a pair of worlds, and the text of the hidden words in them. */
async function pair(command: string, without: readonly TreeNode[], withIt: readonly TreeNode[]): Promise<{ equal: boolean; leaked: string[]; commands: [string | undefined, string | undefined] }> {
  const [a, b] = [vault([...COMMON, ...withIt, terminal('t1', command)]), vault([...COMMON, ...without, terminal('t1', command)])];
  const [bodyA, bodyB] = [await visibleMcpEntries(a), await visibleMcpEntries(b)];
  const text = JSON.stringify([bodyA, bodyB]);
  assert.deepEqual(bodyA, bodyB, 'the two bodies are deep-equal');
  return { equal: true, leaked: HIDDEN_WORDS.filter((word) => text.includes(word)), commands: [bodyA.find((r) => r.id === 't1')?.command, bodyB.find((r) => r.id === 't1')?.command] };
}

test('E3: a hidden entry and a missing one, a hidden folder and a missing one, a hidden twin and no twin, give the same body; a reference that names no hidden folder is kept in both', async () => {
  const one = await pair(`run ${ref(HID.entry)}`, [hiddenFolder, SECOND], [hiddenEntry, hiddenFolder, SECOND]);
  assert.deepEqual(one.leaked, [], 'pair (1): the name of the hidden entry is in neither body');
  assert.deepEqual(one.commands, [`run ${HIDDEN_REFERENCE}`, `run ${HIDDEN_REFERENCE}`]);
  const two = await pair(ref(`${HID.folder}/${VIS.two}`), [{ ...SECOND, parentId: 'hf' }], [hiddenFolder, SECOND]);
  assert.deepEqual(two.leaked, [], 'pair (2): the name of the hidden folder is in neither body');
  assert.deepEqual(two.commands, [HIDDEN_REFERENCE, HIDDEN_REFERENCE]);
  const three = await pair(ref(VIS.two), [{ ...SECOND, parentId: 'hf' }], [hiddenFolder, SECOND]);
  assert.deepEqual(three.leaked, [], 'pair (3): the name of the hidden folder is in neither body');
  assert.deepEqual(three.commands, [ref(VIS.two), ref(VIS.two)], 'pair (3): the shorter reference is kept in both');
  const twin = entry('tw1', 'Vis-twin', { mcp: OPEN });
  const four = await pair(ref('Vis-twin'), [twin], [twin, entry('tw2', 'Vis-twin')]);
  assert.deepEqual(four.commands, [ref('Vis-twin'), ref('Vis-twin')], 'pair (4): a hidden twin and no twin give the same body, and the reference to the viewable one is kept in both');
});

// ---------- S4 · N6, `parent` ----------







