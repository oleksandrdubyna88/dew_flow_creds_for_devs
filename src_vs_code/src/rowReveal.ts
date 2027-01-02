import type { TreeItem } from 'vscode';
import { ARRIVAL_WINDOW_MS, ArrivalHighlights } from './arrivalHighlight';
import type { TreeElement, TreeNode } from './types';

/**
 * Brings a row to about the middle of the view and tints it (#640): a row that has just arrived, and the row that was found when
 * a search ends.
 *
 * <p>`TreeView.reveal` scrolls as little as it can, so a row from far away ends at an edge of the view, and nothing says how high
 * the view is. So the rows around it are revealed first, from the farthest pair to the nearest. A pair that does not fit into the
 * view pushes the row off the middle, the first pair that fits puts it right, and a nearer one then moves nothing. With these
 * distances the row ends near the middle of every view of 9 to 100 rows, unless it is near an end of the tree.</p>
 */
const AROUND = [38, 25, 15, 9, 4];

type NodeRow = Extract<TreeElement, { kind: 'node' }>;

interface RevealOptions {
  readonly select: boolean;
  readonly focus: boolean;
  readonly expand?: boolean;
}

export interface RowRevealHost {
  readonly view: { readonly selection: readonly TreeElement[]; reveal(element: TreeElement, options: RevealOptions): PromiseLike<void> };
  readonly tree: { readonly searchQuery: string; getChildren(element?: TreeElement): TreeElement[]; getTreeItem(element: TreeElement): Pick<TreeItem, 'collapsibleState'> };
  readonly nodeOf: (accountId: string, id: string) => TreeNode | undefined;
  readonly arrivals: ArrivalHighlights;
  readonly repaintTints: () => void;
}

/** Answers once the row is on the screen; that it then moves to the middle is not waited for. A later row, a click on another one and a new search end that. */
export function rowReveals(host: RowRevealHost): (accountId: string, id: string) => Promise<void> {
  let latest: NodeRow | undefined;
  return async (accountId, id) => {
    const node = host.nodeOf(accountId, id);
    if (node === undefined) {
      return;
    }
    const row: NodeRow = { kind: 'node', accountId, node };
    latest = row;
    // Best effort: a row that cannot be shown must not fail what put it there.
    await quietly(() => host.view.reveal(row, { select: true, focus: true, expand: true }));
    tint(host, row);
    const filter = host.tree.searchQuery;
    void quietly(() => toTheMiddle(host, row, () => latest === row && host.tree.searchQuery === filter && !wentElsewhere(host, row)));
  };
}

async function quietly(work: () => PromiseLike<void>): Promise<void> {
  try {
    await work();
  } catch {
    // said above
  }
}

/** The person has selected another row since. */
function wentElsewhere({ view }: RowRevealHost, row: NodeRow): boolean {
  return view.selection.length > 0 && !view.selection.some((one) => isRow(one, row));
}

function isRow(one: TreeElement, { accountId, node }: NodeRow): boolean {
  return one.kind === 'node' && one.accountId === accountId && one.node.id === node.id;
}

/** From the moment the row can be seen; the second repaint takes the tint away again. */
function tint({ arrivals, repaintTints }: RowRevealHost, { accountId, node }: NodeRow): void {
  arrivals.sweep(Date.now());
  arrivals.announce(accountId, node.id, Date.now());
  repaintTints();
  setTimeout(repaintTints, ARRIVAL_WINDOW_MS + 100).unref();
}

async function toTheMiddle({ view, tree }: RowRevealHost, row: NodeRow, stillWanted: () => boolean): Promise<void> {
  for (const one of rowsAround(openRows(tree), row)) {
    if (!stillWanted()) {
      return;
    }
    await quietly(() => view.reveal(one, { select: false, focus: false }));
  }
}

/** What to reveal after the row itself, in this order. */
export function rowsAround(rows: readonly TreeElement[], row: NodeRow): readonly NodeRow[] {
  const at = rows.findIndex((one) => isRow(one, row));
  if (at < 0) {
    return [];
  }
  const reach = Math.min(at, rows.length - 1 - at); // as far on both sides, and never past an end
  const distances = [...new Set(AROUND.map((far) => Math.min(far, reach)))];
  const pairs = distances.flatMap((far) => [nodeFrom(rows, at - far, 1), nodeFrom(rows, at + far, -1)]);
  return [...pairs.filter((one) => one !== undefined), row];
}

/** The first folder or entry from a place on, towards the row: the other kinds of row cannot be revealed. */
function nodeFrom(rows: readonly TreeElement[], from: number, step: 1 | -1): NodeRow | undefined {
  for (let at = from; at >= 0 && at < rows.length; at += step) {
    const one = rows[at];
    if (one.kind === 'node') {
      return one;
    }
  }
  return undefined;
}

const EXPANDED = 2; // vscode.TreeItemCollapsibleState.Expanded, in a module without vscode

/** Every row that the tree has open, from the top to the bottom. */
function openRows(tree: RowRevealHost['tree'], under?: TreeElement): TreeElement[] {
  return tree.getChildren(under).flatMap((row) => [row, ...(tree.getTreeItem(row).collapsibleState === EXPANDED ? openRows(tree, row) : [])]);
}
