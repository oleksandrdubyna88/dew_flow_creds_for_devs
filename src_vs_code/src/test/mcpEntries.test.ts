import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  McpVaultSource,
  agentMayView,
  entryAccessFor,
  findUsableEntry,
  mcpEntryFor,
  preConsentedFor,
  rememberMcpConsent,
  visibleConfigDetails,
  visibleMcpEntries,
} from '../mcpEntries';
import { McpAccess, ladderKey, resolveMcpInTree } from '../mcpAccess';
import { ConsentStamp, ConsentStampStore, ConsentStamps, STAMPS_KEY, stampKey } from '../mcpConsentPolicy';
import type { TreeNode } from '../types';
import { lockSecret, readSecret } from '../secretEnvelope';
import { StoredSecret, stored } from '../storedSecret';
import { HIDDEN, HIDDEN_ENTRIES_NO_PIN, SOURCE, VISIBLE } from './unlistedWorld';

/**
 * Level 1 of the ladder: what an agent may SEE.
 *
 * <p>This is the first route in the product that hands an agent stored fields rather than
 * performing something on its behalf, so the tests are about what does NOT come back at least
 * as much as what does. Two guarantees carry the design:</p>
 *
 * <ul>
 * <li><b>Nothing appears unless a switch says so.</b> Not the entry, not its name, not the fact
 * that it exists — an unopened vault answers an empty list however much it holds. This is what
 * stands in for a bearer token on that route, so it is the assertion that must not rot.</li>
 * <li><b>No secret has a field to travel in.</b> The password, the private key, the VPN config,
 * the TOTP seed and the notes are all absent by construction; a DB connection string comes back
 * with the password stripped, because without the string the agent cannot address the database
 * and with the password it would not need to ask.</li>
 * </ul>
 *
 * <p>The shape is built field by field rather than spread-and-deleted, and one test below is
 * exactly about that: a new field on a stored record must not reach the wire because somebody
 * added it somewhere else.</p>
 */

const SECRET = 'hunter2-SUPER-SECRET';

function folder(id: string, name: string, extra: Partial<TreeNode> = {}): TreeNode {
  return { id, name, type: 'folder', parentId: null, ...extra };
}

function entity(id: string, name: string, details: Record<string, unknown>, parentId = 'f1'): TreeNode {
  return {
    id,
    name,
    type: 'entity',
    parentId,
    details: { id, name, isSshEnabled: false, ...details } as TreeNode['details'],
  };
}

function vault(nodes: readonly TreeNode[], secrets: Partial<Record<string, string>> = {}): McpVaultSource {
  const find = (id: string): TreeNode | undefined => nodes.find((n) => n.id === id);
  // Every slot answers as the keychain does: a stored secret (T5).
  const held = (key: string) => (): Thenable<StoredSecret | undefined> => Promise.resolve(stored(secrets[key]));
  return {
    getAccounts: () => [{ accountId: 'a1' }],
    getNodes: () => nodes,
    getNode: (_a, id) => find(id),
    getPassword: held('password'),
    getPrivateKey: held('privateKey'),
    getNotes: held('notes'),
    getTotp: held('totp'),
    getDbConnection: held('dbConnection'),
  };
}

test('a vault nobody has opened to agents answers an empty list', async () => {
  // The common case by a wide margin. Every entry is invisible until somebody says otherwise,
  // including every entry that existed before the feature.
  const nodes = [folder('f1', 'Databases'), entity('e1', 'orders-db', { kind: 'db', host: 'db-01' })];

  assert.deepEqual(await visibleMcpEntries(vault(nodes)), []);
});

test('an entry appears once its own switch is on, and carries its non-secret half', async () => {
  const nodes = [
    folder('f1', 'Databases', { mcp: { view: true } }),
    entity('e1', 'orders-db', {
      kind: 'db',
      dbType: 'mysql',
      host: 'db-01.example.internal',
      port: 3306,
      user: 'app',
      mcp: { view: true },
    }),
  ];

  const [entry] = await visibleMcpEntries(vault(nodes, { password: SECRET }));

  assert.equal(entry.id, 'e1');
  assert.equal(entry.name, 'orders-db');
  assert.equal(entry.kind, 'db');
  assert.equal(entry.folder, 'Databases');
  assert.equal(entry.host, 'db-01.example.internal');
  assert.equal(entry.port, 3306);
  assert.equal(entry.user, 'app');
  assert.equal(entry.hasPassword, true);
});

test('a deleted FOLDER takes its contents out of sight with it', async () => {
  const nodes = [
    folder('t', 'Trash', { isTrash: true }),
    { ...folder('f1', 'Databases', { mcp: { view: true } }), parentId: 't' },
    entity('e1', 'orders-db', { kind: 'db' }),
  ];

  assert.deepEqual(await visibleMcpEntries(vault(nodes)), []);
});

test('the connection string comes back without the password in it', async () => {
  const nodes = [folder('f1', 'DB'), entity('e1', 'orders', { kind: 'db', mcp: { view: true } })];

  const [entry] = await visibleMcpEntries(
    vault(nodes, { dbConnection: `mysql://app:${SECRET}@db-01.example.internal:3306/orders` }),
  );

  assert.ok(entry.connectionString !== undefined);
  assert.equal(entry.connectionString.includes(SECRET), false, 'the password must not be in the string');
  assert.ok(entry.connectionString.includes('db-01.example.internal'));
  assert.equal(entry.hasPassword, false, 'the password lives in the string here, not in the field');
});

test('a connection string whose password cannot be told apart is not listed, and one of SQL Server is listed without it', async () => {
  const nodes = [folder('f1', 'DB'), entity('e1', 'orders', { kind: 'db', mcp: { view: true } })];
  const listed = async (dbConnection: string): Promise<string | undefined> => (await visibleMcpEntries(vault(nodes, { dbConnection })))[0].connectionString;

  assert.equal(await listed(`Server=db-01;User Id=app;Password=${SECRET}`), 'Server=db-01;User Id=app');
  assert.match((await listed(`host=db-01 password=${SECRET}`)) ?? '', /^\(a connection string that is not shown/);
});

test('a sealed connection string is not handed to an agent as its envelope — there is no address in a wrap', async () => {
  // An entry whose MARK was lost while its connection stayed sealed (a sync took the unmarked side)
  // is visible to agents; what it holds is ciphertext, which is no connection string at all
  // (`PLAN_typed_stored_secrets.md` T3: the connection string reads through `secretOpener.plainText`).
  const sealed = await lockSecret(`mysql://app:${SECRET}@db-01.example.internal:3306/orders`, 'a1', '2468');
  assert.equal(readSecret(stored(sealed)).kind, 'locked', 'the fixture is what the parser calls sealed');
  const nodes = [folder('f1', 'DB'), entity('e1', 'orders', { kind: 'db', mcp: { view: true } })];

  const [entry] = await visibleMcpEntries(vault(nodes, { dbConnection: sealed }));

  assert.equal(entry.name, 'orders', 'precondition: the entry is visible');
  assert.equal(entry.connectionString, undefined, 'a sealed connection string reached an agent as its envelope');
});

test('no secret has a field to travel in — the whole answer is searched for each one', async () => {
  // The structural guarantee, asserted structurally: whatever the shape grows, none of these
  // five values may appear anywhere in the serialized answer.
  const nodes = [
    folder('f1', 'Everything'),
    entity('e1', 'prod', { kind: 'ssh', host: 'h', mcp: { delete: 'any' } }),
  ];

  const entries = await visibleMcpEntries(
    vault(nodes, {
      password: SECRET,
      privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----${SECRET}`,
      notes: `the note says ${SECRET}`,
      totp: `otpauth://totp/x?secret=${SECRET}`,
      dbConnection: `postgres://u:${SECRET}@h:5432/db`,
    }),
  );

  assert.equal(JSON.stringify(entries).includes(SECRET), false);
  assert.equal(entries[0].hasPassword, true);
  assert.equal(entries[0].hasNotes, true, 'that there IS a note may be said; what it says may not');
  assert.equal(entries[0].hasTotp, true);
});

/**
 * The delete rung, where a boolean is not enough.
 *
 * <p>Four of the five switches answer "is it on". Deleting has two settings, and the narrower one
 * — "only what the agent created itself" — depends on the ENTRY as well as the switch. Reading it
 * as a boolean would let an agent bin a production key on a permission somebody granted for
 * tidying up after itself.</p>
 */

test('the own-only delete scope covers what an agent created and nothing else', () => {
  const nodes = [
    folder('f1', 'F'),
    entity('mine', 'agent made this', { kind: 'ssh', mcp: { delete: 'own' }, mcpCreatedByAgent: true }),
    entity('yours', 'you made this', { kind: 'ssh', mcp: { delete: 'own' } }),
  ];
  const source = vault(nodes);

  assert.equal(findUsableEntry(source, 'mine', 'delete')?.kind, 'usable');
  assert.equal(findUsableEntry(source, 'yours', 'delete')?.kind, 'closed');
});

test('an entry an agent may USE is not one it may delete', () => {
  // The ladder at the rung that matters most: a permission to run a query is not a permission to
  // make the entry disappear.
  const nodes = [folder('f1', 'F'), entity('e1', 'prod', { kind: 'ssh', mcp: { use: true } })];
  const source = vault(nodes);

  assert.equal(findUsableEntry(source, 'e1', 'exec')?.kind, 'usable');
  assert.equal(findUsableEntry(source, 'e1', 'delete')?.kind, 'closed');
});

test('a closed verdict says WHICH switch was wanted, so the refusal can name it', () => {
  const nodes = [folder('f1', 'F'), entity('e1', 'prod', { kind: 'ssh', mcp: { use: true } })];
  const found = findUsableEntry(vault(nodes), 'e1', 'rotate');

  assert.equal(found?.kind, 'closed');
  assert.equal(found?.kind === 'closed' && found.needed, 'edit');
});

/** Two accounts, each with its own nodes: the same id can be a different node in each (X1). */
function twoAccounts(first: readonly TreeNode[], second: readonly TreeNode[]): McpVaultSource {
  const byAccount: Record<string, readonly TreeNode[]> = { a1: first, a2: second };
  return {
    ...vault([]),
    getAccounts: () => [{ accountId: 'a1' }, { accountId: 'a2' }],
    getNodes: (account) => byAccount[account] ?? [],
    getNode: (account, id) => (byAccount[account] ?? []).find((n) => n.id === id),
  };
}

/** The four verbs of L1 and G7: three that exist, and one that is not in the table (it asks for the top rung). */
const LOOKUP_ACTIONS: readonly string[] = ['exec', 'rotate', 'delete', 'frobnicate'];

test('L1: an entry that the agent may not view answers as an id that does not exist, for every action', () => {
  // The rule of the plan (rule A): the lookup names an entry, or says
  // that it exists, only when the agent may view it. No switch, an explicit empty answer, the Trash, a config: one answer.
  for (const id of HIDDEN_ENTRIES_NO_PIN) {
    for (const action of LOOKUP_ACTIONS) {
      assert.equal(findUsableEntry(SOURCE, id, action), undefined, `${id} for ${action}`);
    }
  }
});

test('G7: an entry with a PIN of its own answers undefined to a direct lookup, as before', () => {
  for (const action of LOOKUP_ACTIONS) {
    assert.equal(findUsableEntry(SOURCE, HIDDEN.entries.pin, action), undefined, action);
  }
});

/** A config entry in the folder `parentId`; the agent may view it when `mcp` says so (N8). */
function configEntry(id: string, name: string, extra: Record<string, unknown>, parentId = 'f1'): TreeNode {
  return entity(id, name, { kind: 'config', isConfig: true, configFormat: 'json', configFileName: `${name}.json`, ...extra }, parentId);
}

/** The config of the second account: the one that the agent may view and that every N8 row looks for. */
const SECOND_CONFIG = (): readonly TreeNode[] => [folder('f1', 'Open'), configEntry('c1', 'conf2', { mcp: { view: true } })];

/** What the first account holds under the id `c1` in each N8 world: three hidden configs (C1) and a visible node that is not a config (C3). */
const HIDDEN_FIRST: ReadonlyArray<readonly [string, readonly TreeNode[]]> = [
  ['no view switch', [folder('f1', 'Closed'), configEntry('c1', 'conf1', {})]],
  ['a PIN of its own', [folder('f1', 'Closed'), configEntry('c1', 'conf1', { mcp: { view: true }, pinProtected: true })]],
  ['in the Trash', [folder('t1', 'Trash', { isTrash: true }), configEntry('c1', 'conf1', { mcp: { view: true } }, 't1')]],
];

/** The two fixtures are proved first: the agent lists the config of `a2` and no node of `a1`, in each hidden world. */
async function listedIds(source: McpVaultSource): Promise<string[]> {
  return (await visibleMcpEntries(source)).map((entry) => `${entry.id}:${entry.name}`);
}

test('C1: a config that the first account hides does not stop the search — the answer is the config of the second, as if the first held no such id', async () => {
  const missing = visibleConfigDetails(twoAccounts([folder('f1', 'Open')], SECOND_CONFIG()), 'c1');
  assert.equal(missing?.name, 'conf2', 'positive control: the first account holds no c1');
  for (const [reason, first] of HIDDEN_FIRST) {
    const source = twoAccounts(first, SECOND_CONFIG());
    assert.deepEqual(await listedIds(source), ['c1:conf2'], `${reason}: the list has the config of a2 and no node of a1`);
    assert.deepEqual(visibleConfigDetails(source, 'c1'), missing, reason);
  }
});

test('L7: agentMayView is the list\'s own question, asked of one id in one account', () => {
  const noSwitchOfItsOwn = [folder('f1', 'Open', { mcp: { view: true } }), entity('e1', 'in an open folder', { kind: 'ssh' })];
  assert.equal(agentMayView(vault(noSwitchOfItsOwn), 'a1', 'e1'), true, 'a folder with view on');
  assert.equal(agentMayView(SOURCE, 'a1', VISIBLE.entryView), true, 'the fixture\'s entry that takes view from its folder');
  assert.equal(agentMayView(SOURCE, 'a1', HIDDEN.entries.none), false, 'a folder with no switch');
  assert.equal(agentMayView(SOURCE, 'a1', HIDDEN.entries.pin), false, 'a PIN of its own');
  assert.equal(agentMayView(SOURCE, 'a1', HIDDEN.entries.trash), false, 'the Trash');
  assert.equal(agentMayView(SOURCE, 'a1', 'gone'), false, 'no such node');
  const other = twoAccounts([folder('f1', 'F')], [folder('f1', 'Open', { mcp: { view: true } }), entity('only-a2', 'there', { kind: 'ssh' })]);
  assert.equal(agentMayView(other, 'a2', 'only-a2'), true, 'in the account that holds it');
  assert.equal(agentMayView(other, 'a1', 'only-a2'), false, 'an id that only another account holds');
});

test('a payment instrument opened to an agent carries no payment field, and there is no method to read one', () => {
  // The sixth direction of the parent plan's §2.5, and the only one whose answer is "nothing at all".
  //
  // Two guarantees, and the second is the one worth having. First, the entry an agent sees has no
  // payment field — no number, no CVV, no PIN, no IBAN. Second, and structurally stronger:
  // `McpVaultSource` has no reader for a payment record, so this surface CANNOT obtain one however
  // the shaping code is later edited. The absence is by construction, not by filtering, which is
  // this module's stated design — a hand-written allowlist rather than a spread, precisely so a newly
  // added field does not silently reach an agent.
  const card = entity('p1', 'Visa', {
    kind: 'payment',
    isPayment: true,
    paymentForm: 'card',
    mcp: { view: true, use: true },
  });
  const resolved = resolveMcpInTree(card, () => folder('f1', 'F', { mcp: { view: true } }));

  // The fake below declares no payment reader and still satisfies McpVaultSource — the
  // interface-level half of the claim, checked by the compiler on that line.
  const source = vault([folder('f1', 'F'), card]);

  const entry = mcpEntryFor(card, {
    resolved,
    folderName: 'F',
    hasPassword: false,
    hasPrivateKey: false,
    hasNotes: false,
    hasTotp: false,
    keepsReference: () => true,
    dependsOn: [],
  });
  assert.ok(entry !== undefined, 'the entry itself is visible — the switch says so');

  // The KIND is legitimately there — an agent that may use an entry should know what it is, and
  // "payment" is a category, not a value. What must be absent is every field that holds one.
  assert.equal(entry?.kind, 'payment');
  // The keys actually CARRYING something, not every key the shape declares — `McpEntry` names
  // `host`, `port`, `user`, `vpnType` and `scriptLanguage` for other kinds and leaves them undefined
  // here, which is the shape doing its job.
  const present = Object.entries(entry ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key)
    .sort();
  assert.deepEqual(
    present,
    ['can', 'dependsOn', 'folder', 'hasNotes', 'hasPassword', 'hasPrivateKey', 'hasTotp', 'id', 'kind', 'name'],
    'an exact allowlist rather than a search for bad words: a payment field reaching McpEntry fails HERE, ' +
      'which is the point of this module being a hand-written shape instead of a spread',
  );

  const serialized = JSON.stringify(entry);
  for (const forbidden of ['cvv', 'pin', 'iban', '4111', 'shuffledFields', 'holder', 'expiry']) {
    assert.equal(
      serialized.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `the agent surface leaked ${forbidden}: ${serialized}`,
    );
  }
  assert.equal('getPaymentRaw' in source, false, 'no reader exists on this surface, so none can be called');
});

/**
 * Whether a call's dialog has already been answered (issue #95).
 *
 * <p>Two of these are the "deleting always asks" guarantee, observed at the producer: the flag is
 * not merely ignored for a delete, it is never COMPUTED for one — so a handler that started
 * reading it could not turn a deletion quiet.</p>
 */

const QUIET_RUNGS = 'true,true,false,false,,false,false,';

/** A store holding one live stamp for `e1`, keyed the way the code keys it. */
function stampedStore(rungs = QUIET_RUNGS, at = NOW_S21): ConsentStamps {
  const held = new Map<string, unknown>([[STAMPS_KEY, { [stampKey('a1', 'e1')]: { at, rungs } }]]);
  return new ConsentStamps({
    get: <T,>(key: string): T | undefined => held.get(key) as T | undefined,
    update: (key: string, value: unknown): Thenable<void> => Promise.resolve(void held.set(key, value)),
  });
}

/** The access a usable verdict was decided from, or an empty one — keeps the assertions flat. */
function accessOf(found: ReturnType<typeof findUsableEntry>): McpAccess {
  return found?.kind === 'usable' ? found.access : {};
}

const NOW_S21 = 1_700_000_000_000;

test('an ask-every-time entry is never pre-consented, whatever is stored', () => {
  // Including a live stamp with matching rungs: the policy is read fresh and it outranks the record.
  const source = vault([folder('f1', 'F', { mcp: { use: true } }), entity('e1', 'prod', {})]);

  const found = findUsableEntry(source, 'e1', 'exec');

  assert.equal(preConsentedFor(found, stampedStore(), NOW_S21), false);
});

test('pre-consent is never COMPUTED for a delete, however the entry is set', () => {
  // The producer half of "deleting always asks". The consumer half is that the delete handler
  // never reads the flag; having both means neither alone has to be remembered.
  const source = vault([folder('f1', 'F', { mcp: { delete: 'any', ask: 'never' } }), entity('e1', 'prod', {})]);

  const found = findUsableEntry(source, 'e1', 'delete');

  assert.equal(found?.kind, 'usable', 'the fixture must actually be allowed to delete');
  assert.equal(preConsentedFor(found, stampedStore(), NOW_S21), false);
});

test('a verb nobody has heard of is treated as a delete, and is never pre-consented', () => {
  // `switchForAction` answers 'delete' for an unknown verb, so a route added to the broker and
  // forgotten in that table fails closed here too rather than inheriting a quiet path.
  const source = vault([folder('f1', 'F', { mcp: { delete: 'any', ask: 'never' } }), entity('e1', 'prod', {})]);

  const found = findUsableEntry(source, 'e1', 'teleport');

  assert.equal(preConsentedFor(found, stampedStore(), NOW_S21), false);
});

test('an every-12h entry is pre-consented only by a live stamp whose rungs match the ladder NOW', () => {
  const source = vault([folder('f1', 'F', { mcp: { use: true, ask: 'every12h' } }), entity('e1', 'prod', {})]);
  const found = findUsableEntry(source, 'e1', 'exec');
  const rungsNow = ladderKey(accessOf(found));

  assert.equal(preConsentedFor(found, stampedStore(rungsNow), NOW_S21), true);
  assert.equal(preConsentedFor(found, stampedStore('something else'), NOW_S21), false, 'a widened grant');
  assert.equal(
    preConsentedFor(found, stampedStore(rungsNow, NOW_S21 - 13 * 60 * 60_000), NOW_S21),
    false,
    'an expired window',
  );
});

/** A store a test can read back, with the counter in a closure rather than on the object. */
function countingStore(): ConsentStampStore & { stamps: () => Record<string, ConsentStamp>; writes: () => number } {
  let held: Record<string, unknown> = {};
  let written = 0;
  return {
    get: <T,>(key: string): T | undefined => held[key] as T | undefined,
    update: (key: string, value: unknown): Thenable<void> => {
      written += 1;
      held = { ...held, [key]: value };
      return Promise.resolve();
    },
    stamps: () => (held[STAMPS_KEY] ?? {}) as Record<string, ConsentStamp>,
    writes: () => written,
  };
}

test('an every-12h consent is remembered under the ladder the person was shown', async () => {
  const source = vault([folder('f1', 'F', { mcp: { use: true, ask: 'every12h' } }), entity('e1', 'prod', {})]);
  const store = countingStore();
  const expected = ladderKey(entryAccessFor(source, 'a1', 'e1') ?? {});

  await rememberMcpConsent(source, new ConsentStamps(store), 'a1', 'e1', expected, NOW_S21);

  assert.equal(store.stamps()[stampKey('a1', 'e1')]?.rungs, expected);
});

test('a grant that WIDENED while the person was answering is not remembered', async () => {
  // The escalation this guard exists for. The dialog was raised for one ladder; a sync or another
  // window widens the entry before the answer arrives. Stamping what it resolves to NOW would let
  // a later call go quiet for access nobody was ever asked about — so the answer is simply not
  // remembered, which costs one more dialog and cannot grant anything.
  const narrow = vault([folder('f1', 'F', { mcp: { use: true, ask: 'every12h' } }), entity('e1', 'prod', {})]);
  const shown = ladderKey(entryAccessFor(narrow, 'a1', 'e1') ?? {});
  const widened = vault([folder('f1', 'F', { mcp: { delete: 'any', ask: 'every12h' } }), entity('e1', 'prod', {})]);
  const store = countingStore();

  await rememberMcpConsent(widened, new ConsentStamps(store), 'a1', 'e1', shown, NOW_S21);

  assert.equal(store.writes(), 0, 'a widened grant was stamped against a dialog that never named it');
});
