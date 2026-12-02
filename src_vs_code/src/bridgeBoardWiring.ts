import * as nodePath from 'node:path';
import * as vscode from 'vscode';
import { BoardWatch, type BoardFs, nodeBoardFs } from './bridgeBoard';
import type { BridgeSessions } from './bridgeSessions';
import { BRIDGE_OWNERS_DIR, bridgeSessionsOf } from './bridgeWiring';
import type { BridgeSource } from './bridgesSection';
import { entityKey } from './entityFlags';
import type { BridgeRowData, TreeElement } from './types';
import type { CloseOutcome } from './bridgeCloseAnywhere';

/**
 * The wiring of the bridge board into a window (F-M7-8, `todo/PLAN_bridge_every_window.md`): the watch every window runs, what a row asks
 * of it, and the Bridges section's checkbox.
 */

/** What a row needs to know of the bridges: this window's sessions, the old road's bridges, and the board. */
export interface BridgeViews {
  readonly sessions: Pick<BridgeSessions, 'has' | 'stateOf'>;
  /** The old road (§4.5 off): this window's only. */
  readonly legacyOpen: (key: string) => boolean;
  readonly watch: Pick<BoardWatch, 'all' | 'entryFor'>;
}

/** The board of this PC's bridges, read every few seconds; `onChange` repaints the tree. */
export function startBridgeBoard(storageDir: string, onChange: () => void): { readonly io: BoardFs; readonly watch: BoardWatch } {
  const io = nodeBoardFs();
  const watch = new BoardWatch(io, nodePath.join(storageDir, BRIDGE_OWNERS_DIR), onChange);
  watch.start();
  return { io, watch };
}

/** What the tree takes from the window's bridges: what a row asks, and the Bridges section's source. */
export interface BridgeTree {
  isBridged: ((accountId: string, nodeId: string) => boolean) | undefined;
  bridgeSource: BridgeSource | undefined;
  refresh(): void;
}

/**
 * This window's bridges (S2: a session keeps each bridge; reconnect, Lock, Close) and the board of every window's (F-M7-8), wired into
 * the tree. Rows are answered per call, never cached: a bridge that is reconnecting or waiting for the unlock is still held. The section
 * and the dot exist only with the new flow (§4.5): off, no window writes the board, and "none" beside an old-road bridge would be false.
 */
export function windowBridges(given: {
  readonly storageDir: string;
  readonly unlocked: () => boolean;
  readonly log: (line: string) => void;
  readonly legacyOpen: (key: string) => boolean;
  readonly flowOn: boolean;
  readonly tree: BridgeTree;
}): { readonly sessions: BridgeSessions; readonly board: { readonly io: BoardFs; readonly watch: BoardWatch } } {
  const { tree } = given;
  const sessions = bridgeSessionsOf(given.storageDir, given.unlocked, (key, state) => {
    given.log(`${key} ${state}`);
    tree.refresh();
    // This window's own change reaches its Bridges section without waiting for the next read of the board.
    setTimeout(() => void board.watch.poll().catch(() => undefined), 250);
  });
  const board = startBridgeBoard(given.storageDir, () => tree.refresh());
  const views: BridgeViews = { sessions, legacyOpen: given.legacyOpen, watch: board.watch };
  tree.isBridged = (accountId, nodeId) => isBridgedAnywhere(views, accountId, nodeId);
  tree.bridgeSource = given.flowOn ? { stateOf: (accountId, nodeId) => bridgeStateAnywhere(views, accountId, nodeId), rows: () => bridgeRowsOf(views) } : undefined;
  return { sessions, board };
}

/** Whether a bridge to the entry is held by ANY window of this PC: the row then offers Close, wherever it is looked at. */
export function isBridgedAnywhere(views: BridgeViews, accountId: string, nodeId: string): boolean {
  const key = entityKey(accountId, nodeId);
  return views.sessions.has(key) || views.legacyOpen(key) || views.watch.entryFor(key) !== undefined;
}

/** The state of that bridge: this window's own first (it is current), then the board's. `undefined` when none is held. */
export function bridgeStateAnywhere(views: BridgeViews, accountId: string, nodeId: string): string | undefined {
  const key = entityKey(accountId, nodeId);
  return views.sessions.stateOf(key) ?? legacyState(views, key) ?? views.watch.entryFor(key)?.state;
}

/** The old road's bridge has no states: running is up. */
function legacyState(views: BridgeViews, key: string): string | undefined {
  return views.legacyOpen(key) ? 'open' : undefined;
}

/** The bridge of a row whose checkbox was just cleared; `undefined` for any other change. */
function clearedBridge(element: TreeElement, state: vscode.TreeItemCheckboxState): BridgeRowData | undefined {
  if (element.kind !== 'bridgeRow' || state !== vscode.TreeItemCheckboxState.Unchecked) {
    return undefined;
  }
  return element.row;
}

/** The rows of the Bridges section: every board entry, marked when this window holds it. */
export function bridgeRowsOf(views: BridgeViews): readonly BridgeRowData[] {
  return views.watch.all().map((entry) => ({ key: entry.key, accountId: entry.accountId, nodeId: entry.nodeId, state: entry.state, here: views.sessions.has(entry.key) }));
}

/** A cleared checkbox in the Bridges section closes that bridge; an unconfirmed close repaints, and the row comes back checked. */
export function onBridgeCheckbox(
  treeView: vscode.TreeView<TreeElement>,
  closeAnywhere: (accountId: string, nodeId: string) => Promise<CloseOutcome>,
  tell: (name: string, outcome: CloseOutcome) => void,
  nameOf: (accountId: string, nodeId: string) => string | undefined,
  refresh: () => void,
): vscode.Disposable {
  // A close that waits for another window takes up to 10 s; a repaint meanwhile draws the row checked, and a second clear must not ask again.
  const closing = new Set<string>();
  return treeView.onDidChangeCheckboxState((event) => {
    for (const row of event.items.map(([element, state]) => clearedBridge(element, state))) {
      if (row === undefined || closing.has(row.key)) {
        continue;
      }
      const { accountId, nodeId, key } = row;
      closing.add(key);
      void closeAnywhere(accountId, nodeId)
        .then((outcome) => tell(nameOf(accountId, nodeId) ?? key, outcome), () => undefined)
        .finally(() => {
          closing.delete(key);
          refresh();
        });
    }
  });
}

/** What a Close tells the person, for each way it ended. */
export function tellCloseOutcome(name: string, outcome: CloseOutcome): void {
  if (outcome === 'no-answer') {
    void vscode.window.showWarningMessage(`The bridge to "${name}" is still open in another VS Code window: that window did not answer. Close it there, or close that window.`);
    return;
  }
  void vscode.window.showInformationMessage(
    outcome === 'closed'
      ? `The bridge to "${name}" is closed.`
      // The row said "bridged" and nothing held it: the bridge ended between the render and the click. Say so rather than claiming a close.
      : `"${name}" had no bridge open — it had already ended.`,
  );
}
