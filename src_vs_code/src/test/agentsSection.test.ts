import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { ALLOW_WINDOW } from '../agentConsent';
import type { AgentKeyFacts, AgentWindow } from '../agentBoard';
import { AgentView } from '../agentView';
import { type OrgRecoveryAccess, accountContextValue } from '../orgRecoveryAccess';
import type { AgentSource } from '../agentRows';
import { clockAt } from '../requestTime';
import { stampKind } from '../entityKind';
import { ExpansionMemory, expansionKey } from '../treeExpansion';
import { entityContextValue, folderContextValue } from '../treeRowText';
import { ENTITY_KINDS, type EntityMetadata, type TreeElement, type TreeNode } from '../types';
import { World, agentEnv, agentStorage, keyEntity, realPrivateKey, storageDir, world } from './sshAgentWorld';

/**
 * The SSH Agents section (#468): what its rows say for every kind of window, and the whole road with real managers: `wireSshAgent`, the
 * real tree, the three commands, and a second window over the same folder.
 */

class Item {
  id?: string;
  description?: string;
  contextValue?: string;
  tooltip?: string;
  constructor(
    readonly label: string,
    readonly collapsibleState?: number,
  ) {}
}
class Named {
  constructor(readonly id: string) {}
}
const VSCODE = { TreeItem: Item, ThemeIcon: Named, ThemeColor: Named, TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 }, Uri: { from: (parts: object) => parts } };

type Wiring = typeof import('../sshAgentWiring');
type TreeModule = typeof import('../treeDataProvider');
type Tree = InstanceType<TreeModule['CredTreeDataProvider']>;

/** The SSH signature request every prompt here is about. */
const LOGIN = { kind: 'ssh-login', user: 'me', service: 'ssh-connection' };

const markedEntry = (id: string): TreeNode => ({ id, name: `${id} name`, type: 'entity', parentId: null, details: { ...keyEntity(id, `${id} name`), sshAgent: true } as EntityMetadata });

/** One VS Code window as `activate` joins it: the real tree and the real manager, over the vault `nodes` and the folder `dir`. */
function openWindow(t: { after(fn: () => Promise<void>): void }, given: { dir: string; keys: Record<string, string>; nodes: TreeNode[]; answers?: string[] }) {
  const w: World = world({ answers: given.answers, also: ['../sshAgentWiring', '../treeDataProvider'], vscode: VSCODE });
  const [wiring, trees] = w.modules as [Wiring, TreeModule];
  const storage = agentStorage(given) as never;
  const tree = new trees.CredTreeDataProvider(storage, {} as never);
  const context = { subscriptions: [] as { dispose(): unknown }[] };
  const vaultKeys = { noteUserActivity: () => undefined, onDidLock: () => ({ dispose: () => undefined }), isLocked: () => false, dueForAutoLock: () => false };
  const agent = wiring.wireSshAgent({ context, storage, storageDir: given.dir, envCollection: agentEnv(w) as never, vaultKeys: vaultKeys as never, provider: tree, onAddress: () => undefined });
  const close = async (): Promise<void> => void (await Promise.all(context.subscriptions.splice(0).map((one) => one.dispose())));
  t.after(close);
  return { w, tree, agent, close };
}

/** The section as it is drawn: one line for each row, children indented, a menu token list for each row that has one. */
function drawn(tree: Tree): string[] {
  const walk = (element: TreeElement, indent: string): string[] => {
    const item = tree.getTreeItem(element) as unknown as Item;
    return [`${indent}${[item.label, item.description].filter(Boolean).join(' | ')}`, ...tree.getChildren(element).flatMap((child) => walk(child, `${indent}  `))];
  };
  return tree.getChildren().filter((root) => root.kind === 'agentsRoot').flatMap((root) => walk(root, ''));
}

const keyRow = (tree: Tree): TreeElement => tree.getChildren(tree.getChildren({ kind: 'agentsRoot' })[0])[0];
const short = (fingerprint: string): string => `${fingerprint.slice(0, 11)}…`;

test('the section: one row for each window with what is known of it, its keys inside, and a menu only on the keys of this window', async () => {
  const w = world({ also: ['../treeDataProvider'], vscode: VSCODE });
  const tree = new (w.modules[0] as TreeModule).CredTreeDataProvider(agentStorage({}) as never, {} as never);
  const now = new Date(2027, 0, 1, 11, 55).getTime();
  const at = (hour: number, minute: number): number => new Date(2027, 0, 1, hour, minute).getTime();
  const print = (letter: string): string => `SHA256:${letter.repeat(43)}`;
  const key = (entityId: string, letter: string, more: Partial<AgentKeyFacts> = {}): AgentKeyFacts => ({ accountId: 'a1', entityId, fingerprint: print(letter), paused: false, ...more });
  const live = (pid: number, window: string, keys: AgentKeyFacts[], more = 0): AgentWindow => ({ kind: 'live', pid, here: pid === 1, at: now, window, socket: keys.length === 0 ? undefined : '\\\\.\\pipe\\agent', keys, more });
  const windows: AgentWindow[] = [
    { kind: 'quiet', pid: 51, at: at(11, 50) },
    { kind: 'unreported', pid: 52 },
    { kind: 'unreadable', pid: 53 },
    live(5, 'shop\napi', [key('deploy', 'A', { all: at(12, 10) }), key('test', 'B', { login: at(18, 40) }), key('strange', 'C')]),
    live(4, 'lab', [key('deploy', 'A', { all: at(11, 54) })], 2),
    live(3, 'infra', []),
    live(1, 'mine', [key('deploy', 'A', { paused: true }), key('test', 'B', { forwardedAt: at(11, 52) })]),
  ];
  const names = new Map([['deploy', 'deploy key'], ['test', 'test server']]);
  const source: AgentSource = { windows: () => windows, marked: () => ['a1', 'a2'].map((accountId) => ({ accountId, entityId: 'test' })), nameOf: (_account, id) => names.get(id), now: () => now };

  assert.deepEqual(drawn(tree), [], 'a tree nobody wired has no section');
  tree.agentSource = source;
  tree.bridgeSource = { stateOf: () => undefined, rows: () => [] };
  assert.deepEqual(tree.getChildren().map((root) => root.kind), ['bridgesRoot', 'agentsRoot', 'search', 'account']);
  assert.deepEqual(drawn(tree), [
    'SSH Agents | 7 windows, 3 unknown  ·  one signs without asking  ·  prompts paused for 1 key',
    '  This window | 2 keys  ·  none signs without asking  ·  prompts paused for 1',
    '    deploy key | prompts paused  ·  SHA256:AAAA…',
    '    test server | forwarded request seen 11:52  ·  SHA256:BBBB…',
    '    test server | marked, not loaded here', // the entry of the other account, with the same id
    '  infra | agent stopped  ·  no keys',
    '    test server | marked, not loaded there',
    '    test server | marked, not loaded there',
    '  lab | 3 keys  ·  every use asks',
    '    deploy key | SHA256:AAAA…',
    '    and 2 more keys, not listed',
    '  shop?api | 🔓 3 keys  ·  1 signs without asking until 12:10  ·  1 logs in without asking until 18:40',
    '    deploy key | 🔓 signs without asking until 12:10  ·  SHA256:AAAA…',
    '    test server | 🔓 logins without asking until 18:40  ·  SHA256:BBBB…',
    `    ${print('C')}`,
    '    test server | marked, not loaded there',
    '  VS Code window 51 | stopped reporting at 11:50, state unknown',
    '  VS Code window 52 | announces an agent, does not report; reload that window',
    '  VS Code window 53 | reports, but its details cannot be read',
  ]);

  const autumn = Date.UTC(2026, 10, 1, 6); // New York sets its clocks back at this instant
  const newYork = (instant: number): number => (instant < autumn ? -240 : -300);
  assert.equal(clockAt(Date.UTC(2026, 10, 1, 5, 15), Date.UTC(2026, 10, 1, 7, 30), newYork), '01:15', 'on the clock of that moment');

  const saved = new Map<string, unknown>();
  const store = { get: <T>(key: string, fallback?: T): T => (saved.get(key) ?? fallback) as T, update: async (key: string, value: unknown) => void saved.set(key, value) };
  const [root] = tree.getChildren().filter((one) => one.kind === 'agentsRoot');
  const [first, second] = tree.getChildren(root);
  const before = new ExpansionMemory(store);
  await before.set(expansionKey(root), true);
  await before.set(expansionKey(first), true);
  const reloaded = new ExpansionMemory(store);
  assert.deepEqual([root, first, second].map((row) => reloaded.isOpen(expansionKey(row), false)), [true, true, false], 'what was open is open after a reload');

  windows.length = 0;
  assert.deepEqual(drawn(tree), ['SSH Agents | none', '  No VS Code window serves an SSH agent']);
});

test('two windows with the same key: each action, through the row of A, changes A and leaves B; Unload keeps the mark; a key replaced before the click is left alone', async (t) => {
  const dir = storageDir();
  const pem = { k1: realPrivateKey() };
  const entry = markedEntry('k1');
  const a = openWindow(t, { dir, keys: pem, nodes: [entry], answers: [ALLOW_WINDOW, ALLOW_WINDOW] });
  await a.agent.load('a1', keyEntity('k1', 'k1 name'));

  // B is a second manager with a view of its own, under another process id: two windows cannot share the one of this test.
  const b = openWindow(t, { dir: storageDir(), keys: pem, nodes: [markedEntry('k1')], answers: [ALLOW_WINDOW] });
  await b.agent.load('a1', keyEntity('k1', 'k1 name'));
  const viewOfB = new AgentView({ agent: b.agent, storageDir: dir, pid: process.ppid, label: () => 'B', repaint: () => undefined, log: () => undefined });
  t.after(() => viewOfB.close());
  viewOfB.addressChanged(b.agent.socketPath);
  await viewOfB.publisher.run();
  const seenByB = async (): Promise<readonly AgentKeyFacts[]> => {
    await viewOfB.watch.poll();
    return viewOfB.watch.all().flatMap((one) => (one.kind === 'live' ? one.keys : []));
  };
  const until = async (what: string, ready: () => Promise<boolean>): Promise<void> => {
    for (const stop = Date.now() + 3000; !(await ready()); await new Promise((resolve) => setTimeout(resolve, 20))) {
      assert.ok(Date.now() < stop, what);
    }
  };

  const fingerprint = a.agent.loadedKeys()[0].fingerprint;
  const ask = async (one: typeof a, origin?: 'forwarded'): Promise<unknown> => one.w.server()?.confirm({ entityId: 'k1', name: 'k1 name', fingerprint }, LOGIN, undefined, undefined, 0, origin);
  await new Promise((resolve) => setTimeout(resolve, 400)); // the run that the start of the agent asked for is over
  await ask(b);
  await ask(a);
  await until('B sees the window that A opened', async () => (await seenByB()).some((key) => key.all !== undefined));
  a.agent.lockedElsewhere = () => ((a.agent.lockedElsewhere = () => 'no'), 'locked'); // a third window locks the vaults
  a.agent.windowsFor('a1', 'k1'); // any read of the windows notices it: a row that is drawn, a beat, a request
  await until('B sees that the lock ended it', async () => (await seenByB()).every((key) => key.all === undefined));
  await ask(a, 'forwarded');
  await until('B sees the window that A opened, and the forwarded request', async () => (await seenByB()).some((key) => key.all !== undefined && key.forwardedAt !== undefined));
  assert.match(drawn(a.tree)[2], /k1 name \| 🔓 signs without asking until .* {2}· {2}forwarded request seen /);

  const press = (id: string, row: TreeElement): string => {
    a.w.commands.get(`credSshManager.${id}`)?.(row);
    return a.w.infos[a.w.infos.length - 1];
  };
  const stale = keyRow(a.tree);
  assert.match(press('agentKeyAskAgain', stale), /asks for every use again/);
  assert.deepEqual([a.agent.windowsFor('a1', 'k1'), Object.keys(b.agent.windowsFor('a1', 'k1'))], [{}, ['all']]);
  await until('B sees that it ended', async () => (await seenByB()).every((key) => key.all === undefined));
  // The row of another window does nothing, also when a command reaches it without a menu.
  const told = a.w.infos.length;
  press('agentKeyUnload', { ...stale, window: { ...(stale as { window: object }).window, here: false } } as never);
  assert.deepEqual([a.agent.isLoaded('k1'), a.w.infos.length], [true, told]);

  b.agent.endWindows('k1');
  for (const one of [a, b]) {
    for (let prompts = 0; prompts < 20 && !one.agent.promptsPaused('a1', 'k1'); prompts += 1) {
      await ask(one); // nobody answers: every prompt counts
    }
  }
  assert.match(press('agentKeyResume', stale), /asks again/);
  assert.deepEqual([a.agent.promptsPaused('a1', 'k1'), b.agent.promptsPaused('a1', 'k1')], [false, true]);

  pem.k1 = realPrivateKey();
  await a.agent.load('a1', keyEntity('k1', 'k1 name'));
  assert.match(press('agentKeyUnload', stale), /has changed meanwhile/);
  assert.equal(a.agent.isLoaded('k1'), true, 'the key that replaced it is still served');
  assert.equal(a.agent.loadedKeys()[0].forwardedAt, undefined, 'and the forwarded mark went with the old one');

  assert.match(press('agentKeyUnload', keyRow(a.tree)), /still marked for the agent/);
  assert.deepEqual([a.agent.isLoaded('k1'), b.agent.isLoaded('k1')], [false, true]);
  assert.deepEqual(drawn(a.tree).slice(1, 3), ['  This window | agent stopped  ·  no keys', '    k1 name | marked, not loaded here'], 'the window stays listed until it closes');
  assert.equal(await a.agent.loadMarked(), 1, 'and the next start loads it again');
  assert.equal(drawn(a.tree)[2], `    k1 name | ${short(a.agent.loadedKeys()[0].fingerprint)}`);

  Object.assign(entry.details as EntityMetadata, { pinProtected: true });
  assert.match(press('agentKeyUnload', keyRow(a.tree)), /To serve it again, choose Remove from SSH Agent and then Add to SSH Agent/, 'a reload does not bring back a key with its own PIN');

  await a.close();
  await until('a closed window leaves the list', async () => (await viewOfB.watch.poll(), viewOfB.watch.all().length === 0));
});

test('with nothing to list the tree is empty, so that VS Code shows the welcome text; anything to list brings the rows back (#611)', () => {
  const w = world({ also: ['../treeDataProvider'], vscode: VSCODE });
  const own = { kind: 'live', pid: 1, here: true, at: 0, window: 'mine', socket: undefined, keys: [], more: 0 } as AgentWindow;
  const rows = (given: { accounts?: unknown[]; shares?: unknown[]; bridges?: unknown[]; query?: string; windows?: AgentWindow[] }): number => {
    const storage = { ...agentStorage({}), getAccounts: () => given.accounts ?? [] };
    const tree = new (w.modules[0] as TreeModule).CredTreeDataProvider(storage as never, {} as never);
    tree.sharing = { ownShares: given.shares ?? [] } as never;
    tree.agentSource = { windows: () => given.windows ?? [], marked: () => [], nameOf: () => undefined, now: () => 0 };
    tree.bridgeSource = { stateOf: () => undefined, rows: () => (given.bridges ?? []) as never };
    tree.setSearchQuery(given.query ?? '');
    const count = tree.getChildren().length;
    tree.dispose();
    return count;
  };
  assert.deepEqual([rows({}), rows({ windows: [own] })], [0, 0], 'no agent at all, and an agent without a key');
  const something = [
    { accounts: agentStorage({}).getAccounts() },
    { shares: [{}] },
    { bridges: [{}] },
    { query: 'web' },
    { windows: [{ ...own, more: 1 } as AgentWindow] },
    { windows: [own, { kind: 'unreported', pid: 2 } as AgentWindow] },
  ];
  assert.deepEqual(something.filter((given) => rows(given) === 0), []);
});

test('a company account has every item of an ordinary account, and its own beside them (#611)', () => {
  const ordinary = offered('account');
  assert.ok(ordinary.includes('removeAccount') && ordinary.includes('setAccountNasPath'), ordinary.join());
  const own = (access: OrgRecoveryAccess): string[] => offered(accountContextValue(access)).filter((one) => !ordinary.includes(one));
  for (const access of ['enrolled', 'dev', 'admin', 'officer'] as const) {
    assert.deepEqual(ordinary.filter((one) => !offered(accountContextValue(access)).includes(one)), [], access);
  }
  assert.deepEqual(own('dev'), own('enrolled'));
  assert.ok(own('officer').length > own('admin').length && own('admin').length > own('enrolled').length);
  assert.deepEqual([...new Set(offered('folder').filter((one) => ordinary.includes(one)))], ['addEntity', 'addFolder']);
});

test('no fact about a row hides a menu item whose rule does not name that fact, and the items of a folder are on every folder they belong to (#649)', () => {
  const rows = [folderValues(), entityValues(), versionValues()];
  const rules = contributes.menus['view/item/context'];
  assert.deepEqual(rules.flatMap((rule) => rows.flatMap((values) => unnamedFact(rule.when, values).map((pair) => `${placeOf(rule)}: ${pair}`))), [], 'an item comes and goes with a fact its rule does not name');
  const ofTheseRows = rules.filter(({ when }) => /:|folder|entity|revision/.test(when) && !when.includes('sshAgentKey'));
  assert.deepEqual(ofTheseRows.filter(({ when }) => !rows.flat().some((value) => shown(when, value))).map(placeOf), [], 'an item no row can ever show');

  const inMenu = ['addEntity', 'addFolder', 'folderDown', 'folderUp'];
  const own = [...inMenu, 'changeFolderType', 'addEntity inline'];
  const notOnLocked = ['addFolder', 'changeFolderType']; // of a company project: its type is not the person's, and an entry in a folder inside it could be moved out
  const on = (value: string): string[] => rules.filter((rule) => own.includes(placeOf(rule)) && shown(rule.when, value)).map(placeOf).sort();
  const expected = (value: string): string[] => (value.includes(':trashed') ? [] : own.filter((one) => !value.includes(':locked') || !notOnLocked.includes(one)).sort());
  for (const value of folderValues()) {
    assert.deepEqual(on(value), expected(value), value);
  }
  assert.deepEqual(['trashFolder', ...entityValues(), ...versionValues()].filter((value) => on(value).length > 0), [], 'the Trash itself, an entry and a kept version have none of them');
  for (const access of ['none', 'enrolled', 'dev', 'admin', 'officer'] as const) {
    assert.deepEqual(on(accountContextValue(access)), ['addEntity', 'addFolder'], access);
  }
});

test('the three actions are on the keys of this window only, no command of another row is offered there, and none is in the Command Palette', () => {
  assert.deepEqual(offered('sshAgentKey:here:paused'), ['agentKeyAskAgain', 'agentKeyResume', 'agentKeyUnload']);
  assert.deepEqual(offered('sshAgentKey:here'), ['agentKeyAskAgain', 'agentKeyUnload']);
  assert.deepEqual(['sshAgentKey', 'sshAgentKey:paused', 'sshAgentWindow', 'sshAgentsRoot', 'sshAgentNote'].flatMap(offered), []);
  for (const id of ['agentKeyAskAgain', 'agentKeyResume', 'agentKeyUnload'].map((one) => `credSshManager.${one}`)) {
    assert.ok(contributes.commands.some((one) => one.command === id), id);
    assert.ok(contributes.menus.commandPalette.some((one) => one.command === id && one.when === 'false'), id);
  }
});

interface MenuRule {
  command: string;
  group: string;
  when: string;
}
const { contributes } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
  contributes: { commands: { command: string }[]; menus: Record<string, MenuRule[]> };
};
/** What the menu of a row with this `contextValue` offers. */
const offered = (viewItem: string): string[] =>
  contributes.menus['view/item/context'].filter(({ when }) => shown(when, viewItem)).map(({ command }) => command.replace('credSshManager.', ''));
const shown = (when: string, viewItem: string): boolean => when.split('&&').map((part) => holds(part.trim(), viewItem)).every(Boolean); // each condition is read, also after a false one
/** The command, and whether it is the button on the row: one command can have both. */
const placeOf = ({ command, group }: MenuRule): string => `${command.replace('credSshManager.', '')}${group.startsWith('inline') ? ' inline' : ''}`;

/** One condition of a `when` clause, as far as the menus of this view use them. One that it cannot read is an error, never "not shown". */
function holds(condition: string, viewItem: string): boolean {
  const unwanted = /^!\((.*)\)$/.exec(condition);
  if (unwanted !== null) {
    return !holds(unwanted[1], viewItem);
  }
  const pattern = /^viewItem =~ \/((?:[^/\\]|\\.)*)\/$/.exec(condition);
  if (pattern !== null) {
    return new RegExp(pattern[1]).test(viewItem);
  }
  const values = condition.replace(/^\((.*)\)$/, '$1').split(' || ');
  assert.ok(values.every((one) => /^(view == credSshManagerView|viewItem == [\w-]+)$/.test(one)), `cannot read: ${condition}`);
  return values.some((one) => ['view == credSshManagerView', `viewItem == ${viewItem}`].includes(one));
}

/** The first two of `values` that are alike in every fact `when` names and get different answers. */
function unnamedFact(when: string, values: string[]): string[] {
  const answers = new Map<string, string>();
  const pairs = values.map((value) => {
    const named = value.split(':').filter((fact, i) => i === 0 || new RegExp(`:${fact}\\b`).test(when)).join(':');
    const alike = answers.get(named) ?? value;
    answers.set(named, alike);
    return shown(when, alike) === shown(when, value) ? '' : `${alike} and ${value} differ`;
  });
  return pairs.filter(Boolean).slice(0, 1);
}

const BOTH = [false, true];

/** Every value a folder's row can have. */
function folderValues(): string[] {
  const all = BOTH.flatMap((trashed) => BOTH.flatMap((asks) => BOTH.flatMap((locked) => (['any', 'terminal'] as const).map((type) => folderContextValue(trashed, asks, locked, type)))));
  return [...new Set(all)];
}

/** An entry's row: each kind plain, with each fact alone, with all of them, and with all but one. */
function entityValues(): string[] {
  const facts: Partial<EntityMetadata>[] = [
    { host: 'db.example.com', user: 'deploy' }, { vpnType: 'openvpn' }, { configKeyHash: 'a hash' }, { sshAgent: true },
    { hasTotp: true }, { hasMixedField: true }, { notForExport: true }, { pinProtected: true }, { expiresAt: 1 },
  ];
  const live = [0, 1, 2, 3, 4, 5, 6];
  const one = (details: EntityMetadata, on: number[]): string => {
    const [password, bridged, trashed, url, signWindow, login, paused] = live.map((i) => on.includes(i));
    return entityContextValue(details, password, bridged, trashed, url, signWindow, login, paused);
  };
  return ENTITY_KINDS.flatMap((kind) => {
    const plain = stampKind({ id: 'e1', name: 'entry', kind, isSshEnabled: false });
    const all = Object.assign({}, plain, ...facts) as EntityMetadata;
    return [one(plain, []), ...facts.map((fact) => one({ ...plain, ...fact }, [])), ...live.map((i) => one(plain, [i])), one(all, live), ...facts.map((fact) => one(Object.assign({}, plain, ...facts.filter((other) => other !== fact)) as EntityMetadata, live)), ...live.map((i) => one(all, live.filter((other) => other !== i)))];
  });
}

/** The row of a kept version: of a command, of a script, of anything else, and of one that is no longer kept. */
function versionValues(): string[] {
  const [{ revisionRowItem }] = world({ also: ['../revisionRowItem'], vscode: VSCODE }).modules as [typeof import('../revisionRowItem')];
  const heads = [undefined, {}, { isTerminal: true }, { isScript: true }].map((details) => details && { at: 0, details });
  return heads.map((head) => revisionRowItem({ kind: 'revision', accountId: 'a1', node: { id: 'e1' }, index: 0 } as never, head as never).contextValue as string);
}
