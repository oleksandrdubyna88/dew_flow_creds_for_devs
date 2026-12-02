import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BoardWatch, HOLDER_FILE, nodeBoardFs, ownerFolderOf, writeState } from '../bridgeBoard';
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
  onBridgeCheckbox(
    treeView: { onDidChangeCheckboxState(listener: (event: { items: readonly [unknown, number][] }) => void): { dispose(): void } },
    closeAnywhere: (accountId: string, nodeId: string) => Promise<string>,
    tell: (name: string, outcome: string) => void,
    nameOf: (accountId: string, nodeId: string) => string | undefined,
    refresh: () => void,
  ): unknown;
}

interface Views {
  sessions: { has(key: string): boolean; stateOf(key: string): string | undefined };
  legacyOpen: (key: string) => boolean;
  watch: Pick<BoardWatch, 'all' | 'entryFor'>;
}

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
        window: {},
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
function views(over: Partial<Views> & { held?: Record<string, string> } = {}): Views {
  const entries = Object.entries(over.held ?? {}).map(([key, state]) => ({ key, accountId: key.split(':')[0] ?? '', nodeId: key.split(':')[1] ?? '', state, id: 'lock', folder: '/f' }));
  return {
    sessions: { has: () => false, stateOf: () => undefined },
    legacyOpen: () => false,
    watch: { all: () => entries as never, entryFor: (key: string) => entries.find((entry) => entry.key === key) as never },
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
    { key: 'a:1', accountId: 'a', nodeId: '1', state: 'open', here: true },
    { key: 'b:2', accountId: 'b', nodeId: '2', state: 'waiting', here: false },
  ]);
  assert.deepEqual(wiring.bridgeRowsOf(views()), []);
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

test('clearing a bridge row\'s checkbox closes that bridge, tells the outcome by the entry\'s name, and repaints', async () => {
  const tree = checkboxTree();
  const log: string[] = [];
  wiring.onBridgeCheckbox(tree.view, async (a, n) => (log.push(`close ${a}:${n}`), 'closed'), (name, outcome) => log.push(`tell ${name} ${outcome}`), () => 'Prod server', () => log.push('refresh'));
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(log, ['close acct:node-1', 'tell Prod server closed', 'refresh']);
});

test('a checkbox that is checked, a row that is not a bridge, and the inert row ask for no close', async () => {
  const tree = checkboxTree();
  const closed: string[] = [];
  wiring.onBridgeCheckbox(tree.view, async (a, n) => (closed.push(`${a}:${n}`), 'closed'), () => undefined, () => undefined, () => undefined);
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Checked], [{ kind: 'search' }, CHECKBOX.Unchecked], [{ kind: 'bridgeRow', row: undefined }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(closed, []);
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(closed, ['acct:node-1'], 'fixture: the same wiring does close for a cleared bridge row');
});

test('a second clear of a bridge whose close is still in flight does not ask again; once it ends the bridge can be asked again', async () => {
  const tree = checkboxTree();
  const asked: string[] = [];
  const finish: Record<string, (outcome: string) => void> = {};
  const refreshes: number[] = [];
  wiring.onBridgeCheckbox(
    tree.view,
    (a, n) => {
      asked.push(`${a}:${n}`);
      return new Promise<string>((resolve) => {
        finish[`${a}:${n}`] = resolve;
      });
    },
    () => undefined,
    () => undefined,
    () => refreshes.push(1),
  );
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.deepEqual(asked, ['acct:node-1'], 'one close in flight');
  tree.fire([{ kind: 'bridgeRow', row: row({ key: 'b:2', accountId: 'b', nodeId: '2' }) }, CHECKBOX.Unchecked]);
  assert.deepEqual(asked, ['acct:node-1', 'b:2'], 'another bridge is not held back');
  finish['acct:node-1']?.('no-answer');
  await settle();
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  assert.deepEqual(asked, ['acct:node-1', 'b:2', 'acct:node-1'], 'after it ended the row may be asked again');
  assert.ok(refreshes.length >= 1, 'and the tree was repainted');
});

test('a close that fails still repaints the tree, tells nothing, and frees the row', async () => {
  const tree = checkboxTree();
  const told: string[] = [];
  let refreshes = 0;
  let calls = 0;
  wiring.onBridgeCheckbox(tree.view, () => (calls += 1, Promise.reject(new Error('boom'))), (name) => told.push(name), () => undefined, () => (refreshes += 1));
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  await settle();
  assert.equal(refreshes, 1);
  assert.deepEqual(told, []);
  tree.fire([{ kind: 'bridgeRow', row: row() }, CHECKBOX.Unchecked]);
  assert.equal(calls, 2, 'a failed close does not leave the row stuck as in flight');
});
