import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportScope, nothingLeaves } from '../exportScope';
import { TreeNode } from '../types';

/** Issue #122 — what may leave the vault once an entry is marked *Not for export*. */

function entity(id: string, parentId: string | null, marked = false): TreeNode {
  return {
    id,
    name: id,
    type: 'entity',
    parentId,
    details: { id, name: id, isSshEnabled: false, ...(marked ? { notForExport: true } : {}) },
  };
}

function folder(id: string, parentId: string | null): TreeNode {
  return { id, name: id, type: 'folder', parentId };
}

// root ─ ops ─ prod (marked), stage
//          └ inner ─ vault-key (marked), grafana
// loose (unmarked, outside the folder)
const tree: TreeNode[] = [
  folder('ops', null),
  entity('prod', 'ops', true),
  entity('stage', 'ops'),
  folder('inner', 'ops'),
  entity('vault-key', 'inner', true),
  entity('grafana', 'inner'),
  entity('loose', null),
];
const byId = (id: string): TreeNode => tree.find((n) => n.id === id)!;
const ids = (nodes: readonly TreeNode[]): string[] => nodes.map((n) => n.id);

test('marked entries at ANY depth stay behind and are named; the rest leaves', () => {
  const scope = exportScope(tree, [byId('ops')]);
  assert.deepEqual(ids(scope.kept), ['ops', 'stage', 'inner', 'grafana']);
  assert.deepEqual(ids(scope.withheld), ['prod', 'vault-key']);
  assert.equal(nothingLeaves(scope), false);
});
