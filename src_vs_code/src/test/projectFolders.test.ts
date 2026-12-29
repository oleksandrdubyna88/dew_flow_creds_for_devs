import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PendingFolderRemovalFact,
  ProjectAssignmentFact,
  projectFolderNodeId,
  reconcileProjectFolders,
} from '../projectFolders';
import { TreeNode } from '../types';

const ACCOUNT = 'acct-1';
const ATLAS = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function folder(over: Partial<TreeNode> = {}): TreeNode {
  return { id: 'node-1', name: 'Atlas', type: 'folder', ...over };
}

function assigned(projectId: string, name: string): ProjectAssignmentFact {
  return { projectId, name };
}

function removal(projectId: string, deleteFolder = true): PendingFolderRemovalFact {
  return { projectId, deleteFolder };
}

function reconcile(
  nodes: readonly TreeNode[],
  assignments: readonly ProjectAssignmentFact[],
  removals: readonly PendingFolderRemovalFact[] = [],
) {
  return reconcileProjectFolders(nodes, assignments, removals, ACCOUNT);
}

test('an assignment that quietly ended deletes nothing and unlocks the folder', () => {
  // What ?deleteFolder=false means: the copy stays with the person. Left locked it would be a folder
  // they can never rename or move again, on behalf of a relationship that is over.
  const kept = folder({ id: 'node-1', projectId: ATLAS });

  const plan = reconcile([kept], []);

  assert.deepEqual(plan.toUnlock, [{ nodeId: 'node-1' }]);
  assert.equal(plan.toDelete.length, 0);
  assert.equal(plan.toAck.length, 0);
});

test('a removal instruction deletes the folder and is acknowledged', () => {
  const here = folder({ id: 'node-1', projectId: ATLAS });

  const plan = reconcile([here], [], [removal(ATLAS)]);

  assert.deepEqual(plan.toDelete, [{ nodeId: 'node-1', projectId: ATLAS }]);
  assert.deepEqual(plan.toAck, [ATLAS]);
  assert.equal(plan.toUnlock.length, 0, 'a folder that is going does not need unlocking first');
});

test('a removal for a folder this machine does not hold still deletes the derived id', () => {
  // The plan round's case: a machine that has just merged a peer's vault holds the folder, but one
  // that has not must still push a tombstone — or acking would clear the instruction for everyone
  // while the peer keeps the folder forever.
  const plan = reconcile([], [], [removal(ATLAS)]);

  assert.deepEqual(plan.toDelete, [
    { nodeId: projectFolderNodeId(ACCOUNT, ATLAS), projectId: ATLAS },
  ]);
  assert.deepEqual(plan.toAck, [ATLAS]);
});

test('re-assignment adopts the folder the person kept rather than creating a second one with its id', () => {
  // The sequence: the assignment ended quietly so the folder was UNLOCKED and kept, then an admin put
  // them back on the project. The node id is derived, so a create would mint a node whose id is
  // already in the tree — a duplicate id in a vault that merges by node id.
  const kept = folder({ id: projectFolderNodeId(ACCOUNT, ATLAS), name: 'my stuff', projectId: undefined });

  const plan = reconcile([kept], [assigned(ATLAS, 'Atlas')]);

  assert.deepEqual(plan.toCreate, []);
  assert.deepEqual(plan.toRelock, [{ nodeId: kept.id, projectId: ATLAS, name: 'Atlas' }]);
});
