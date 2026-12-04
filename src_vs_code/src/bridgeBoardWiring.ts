import * as nodePath from 'node:path';
import { type AgentHolds, type WindowHolds, heldWords, holdOnLock, windowHoldsOf } from './bridgeHoldWiring';
import * as vscode from 'vscode';
import { BoardWatch, type BoardFs, nodeBoardFs } from './bridgeBoard';
import type { BridgeSessions } from './bridgeSessions';
import { BRIDGE_OWNERS_DIR, bridgeSessionsOf } from './bridgeWiring';
import type { BridgeSource } from './bridgesSection';
import { entityKey } from './entityFlags';
import type { BridgeRowData, TreeElement } from './types';
import type { CloseOutcome } from './bridgeCloseAnywhere';
import { describeError } from './describeError';

/**
 * The wiring of the bridge board into a window (F-M7-8, `research/PLAN_bridge_every_window.md`): the watch every window runs, what a row asks
 * of it, and the Bridges section's checkbox.
 */

/** What a row needs to know of the bridges: this window's sessions, the old road's bridges, and the board. */
export interface BridgeViews {
  readonly sessions: Pick<BridgeSessions, 'has' | 'stateOf'>;
  /** The old road (§4.5 off): this window's only. */
  readonly legacyOpen: (key: string) => boolean;
  readonly watch: Pick<BoardWatch, 'all' | 'entryFor'>;
  /** The keys whose Close from the Bridges section is still running: their rows say "closing…". */
  readonly closing: ReadonlySet<string>;
  /** A held bridge's words for its row (`bridgeHoldWiring.ts`), when no window holds it. */
  readonly heldWords?: (key: string) => string | undefined;
}

/** The watch of `board`, or the empty one when the flow is off. */
function watchOf(board: { readonly watch: BoardWatch } | undefined): Pick<BoardWatch, 'all' | 'entryFor'> {
  return board === undefined ? NO_BOARD : board.watch;
}

/** The board of a window whose new flow is off: nothing is on it, so nothing of another window is drawn or offered (§4.5). */
const NO_BOARD: Pick<BoardWatch, 'all' | 'entryFor'> = { all: () => [], entryFor: () => undefined };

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
export { windowHoldsOf };

export function windowBridges(given: {
  readonly storageDir: string;
  readonly unlocked: () => boolean;
  readonly log: (line: string) => void;
  readonly legacyOpen: (key: string) => boolean;
  readonly flowOn: boolean;
  readonly tree: BridgeTree;
  /** This window's holds (`bridgeHoldWiring.ts`): a beat closes a held bridge, the row says it is held, a lock writes them. */
  readonly holds?: WindowHolds;
}): { readonly onLock: () => void; readonly agentHolds: AgentHolds | undefined; readonly sessions: BridgeSessions; readonly board: { readonly io: BoardFs; readonly watch: BoardWatch } | undefined; readonly closing: Set<string> } {
  const { tree } = given;
  const closing = new Set<string>();
  const sessions = bridgeSessionsOf(given.storageDir, given.unlocked, (key, state) => {
    given.log(`${key} ${state}`);
    tree.refresh();
    // This window's own change reaches its Bridges section without waiting for the next read of the board.
    setTimeout(() => void board?.watch.poll().catch(() => undefined), 250);
  }, heldOf(given.holds));
  // Off, no board is read at all: a row is offered Close only for what this window can close (`closeAnywhere` skips the board too).
  const board = given.flowOn ? startBridgeBoard(given.storageDir, () => tree.refresh()) : undefined;
  const views: BridgeViews = { sessions, legacyOpen: given.legacyOpen, watch: watchOf(board), closing, heldWords: heldWordsOf(given.holds) };
  tree.isBridged = (accountId, nodeId) => isBridgedAnywhere(views, accountId, nodeId);
  tree.bridgeSource = given.flowOn ? { stateOf: (accountId, nodeId) => bridgeStateAnywhere(views, accountId, nodeId), rows: () => bridgeRowsOf(views) } : undefined;
  return { onLock: onLockOf(given.holds, sessions), agentHolds: given.holds?.agent, sessions, board, closing };
}

/** Clause 5 for the beat, or none (the flow off). */
function heldOf(holds: WindowHolds | undefined): ((key: string) => boolean) | undefined {
  return holds === undefined ? undefined : (key) => holds.verdict(key).held;
}

function heldWordsOf(holds: WindowHolds | undefined): (key: string) => string | undefined {
  return (key) => (holds === undefined ? undefined : heldWords(holds.verdict(key)));
}

/** With the holds, every lock writes them first and closes what it holds (§4.7); without, a lock does what it did before. */
function onLockOf(holds: WindowHolds | undefined, sessions: BridgeSessions): () => void {
  return holds === undefined ? () => sessions.lockAll() : holdOnLock(holds.window, sessions);
}

/** Whether a bridge to the entry is held by ANY window of this PC: the row then offers Close, wherever it is looked at. */
export function isBridgedAnywhere(views: BridgeViews, accountId: string, nodeId: string): boolean {
  const key = entityKey(accountId, nodeId);
  return views.sessions.has(key) || views.legacyOpen(key) || views.watch.entryFor(key) !== undefined;
}

/** The state of that bridge: this window's own first (it is current), then the board's. `undefined` when none is held. */
export function bridgeStateAnywhere(views: BridgeViews, accountId: string, nodeId: string): string | undefined {
  const key = entityKey(accountId, nodeId);
  return views.sessions.stateOf(key) ?? legacyState(views, key) ?? boardOrHeld(views, key);
}

/** Another window's bridge as the board shows it, else the words of a held one (no window holds it). */
function boardOrHeld(views: BridgeViews, key: string): string | undefined {
  return views.watch.entryFor(key)?.state ?? views.heldWords?.(key);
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
  return views.watch.all().map((entry) => ({ key: entry.key, accountId: entry.accountId, nodeId: entry.nodeId, state: entry.state, here: views.sessions.has(entry.key), closing: views.closing.has(entry.key) }));
}

/** What the Bridges section's checkbox needs. */
export interface BridgeCheckbox {
  readonly treeView: vscode.TreeView<TreeElement>;
  /** Shared with the rows (`windowBridges`): a key in it is drawn "closing…", and a second clear of it asks nothing. */
  readonly closing: Set<string>;
  readonly closeAnywhere: (accountId: string, nodeId: string) => Promise<CloseOutcome>;
  readonly tell: (name: string, outcome: CloseOutcome) => void;
  /** A Close that threw: the log keeps the detail, the person is told it failed. */
  readonly failed: (name: string, error: unknown) => void;
  readonly nameOf: (accountId: string, nodeId: string) => string | undefined;
  readonly refresh: () => void;
}

/**
 * A cleared checkbox in the Bridges section closes that bridge. While the close runs (up to 10 s when another window holds it) the row
 * says "closing…"; afterwards the tree is drawn from the board, so a bridge still open comes back checked.
 */
export function onBridgeCheckbox(box: BridgeCheckbox): vscode.Disposable {
  return box.treeView.onDidChangeCheckboxState((event) => {
    for (const row of event.items.map(([element, state]) => clearedBridge(element, state))) {
      if (row === undefined || box.closing.has(row.key)) {
        continue;
      }
      closeRow(box, row);
    }
  });
}

function closeRow(box: BridgeCheckbox, row: BridgeRowData): void {
  const { accountId, nodeId, key } = row;
  const name = box.nameOf(accountId, nodeId) ?? key;
  box.closing.add(key);
  box.refresh();
  void box
    .closeAnywhere(accountId, nodeId)
    .then((outcome) => box.tell(name, outcome), (error: unknown) => box.failed(name, error))
    .finally(() => {
      box.closing.delete(key);
      box.refresh();
    });
}

/** What a Close that threw tells: the log line with the detail, and a warning to the person. */
export function reportCloseFailure(log: (line: string) => void): (name: string, error: unknown) => void {
  return (name, error) => {
    log(`closing the bridge to "${name}" failed: ${describeError(error)}`);
    void vscode.window.showWarningMessage(`The bridge to "${name}" could not be closed. The CredsForDevs log says why.`);
  };
}

/** What a Close tells the person, for each way it ended. */
export function tellCloseOutcome(name: string, outcome: CloseOutcome): void {
  if (outcome === 'no-answer') {
    // Not "another window holds it": a lock that could not be read gives this answer too, and then nobody knows who holds it.
    void vscode.window.showWarningMessage(`The close of the bridge to "${name}" could not be confirmed: it may still be open. If another VS Code window holds it, close it there.`);
    return;
  }
  void vscode.window.showInformationMessage(
    outcome === 'closed'
      ? `The bridge to "${name}" is closed.`
      // The row said "bridged" and nothing held it: the bridge ended between the render and the click. Say so rather than claiming a close.
      : `"${name}" had no bridge open — it had already ended.`,
  );
}
