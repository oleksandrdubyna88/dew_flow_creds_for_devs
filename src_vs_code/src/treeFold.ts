import { AccountTree } from './stateStore';
import { TreeNode } from './types';
import { VersionVector, dominates, mergeVectors, normalizeTombstone } from './versionVector';

/**
 * Taking over what a window of an OLDER version saved (#582). Such a window reads and writes `globalState` only, so its save, or a stale
 * tree it put back, is met there and folded into the files. `vscode`-free.
 *
 * <p><b>Not the merge of a sync</b> (`syncMerge.ts`), for one reason: both windows are the same device, and each numbers its edits from its
 * own copy. So the higher number of this device is not the later edit, one number can stand for two edits, and to the sync's rule against
 * phantoms a new entry looks like one this side has seen and deleted. Here the numbers of this device and the horizon therefore decide
 * nothing: the versions of the OTHER devices do, and between equal ones the time of the edit. What is taken over gets a fresh number.</p>
 *
 * <p>A stale tree changes nothing: what it lacks is kept, and what it still holds is older than the entry or the deletion here.</p>
 */
export function foldTree(here: AccountTree, old: AccountTree, device: string, next: (v: VersionVector | undefined) => VersionVector): AccountTree {
  const known = changesOf(here);
  for (const [id, theirs] of [...changesOf(old)].filter(([one, change]) => isNews(change, known.get(one), device))) {
    known.set(id, numbered(theirs, next(mergeVectors(theirs.v, versionOf(known.get(id))))));
  }
  const nodes = [...known.values()].flatMap(({ node }) => node ?? []);
  const ids = new Set(nodes.map((node) => node.id));
  const deleted = [...known].filter(([, change]) => change.node === undefined);
  return {
    nodes: nodes.map((node) => rooted(node, ids)),
    tombstones: Object.fromEntries(deleted.map(([id, { at, v }]) => [id, { deletedAt: at, v }])),
    horizon: mergeVectors(here.horizon, old.horizon),
  };
}

/** The last change of an entry: an edit, which has the node, or a deletion; its version and its time. */
interface Change {
  readonly v: VersionVector;
  readonly at: number;
  readonly node?: TreeNode;
}

const versionOf = (change: Change | undefined): VersionVector => change?.v ?? {};

function numbered(change: Change, v: VersionVector): Change {
  return change.node === undefined ? { ...change, v } : { ...change, v, node: { ...change.node, v } };
}

/** An id that is both there and deleted is there: an interrupted deletion leaves that pair. */
function changesOf({ nodes, tombstones }: AccountTree): Map<string, Change> {
  const deleted = Object.entries(tombstones).map(([id, value]) => [id, normalizeTombstone(value)] as const);
  return new Map<string, Change>([
    ...deleted.map(([id, { deletedAt, v }]): [string, Change] => [id, { v, at: deletedAt }]),
    ...nodes.map((node): [string, Change] => [node.id, { v: node.v ?? {}, at: node.updatedAt ?? 0, node }]),
  ]);
}

function isNews(theirs: Change, known: Change | undefined, device: string): boolean {
  if (known === undefined) {
    return true;
  }
  const [there, here] = [theirs.v, known.v].map((v) => ofOthers(v, device));
  return dominates(there, here) || (!dominates(here, there) && theirs.at > known.at);
}

function ofOthers(v: VersionVector, device: string): VersionVector {
  return Object.fromEntries(Object.entries(v).filter(([id]) => id !== device));
}

/** A node whose folder is gone goes to the root, as in a sync. */
function rooted(node: TreeNode, ids: ReadonlySet<string>): TreeNode {
  const parent = node.parentId ?? null;
  return parent === null || ids.has(parent) ? node : { ...node, parentId: null };
}
