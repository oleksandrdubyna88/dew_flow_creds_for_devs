import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BoardWatch, type BoardEntry, HOLDER_FILE, nodeBoardFs, ownerFolderOf, writeState } from '../bridgeBoard';
import { BRIDGE_OWNERS_DIR } from '../bridgeWiring';
import type { SessionState } from '../bridgeSession';
import type { BridgeRowData } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The Bridges section and the green dot (F-M7-8, the owner's two asks of 2026-12-02), and what a row asks of the board (BB4). `vscode` is the
 * small stand-in the other tree tests use, with `TreeItemCheckboxState` added.
 */

const scope = cleanupScope();
after(() => scope.close());

class FakeTreeItem {
  id?: string;
  description?: string;
  contextValue?: string;
  iconPath?: unknown;
  tooltip?: unknown;
  checkboxState?: number;
  constructor(
    readonly label: string,
    readonly collapsibleState?: number,
  ) {}
}

const CHECKBOX = { Unchecked: 0, Checked: 1 };

interface SectionModule {
  readonly BRIDGE_UP_DOT: string;
  withBridgeDot(description: string, state: string | undefined): string;
  bridgeRowDescription(row: BridgeRowData): string;
  bridgeSectionChildren(rows: readonly BridgeRowData[]): { kind: string; row?: BridgeRowData }[];
  bridgesRootItem(rows: readonly BridgeRowData[], collapsible: number): FakeTreeItem;
  bridgeRowItem(row: BridgeRowData | undefined, nameOf: (accountId: string, nodeId: string) => string | undefined): FakeTreeItem;
  bridgeSectionItem(element: { kind: string; row?: BridgeRowData }, rows: readonly BridgeRowData[], collapsible: number, nameOf: (a: string, n: string) => string | undefined): FakeTreeItem;
}

interface WiringModule {
  isBridgedAnywhere(views: Views, accountId: string, nodeId: string): boolean;
  bridgeStateAnywhere(views: Views, accountId: string, nodeId: string): string | undefined;
  bridgeRowsOf(views: Views): readonly BridgeRowData[];
  onBridgeCheckbox(box: Checkbox): unknown;
  reportCloseFailure(log: (line: string) => void): (name: string, error: unknown) => void;
  tellCloseOutcome(name: string, outcome: 'closed' | 'not-open' | 'no-answer'): void;
  windowBridges(given: {
    storageDir: string;
    unlocked: () => boolean;
    log: (line: string) => void;
    legacyOpen: (key: string) => boolean;
    flowOn: boolean;
    tree: Tree;
  }): { sessions: { dispose(): void }; board: { watch: BoardWatch } | undefined; closing: Set<string> };
}

/** What the tree takes from the window's bridges (`BridgeTree`). */
interface Tree {
  isBridged: ((accountId: string, nodeId: string) => boolean) | undefined;
  bridgeSource: { stateOf(accountId: string, nodeId: string): string | undefined; rows(): readonly BridgeRowData[] } | undefined;
  refresh(): void;
}

/** What the Bridges section's checkbox needs (`BridgeCheckbox`). */
interface Checkbox {
  treeView: { onDidChangeCheckboxState(listener: (event: { items: readonly [unknown, number][] }) => void): { dispose(): void } };
  closing: Set<string>;
  closeAnywhere: (accountId: string, nodeId: string) => Promise<string>;
  tell: (name: string, outcome: string) => void;
  failed: (name: string, error: unknown) => void;
  nameOf: (accountId: string, nodeId: string) => string | undefined;
  refresh: () => void;
}

interface Views {
  sessions: { has(key: string): boolean; stateOf(key: string): string | undefined };
  legacyOpen: (key: string) => boolean;
  watch: Pick<BoardWatch, 'all' | 'entryFor'>;
  closing: ReadonlySet<string>;
}

/** What `window.showWarningMessage` was called with: the stand-in records it. */
const warnings: string[] = [];

const { section, wiring } = ((): { section: SectionModule; wiring: WiringModule } => {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  loader._load = function patched(request: string, ...rest: unknown[]): unknown {
    if (request === 'vscode') {
      return {
        TreeItem: FakeTreeItem,
        ThemeIcon: class {
          constructor(readonly id: string) {}
        },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
        TreeItemCheckboxState: CHECKBOX,
        window: { showWarningMessage: (message: string): Promise<undefined> => (warnings.push(message), Promise.resolve(undefined)) },
      };
    }
    return original.call(this, request, ...rest);
  };
  try {
    return { section: require('../bridgesSection') as SectionModule, wiring: require('../bridgeBoardWiring') as WiringModule };
  } finally {
    loader._load = original;
  }
})();

function row(over: Partial<BridgeRowData> = {}): BridgeRowData {
  return { key: 'acct:node-1', accountId: 'acct', nodeId: 'node-1', state: 'open', here: true, ...over };
}

test('withBridgeDot adds the green dot only for open: not for connecting, waiting, locked or no bridge', () => {
  assert.equal(section.BRIDGE_UP_DOT, '🟢');
  assert.equal(section.withBridgeDot('2 hosts', 'open'), '🟢 2 hosts');
  assert.equal(section.withBridgeDot('', 'open'), '🟢', 'an empty description is just the dot, with no trailing space');
  for (const state of ['connecting', 'waiting', 'locked', 'closed', undefined]) {
    assert.equal(section.withBridgeDot('2 hosts', state), '2 hosts', `state ${String(state)}: no dot`);
    assert.equal(section.withBridgeDot('', state), '');
  }
});

test('H (PLAN_bridge_m7_findings): a held bridge\'s words follow the description; the session state locked adds none, as before', () => {
  assert.equal(section.withBridgeDot('prod', 'locked: the account is blocked'), 'prod · locked: the account is blocked');
  assert.equal(section.withBridgeDot('', 'locked at 10:00; unlock or Open here to bring it back'), 'locked at 10:00; unlock or Open here to bring it back');
  assert.equal(section.withBridgeDot('prod', 'locked'), 'prod');
});

test('a row of the section is Checked, and its description names the state and which window holds it', () => {
  const here = section.bridgeRowItem(row({ here: true }), () => 'Prod server');
  assert.equal(here.label, 'Prod server');
  assert.equal(here.checkboxState, CHECKBOX.Checked, 'the checkbox is checked while the bridge is up');
  assert.equal(here.id, 'bridgeRow:acct:node-1');
  assert.equal(here.contextValue, 'bridgeRow');
  assert.equal(here.description, '🟢 open · this window');

  const elsewhere = section.bridgeRowItem(row({ here: false, state: 'open' }), () => 'Prod server');
  assert.equal(elsewhere.description, '🟢 open · another window');
  assert.equal(elsewhere.checkboxState, CHECKBOX.Checked);
});

test('a row whose Close is still running says "closing…" with no dot, whichever window holds it, and its checkbox is Unchecked', () => {
  const here = section.bridgeRowItem(row({ here: true, closing: true }), () => 'Prod server');
  assert.equal(here.description, 'closing… · this window', 'no dot: the bridge is going');
  assert.equal(here.checkboxState, CHECKBOX.Unchecked, 'the person cleared it; it is not drawn checked again while the close runs');
  const elsewhere = section.bridgeRowItem(row({ here: false, closing: true }), () => 'Prod server');
  assert.equal(elsewhere.description, 'closing… · another window');
  assert.equal(elsewhere.checkboxState, CHECKBOX.Unchecked);
  assert.equal(section.bridgeRowDescription(row({ state: 'locked', here: false, closing: true })), 'closing… · another window', 'whatever its state');
});

test('a row whose closing is false or absent is drawn as before: its state, Checked', () => {
  for (const over of [{ closing: false }, {}]) {
    const item = section.bridgeRowItem(row({ here: false, ...over }), () => 'Prod server');
    assert.equal(item.description, '🟢 open · another window', JSON.stringify(over));
    assert.equal(item.checkboxState, CHECKBOX.Checked, JSON.stringify(over));
  }
});

test('a row that is not up has no dot but is still listed and checked (it is a held bridge: clearing it closes it)', () => {
  const item = section.bridgeRowItem(row({ here: false, state: 'locked' }), () => undefined);
  assert.equal(item.description, 'locked · another window');
  assert.equal(item.checkboxState, CHECKBOX.Checked);
  assert.equal(section.bridgeRowDescription(row({ state: 'connecting', here: true })), 'connecting · this window');
});

test('an entry this window does not know is labelled by its key', () => {
  assert.equal(section.bridgeRowItem(row({ key: 'other:n-9', accountId: 'other', nodeId: 'n-9' }), () => undefined).label, 'other:n-9');
});

test('with no bridge open the section has the one inert row "No bridge is open", with no checkbox', () => {
  const children = section.bridgeSectionChildren([]);
  assert.equal(children.length, 1);
  assert.deepEqual(children[0], { kind: 'bridgeRow', row: undefined });
  const item = section.bridgeRowItem(undefined, () => undefined);
  assert.equal(item.label, 'No bridge is open');
  assert.equal(item.checkboxState, undefined, 'nothing to clear');
  assert.equal(item.contextValue, 'bridgeRowNone');
});

test('the section lists one row per bridge, in the order given', () => {
  const rows = [row({ key: 'a:1', accountId: 'a', nodeId: '1' }), row({ key: 'b:2', accountId: 'b', nodeId: '2', here: false })];
  assert.deepEqual(section.bridgeSectionChildren(rows), rows.map((one) => ({ kind: 'bridgeRow', row: one })));
});

test('the root says "none" when no bridge is held, and counts what is held and what is open otherwise', () => {
  const none = section.bridgesRootItem([], 1);
  assert.equal(none.label, 'Bridges');
  assert.equal(none.description, 'none');
  assert.equal(none.collapsibleState, 1);
  assert.equal(none.contextValue, 'bridgesRoot');

  assert.equal(section.bridgesRootItem([row()], 1).description, '🟢 1 held, 1 open');
  assert.equal(section.bridgesRootItem([row(), row({ key: 'b:2', state: 'waiting', here: false })], 1).description, '🟢 2 held, 1 open');
  assert.equal(section.bridgesRootItem([row({ state: 'connecting' })], 1).description, '1 held, 0 open', 'nothing is up: no dot on the root');
});

test('bridgeSectionItem builds the root for a bridgesRoot element and a row for a bridgeRow element', () => {
  const rows = [row()];
  const rootItem = section.bridgeSectionItem({ kind: 'bridgesRoot' }, rows, 2, () => undefined);
  assert.equal(rootItem.label, 'Bridges');
  assert.equal(rootItem.collapsibleState, 2);
  const rowItem = section.bridgeSectionItem({ kind: 'bridgeRow', row: rows[0] }, rows, 2, () => 'Name');
  assert.equal(rowItem.label, 'Name');
  assert.equal(rowItem.collapsibleState, 0, 'a row has nothing under it');
});

/** What a window sees: its own sessions, an empty old road, and a board with the given entries. */
function views(over: Partial<Views> & { held?: Record<string, SessionState> } = {}): Views {
  const entries: BoardEntry[] = Object.entries(over.held ?? {}).map(([key, state]) => ({ key, accountId: key.split(':')[0] ?? '', nodeId: key.split(':')[1] ?? '', state, id: 'lock', folder: '/f' }));
  return {
    sessions: { has: () => false, stateOf: () => undefined },
    legacyOpen: () => false,
    watch: { all: () => entries, entryFor: (key: string) => entries.find((entry) => entry.key === key) },
    closing: new Set(),
    ...over,
  };
}

test('BB4: isBridged is true for a bridge only ANOTHER window holds (the board), and false when nothing holds it', () => {
  const v = views({ held: { 'acct:node-1': 'open' } });
  assert.equal(wiring.isBridgedAnywhere(v, 'acct', 'node-1'), true, 'a board-only bridge');
  assert.equal(wiring.isBridgedAnywhere(v, 'acct', 'node-2'), false, 'another entry is not bridged');
  assert.equal(wiring.isBridgedAnywhere(views(), 'acct', 'node-1'), false);
});

test('BB4: isBridged is true for this window\'s own session and for the old road, with an empty board', () => {
  assert.equal(wiring.isBridgedAnywhere(views({ sessions: { has: (key) => key === 'acct:node-1', stateOf: () => undefined } }), 'acct', 'node-1'), true);
  assert.equal(wiring.isBridgedAnywhere(views({ legacyOpen: (key) => key === 'acct:node-1' }), 'acct', 'node-1'), true);
});

test('BB4: bridgeStateAnywhere returns the board\'s state for a board-only bridge, and undefined when none is held', () => {
  assert.equal(wiring.bridgeStateAnywhere(views({ held: { 'acct:node-1': 'open' } }), 'acct', 'node-1'), 'open');
  assert.equal(wiring.bridgeStateAnywhere(views({ held: { 'acct:node-1': 'connecting' } }), 'acct', 'node-1'), 'connecting');
  assert.equal(wiring.bridgeStateAnywhere(views(), 'acct', 'node-1'), undefined);
});

test('BB4: this window\'s own session state comes first (it is current), then the old road, then the board', () => {
  const own = views({ sessions: { has: () => true, stateOf: () => 'connecting' }, held: { 'acct:node-1': 'open' } });
  assert.equal(wiring.bridgeStateAnywhere(own, 'acct', 'node-1'), 'connecting', 'the board is up to 4 s behind this window');
  const legacy = views({ legacyOpen: () => true, held: { 'acct:node-1': 'waiting' } });
  assert.equal(wiring.bridgeStateAnywhere(legacy, 'acct', 'node-1'), 'open', 'the old road has no states: running is up');
});

test('BB4: the rows of the section are the board\'s entries, marked "here" when this window holds them', () => {
  const v = views({ sessions: { has: (key) => key === 'a:1', stateOf: () => 'open' }, held: { 'a:1': 'open', 'b:2': 'waiting' } });
  assert.deepEqual(wiring.bridgeRowsOf(v), [
    { key: 'a:1', accountId: 'a', nodeId: '1', state: 'open', here: true, closing: false },
    { key: 'b:2', accountId: 'b', nodeId: '2', state: 'waiting', here: false, closing: false },
  ]);
  assert.deepEqual(wiring.bridgeRowsOf(views()), []);
});

test('BB4: a row is marked closing exactly while its key is in the closing set, and no other row is', () => {
  const closing = new Set<string>();
  const v = views({ held: { 'a:1': 'open', 'b:2': 'open' }, closing });
  assert.deepEqual(wiring.bridgeRowsOf(v).map((one) => [one.key, one.closing]), [['a:1', false], ['b:2', false]]);
  closing.add('b:2');
  assert.deepEqual(wiring.bridgeRowsOf(v).map((one) => [one.key, one.closing]), [['a:1', false], ['b:2', true]], 'the rows read the set when asked, never a copy');
  closing.delete('b:2');
  assert.deepEqual(wiring.bridgeRowsOf(v).map((one) => [one.key, one.closing]), [['a:1', false], ['b:2', false]]);
});

test('BB4/BB5: over the real board files, a bridge another window publishes makes the row bridged, shows its state, and fills the section', async () => {
  const owners = path.join(ownedDir(scope, 'section-real-board'), 'bridge-owners');
  const io = nodeBoardFs();
  const keyA = 'acct:node-1';
  const keyB = 'acct:node-2';
  for (const [key, nodeId, id, state] of [[keyA, 'node-1', 'lock-a', 'open'], [keyB, 'node-2', 'lock-b', 'waiting']] as const) {
    const folder = ownerFolderOf(owners, key);
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id, at: Date.now() }));
    await writeState(io, folder, { id, accountId: 'acct', nodeId, state });
  }
  const watch = new BoardWatch(io, owners, () => undefined);
  await watch.poll();
  const v = views({ sessions: { has: (key) => key === keyA, stateOf: (key) => (key === keyA ? 'open' : undefined) }, watch });
  assert.equal(wiring.isBridgedAnywhere(v, 'acct', 'node-2'), true, 'held by another window only');
  assert.equal(wiring.bridgeStateAnywhere(v, 'acct', 'node-2'), 'waiting');
  assert.deepEqual(wiring.bridgeRowsOf(v).map((one) => [one.key, one.state, one.here]), [[keyA, 'open', true], [keyB, 'waiting', false]]);
  assert.equal(section.bridgesRootItem(wiring.bridgeRowsOf(v), 1).description, '🟢 2 held, 1 open');
});

/** A tree view whose checkbox event the test fires by hand. */
function checkboxTree() {
  let listener: ((event: { items: readonly [unknown, number][] }) => void) | undefined;
  return {
    view: { onDidChangeCheckboxState: (fn: typeof listener & object) => ((listener = fn), { dispose: () => undefined }) },
    fire: (...items: [unknown, number][]): void => listener?.({ items }),
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The checkbox wiring over a tree view the test fires by hand; every part not given is a no-op. */
function checkbox(tree: ReturnType<typeof checkboxTree>, over: Partial<Checkbox> = {}): Checkbox {
  const box: Checkbox = {
    treeView: tree.view,
    closing: new Set<string>(),
    closeAnywhere: () => Promise.resolve('closed'),
    tell: () => undefined,
    failed: () => undefined,
    nameOf: () => undefined,
    refresh: () => undefined,
    ...over,
  };
  wiring.onBridgeCheckbox(box);
  return box;
}

test('clearing a bridge row\'s checkbox closes that bridge, tells the outcome by the entry\'s name, and repaints at the start and at the end', async () => {
  const tree = checkboxTree();
  const log: string[] = [];
  checkbox(tree, {
    closeAnywhere: async (a, n) => (log.push(`close ${a}:${n}`), 'closed'),
    tell: (name, outcome) => log.push(`tell ${name} ${outcome}`),
    nameOf: () => 'Prod server',
    refresh: () => log.push('refresh'),
  });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(log, ['refresh', 'close acct:node-1', 'tell Prod server closed', 'refresh']);
});

test('a checkbox that is checked, a row that is not a bridge, and the inert row ask for no close', async () => {
  const tree = checkboxTree();
  const closed: string[] = [];
  checkbox(tree, { closeAnywhere: async (a, n) => (closed.push(`${a}:${n}`), 'closed') });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Checked], [{ kind: 'search' }, CHECKBOX.Unchecked], [{ kind: 'bridgeRow', row: undefined }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(closed, []);
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(closed, ['acct:node-1'], 'fixture: the same wiring does close for a cleared bridge row');
});

test('a key is in the shared closing set while its close runs, and out of it when the close ends', async () => {
  const tree = checkboxTree();
  let finish: ((outcome: string) => void) | undefined;
  const seen: boolean[] = [];
  const box = checkbox(tree, {
    closeAnywhere: () => new Promise<string>((resolve) => (finish = resolve)),
    refresh: () => seen.push(box.closing.has('acct:node-1')),
  });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  assert.equal(box.closing.has('acct:node-1'), true, 'in the set at once: the repaint at the start draws it "closing…"');
  await settle();
  assert.deepEqual(seen, [true], 'the repaint at the start saw the key in the set');
  finish?.('closed');
  await settle();
  assert.equal(box.closing.has('acct:node-1'), false);
  assert.deepEqual(seen, [true, false], 'the repaint at the end saw it out');
});

test('a row drawn from the shared closing set says "closing…" while the close runs, and its checkbox comes back after it', async () => {
  const tree = checkboxTree();
  const closing = new Set<string>();
  const v = views({ held: { 'acct:node-1': 'open' }, closing });
  let finish: ((outcome: string) => void) | undefined;
  checkbox(tree, { closing, closeAnywhere: () => new Promise<string>((resolve) => (finish = resolve)) });
  const drawn = (): BridgeRowData => wiring.bridgeRowsOf(v)[0] as BridgeRowData;
  assert.equal(section.bridgeRowItem(drawn(), () => undefined).description, '🟢 open · another window', 'fixture: before the clear it is an open row');
  tree.fire([{ kind: 'bridgeRow', row: drawn() }, CHECKBOX.Unchecked]);
  const during = section.bridgeRowItem(drawn(), () => undefined);
  assert.equal(during.description, 'closing… · another window');
  assert.equal(during.checkboxState, CHECKBOX.Unchecked);
  finish?.('no-answer');
  await settle();
  const after = section.bridgeRowItem(drawn(), () => undefined);
  assert.equal(after.description, '🟢 open · another window', 'a bridge still open is drawn as open again');
  assert.equal(after.checkboxState, CHECKBOX.Checked);
});

test('a second clear of a bridge whose close is still in flight does not ask again; once it ends the bridge can be asked again', async () => {
  const tree = checkboxTree();
  const asked: string[] = [];
  const finish: Record<string, (outcome: string) => void> = {};
  const refreshes: number[] = [];
  checkbox(tree, {
    closeAnywhere: (a, n) => {
      asked.push(`${a}:${n}`);
      return new Promise<string>((resolve) => {
        finish[`${a}:${n}`] = resolve;
      });
    },
    refresh: () => refreshes.push(1),
  });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(asked, ['acct:node-1'], 'one close in flight');
  assert.equal(refreshes.length, 1, 'and the refused second clear repainted nothing');
  tree.fire([{ kind: 'bridgeRow', row: row({ key: 'b:2', accountId: 'b', nodeId: '2' }) }, CHECKBOX.Unchecked]);
  assert.deepEqual(asked, ['acct:node-1', 'b:2'], 'another bridge is not held back');
  finish['acct:node-1']?.('no-answer');
  await settle();
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  assert.deepEqual(asked, ['acct:node-1', 'b:2', 'acct:node-1'], 'after it ended the row may be asked again');
  assert.ok(refreshes.length >= 3, 'and the tree was repainted');
});

test('a key already in the shared closing set (another close of it is running) is asked nothing', async () => {
  const tree = checkboxTree();
  const asked: string[] = [];
  checkbox(tree, { closing: new Set(['acct:node-1']), closeAnywhere: async (a, n) => (asked.push(`${a}:${n}`), 'closed') });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(asked, []);
});

test('a close that fails is reported by the failure callback (not as an outcome), repaints at the start and the end, and frees the row', async () => {
  const tree = checkboxTree();
  const told: string[] = [];
  const failed: { name: string; error: unknown }[] = [];
  const boom = new Error('boom');
  let refreshes = 0;
  let calls = 0;
  const box = checkbox(tree, {
    closeAnywhere: () => (calls += 1, Promise.reject(boom)),
    tell: (name) => told.push(name),
    failed: (name, error) => failed.push({ name, error }),
    nameOf: () => 'Prod server',
    refresh: () => (refreshes += 1),
  });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.equal(refreshes, 2, 'at the start and at the end');
  assert.deepEqual(told, [], 'no outcome is told');
  assert.deepEqual(failed, [{ name: 'Prod server', error: boom }], 'the failure names the entry and carries the error');
  assert.equal(box.closing.has('acct:node-1'), false, 'the key is freed');
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  assert.equal(calls, 2, 'a failed close does not leave the row stuck as in flight');
});

test('a close that fails for an entry this window does not know is named by its key', async () => {
  const tree = checkboxTree();
  const names: string[] = [];
  checkbox(tree, { closeAnywhere: () => Promise.reject(new Error('boom')), failed: (name) => names.push(name) });
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(names, ['acct:node-1']);
});

test('reportCloseFailure logs a line naming the entry and the error text, and warns the person', () => {
  const lines: string[] = [];
  warnings.length = 0;
  wiring.reportCloseFailure((line) => lines.push(line))('Prod server', new Error('EACCES: permission denied'));
  assert.equal(lines.length, 1);
  assert.equal(warnings.length, 1, 'the person is warned once');
  const [line = '', warning = ''] = [lines[0], warnings[0]];
  assert.ok(line.includes('Prod server'), `the line names the entry: ${line}`);
  assert.ok(line.includes('EACCES: permission denied'), 'and carries the error text (describeError)');
  assert.ok(warning.includes('Prod server'));
  assert.equal(warning.includes('EACCES'), false, 'the detail stays in the log, not in the popup');
});

test('reportCloseFailure describes a thrown value that is not an Error by its text', () => {
  const lines: string[] = [];
  wiring.reportCloseFailure((line) => lines.push(line))('Prod server', 'plain string');
  assert.ok((lines[0] ?? '').includes('plain string'));
});

/** A tree stand-in for `windowBridges`, and the owners folder of a storage folder with one bridge another window holds. */
async function windowRig(what: string, flowOn: boolean) {
  const storageDir = ownedDir(scope, what);
  const owners = path.join(storageDir, BRIDGE_OWNERS_DIR);
  const folder = ownerFolderOf(owners, 'acct:node-1');
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-other', at: Date.now() }));
  await writeState(nodeBoardFs(), folder, { id: 'lock-other', accountId: 'acct', nodeId: 'node-1', state: 'open' });
  const tree: Tree = { isBridged: undefined, bridgeSource: undefined, refresh: () => undefined };
  const made = wiring.windowBridges({ storageDir, unlocked: () => true, log: () => undefined, legacyOpen: () => false, flowOn, tree });
  return { made, tree, owners };
}

test('windowBridges with the flow on reads the board: a bridge another window wrote there is bridged here, its state is known, and its row is listed', async () => {
  const w = await windowRig('window-bridges-on', true);
  try {
    const { board } = w.made;
    const { isBridged, bridgeSource } = w.tree;
    assert.ok(board !== undefined && isBridged !== undefined && bridgeSource !== undefined, 'a board is started, and the tree is given its two sources');
    await board.watch.poll();
    assert.equal(isBridged('acct', 'node-1'), true);
    assert.equal(bridgeSource.stateOf('acct', 'node-1'), 'open');
    assert.deepEqual(bridgeSource.rows().map((one) => [one.key, one.here, one.closing]), [['acct:node-1', false, false]]);
    w.made.closing.add('acct:node-1');
    assert.deepEqual(bridgeSource.rows().map((one) => one.closing), [true], 'the set windowBridges returns is the one the rows read');
  } finally {
    w.made.board?.watch.dispose();
    w.made.sessions.dispose();
  }
});

test('windowBridges with the flow off starts no board, offers no Bridges section, and does not take a bridge another window wrote on the board for bridged here', async () => {
  const w = await windowRig('window-bridges-off', false);
  try {
    assert.equal(w.made.board, undefined, 'no board is started');
    assert.equal(w.tree.bridgeSource, undefined, 'no section');
    assert.equal(w.tree.isBridged?.('acct', 'node-1'), false, 'the board file is there, and is not read');
    assert.equal(w.tree.isBridged?.('acct', 'node-2'), false);
  } finally {
    w.made.board?.watch.dispose();
    w.made.sessions.dispose();
  }
});

test('windowBridges with the flow off still answers for this window\'s own old-road bridge', async () => {
  const storageDir = ownedDir(scope, 'window-bridges-off-legacy');
  const tree: Tree = { isBridged: undefined, bridgeSource: undefined, refresh: () => undefined };
  const made = wiring.windowBridges({ storageDir, unlocked: () => true, log: () => undefined, legacyOpen: (key) => key === 'acct:node-1', flowOn: false, tree });
  try {
    assert.equal(tree.isBridged?.('acct', 'node-1'), true);
    assert.equal(tree.isBridged?.('acct', 'node-2'), false);
  } finally {
    made.board?.watch.dispose();
    made.sessions.dispose();
  }
});

test('a close that is not confirmed says so, and does not claim that another window holds the bridge (a lock that cannot be read answers the same)', () => {
  warnings.length = 0;
  wiring.tellCloseOutcome('Prod server', 'no-answer');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /could not be confirmed/);
  assert.match(warnings[0] ?? '', /may still be open/);
  assert.doesNotMatch(warnings[0] ?? '', /is still open in another VS Code window/);
});
