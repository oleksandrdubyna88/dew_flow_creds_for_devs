import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isInTrash,
  restoreTarget,
} from '../trash';
import { TreeNode } from '../types';


function folder(id: string, extra: Partial<TreeNode> = {}): TreeNode {
  return { id, name: id, type: 'folder', parentId: null, ...extra };
}

function entity(id: string, parentId: string | null, updatedAt?: number): TreeNode {
  return { id, name: id, type: 'entity', parentId, updatedAt };
}

const TRASH = folder('trash', { name: 'Trash', isTrash: true });

test('an entry nested UNDER a trashed folder is also in the trash', () => {
  // Deleting a folder moves it whole, so its entries sit a level below the trash rather than in
  // it. A check that only looked at parentId would call them live — and a deleted entry that
  // still answers to the broker is the defect the trash exists to prevent.
  const nodes = [TRASH, folder('f1', { parentId: 'trash' }), entity('e1', 'f1')];
  const byId = (id: string): TreeNode | undefined => nodes.find((n) => n.id === id);
  assert.equal(isInTrash(nodes[2], byId), true);
});

test('a parent cycle ends the walk instead of hanging the extension host', () => {
  // parentId is data: it arrives by sync and by import, so a cycle is possible rather than
  // absurd. The same reasoning the filter's walk is bounded for.
  const a = folder('a', { parentId: 'b' });
  const b = folder('b', { parentId: 'a' });
  const byId = (id: string): TreeNode | undefined => [a, b].find((n) => n.id === id);
  assert.equal(isInTrash(a, byId), false);
});

// ---- Restore (the owner, 2026-08-28): back to where it was deleted from ----

function vaultWith(nodes: TreeNode[]): (id: string) => TreeNode | undefined {
  return (id) => nodes.find((n) => n.id === id);
}

test('when that folder was deleted for real, or is itself in the trash, the root takes it', () => {
  const trash: TreeNode = { id: 't', name: 'Trash', type: 'folder', parentId: null, isTrash: true };
  const trashedFolder: TreeNode = { id: 'f', name: 'ssh', type: 'folder', parentId: 't' };
  const gone: TreeNode = { id: 'e', name: 'www', type: 'entity', parentId: 't', trashedFrom: 'f' };
  assert.equal(restoreTarget(gone, vaultWith([trash, gone])), null, 'folder gone → root');
  assert.equal(restoreTarget(gone, vaultWith([trash, trashedFolder, gone])), null, 'folder in trash → root');
  const legacy: TreeNode = { id: 'e2', name: 'old', type: 'entity', parentId: 't' };
  assert.equal(restoreTarget(legacy, vaultWith([trash, legacy])), null, 'trashed before 0.80.6 → root');
});
