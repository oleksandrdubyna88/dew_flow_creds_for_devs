import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BoardWatch, HOLDER_FILE, nodeBoardFs, ownerFolderOf, writeState } from '../bridgeBoard';
import { BRIDGE_OWNERS_DIR } from '../bridgeWiring';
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
    sshRuns: (key: string) => boolean;
    tree: Tree;
  }): { sessions: { dispose(): void }; board: { watch: BoardWatch }; closing: Set<string> };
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
  sshRuns: (key: string) => boolean;
  watch: Pick<BoardWatch, 'all' | 'entryFor'>;
  closing: ReadonlySet<string>;
}

/** What `window.showWarningMessage` was called with: the stand-in records it. */
const warnings: string[] = [];

const { wiring } = ((): { section: SectionModule; wiring: WiringModule } => {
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

/** A tree stand-in for `windowBridges`, and the owners folder of a storage folder with one bridge another window holds. */
async function windowRig(what: string, sshRuns: (key: string) => boolean = () => false) {
  const storageDir = ownedDir(scope, what);
  const owners = path.join(storageDir, BRIDGE_OWNERS_DIR);
  const folder = ownerFolderOf(owners, 'acct:node-1');
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-other', at: Date.now() }));
  await writeState(nodeBoardFs(), folder, { id: 'lock-other', accountId: 'acct', nodeId: 'node-1', state: 'open' });
  const tree: Tree = { isBridged: undefined, bridgeSource: undefined, refresh: () => undefined };
  const made = wiring.windowBridges({ storageDir, unlocked: () => true, log: () => undefined, sshRuns, tree });
  return { made, tree, owners };
}

test('windowBridges reads the board: a bridge another window wrote there is bridged here, its state is known, and its row is listed', async () => {
  const w = await windowRig('window-bridges');
  try {
    const { board } = w.made;
    const { isBridged, bridgeSource } = w.tree;
    assert.ok(isBridged !== undefined && bridgeSource !== undefined, 'the tree is given its two sources');
    await board.watch.poll();
    assert.equal(isBridged('acct', 'node-1'), true);
    assert.equal(bridgeSource.stateOf('acct', 'node-1'), 'open');
    assert.deepEqual(bridgeSource.rows().map((one) => [one.key, one.here, one.closing]), [['acct:node-1', false, false]]);
    w.made.closing.add('acct:node-1');
    assert.deepEqual(bridgeSource.rows().map((one) => one.closing), [true], 'the set windowBridges returns is the one the rows read');
  } finally {
    w.made.board.watch.dispose();
    w.made.sessions.dispose();
  }
});

test('a bridge ssh that outlives its closed session is still shown as open: a Close during the first connection ends it some seconds later', async () => {
  const w = await windowRig('window-bridges-ssh', (key) => key === 'acct:node-2');
  try {
    const { isBridged, bridgeSource } = w.tree;
    assert.ok(isBridged !== undefined && bridgeSource !== undefined);
    assert.deepEqual([isBridged('acct', 'node-2'), bridgeSource.stateOf('acct', 'node-2')], [true, 'open']);
    assert.deepEqual([isBridged('acct', 'node-3'), bridgeSource.stateOf('acct', 'node-3')], [false, undefined]);
  } finally {
    w.made.board.watch.dispose();
    w.made.sessions.dispose();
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
