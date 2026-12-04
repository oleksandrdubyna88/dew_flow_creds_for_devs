import * as vscode from 'vscode';
import type { BridgeRowData, TreeElement } from './types';

/**
 * The Bridges section (the owner, 2026-12-02; `research/PLAN_bridge_every_window.md`): a root above the Search row that lists every bridge
 * held on this PC, whichever VS Code window holds it (the board of `bridgeBoard.ts`). Each row has a checkbox; clearing it closes that
 * bridge (`extension.ts`, the tree view's checkbox event). And the green dot an entry's row shows while its bridge is up.
 */

/** What the tree asks of the bridges (set by the extension, `bridgeBoardWiring.ts`). */
export interface BridgeSource {
  /** The state of the bridge to an entry, held by ANY window of this PC; `undefined` when none is held. */
  stateOf(accountId: string, nodeId: string): string | undefined;
  /** Every bridge held on this PC, for the section. */
  rows(): readonly BridgeRowData[];
}

/** The mark right of an entry's name while its bridge is up. Only `open`: connecting, waiting and locked are not up. */
export const BRIDGE_UP_DOT = '🟢';

/** `description` with the dot in front when `state` is `open`; unchanged otherwise. */
export function withBridgeDot(description: string, state: string | undefined): string {
  if (isHeldWords(state)) {
    // A held bridge (`bridgeHoldWiring.ts`, `heldWords`): no window holds it, and the row says why and what brings it back.
    return [description, state].filter((part) => part !== '').join(' · ');
  }
  if (state !== 'open') {
    return description;
  }
  return description === '' ? BRIDGE_UP_DOT : `${BRIDGE_UP_DOT} ${description}`;
}

function isHeldWords(state: string | undefined): state is string {
  // Not the session state `locked` (this window's own bridge waiting for the unlock): only the held words, which say more after it.
  return state !== undefined && state !== 'locked' && state.startsWith('locked');
}

/** What a row of the section says right of the name: the dot when up, the state, and which window holds it. */
export function bridgeRowDescription(row: BridgeRowData): string {
  if (row.closing === true) {
    return `closing… · ${row.here ? 'this window' : 'another window'}`;
  }
  return withBridgeDot(`${row.state} · ${row.here ? 'this window' : 'another window'}`, row.state);
}

/** The section's rows: one per bridge, or the one inert row when none is held. */
export function bridgeSectionChildren(rows: readonly BridgeRowData[]): TreeElement[] {
  return rows.length === 0 ? [{ kind: 'bridgeRow', row: undefined }] : rows.map((row) => ({ kind: 'bridgeRow' as const, row }));
}

/** The item of a row of the section: its root, or one bridge. */
export function bridgeSectionItem(
  element: Extract<TreeElement, { kind: 'bridgesRoot' | 'bridgeRow' }>,
  rows: readonly BridgeRowData[],
  collapsible: vscode.TreeItemCollapsibleState,
  nameOf: (accountId: string, nodeId: string) => string | undefined,
): vscode.TreeItem {
  return element.kind === 'bridgesRoot' ? bridgesRootItem(rows, collapsible) : bridgeRowItem(element.row, nameOf);
}

export function bridgesRootItem(rows: readonly BridgeRowData[], collapsible: vscode.TreeItemCollapsibleState): vscode.TreeItem {
  const item = new vscode.TreeItem('Bridges', collapsible);
  item.id = 'bridgesRoot';
  item.contextValue = 'bridgesRoot';
  item.iconPath = new vscode.ThemeIcon('plug');
  const up = rows.filter((row) => row.state === 'open').length;
  item.description = withBridgeDot(rows.length === 0 ? 'none' : `${rows.length} held, ${up} open`, up > 0 ? 'open' : undefined);
  item.tooltip = 'Every Remote Bridge held on this computer, by any VS Code window. Clear a checkbox to close that bridge.';
  return item;
}

/** A held bridge is checked; one whose Close is still running is not. */
function checkboxOf(row: BridgeRowData): vscode.TreeItemCheckboxState {
  return row.closing === true ? vscode.TreeItemCheckboxState.Unchecked : vscode.TreeItemCheckboxState.Checked;
}

/** One row of the section. `nameOf` finds the entry's name in this window's vault; the key stands in when this window does not know it. */
export function bridgeRowItem(row: BridgeRowData | undefined, nameOf: (accountId: string, nodeId: string) => string | undefined): vscode.TreeItem {
  if (row === undefined) {
    const none = new vscode.TreeItem('No bridge is open', vscode.TreeItemCollapsibleState.None);
    none.id = 'bridgeRow:none';
    none.contextValue = 'bridgeRowNone';
    return none;
  }
  const item = new vscode.TreeItem(nameOf(row.accountId, row.nodeId) ?? row.key, vscode.TreeItemCollapsibleState.None);
  item.id = `bridgeRow:${row.key}`;
  item.contextValue = 'bridgeRow';
  item.description = bridgeRowDescription(row);
  item.checkboxState = checkboxOf(row);
  item.tooltip = `${row.here ? 'This window' : 'Another VS Code window'} holds this bridge (${row.state}). Clear the checkbox to close it.`;
  return item;
}
