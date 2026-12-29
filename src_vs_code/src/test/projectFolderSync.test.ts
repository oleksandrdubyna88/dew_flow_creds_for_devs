import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectFolderHost, applyProjectFolders } from '../projectFolderSync';
import { NO_PROJECT_FOLDER_WORK, ProjectFolderPlan } from '../projectFolders';
import { TreeNode } from '../types';

const ACCOUNT = 'acct-1';

interface Recorder {
  readonly host: ProjectFolderHost;
  readonly order: string[];
  readonly added: TreeNode[];
  readonly patched: { id: string; patch: Partial<TreeNode> }[];
  readonly announced: string[];
}

function recorder(over: Partial<ProjectFolderHost> = {}): Recorder {
  const order: string[] = [];
  const added: TreeNode[] = [];
  const patched: { id: string; patch: Partial<TreeNode> }[] = [];
  const announced: string[] = [];
  const host: ProjectFolderHost = {
    addFolder: async (_a, node) => {
      order.push('add:' + node.id);
      added.push(node);
    },
    setFields: async (_a, id, patch) => {
      order.push('patch:' + id);
      patched.push({ id, patch });
    },
    deleteRecursive: async (_a, id) => {
      order.push('delete:' + id);
      return [];
    },
    push: async () => {
      order.push('push');
    },
    ack: async (_a, projectId) => {
      order.push('ack:' + projectId);
    },
    announce: (message) => {
      announced.push(message);
    },
    now: () => 1_000,
    ...over,
  };
  return { host, order, added, patched, announced };
}

function plan(over: Partial<ProjectFolderPlan> = {}): ProjectFolderPlan {
  return { ...NO_PROJECT_FOLDER_WORK, ...over };
}

test('a push that fails acknowledges nothing, and the instruction stands for the next cycle', async () => {
  const r = recorder({
    push: async () => {
      throw new Error('offline');
    },
  });

  await assert.rejects(
    applyProjectFolders(ACCOUNT, plan({ toDelete: [{ nodeId: 'n1', projectId: 'p1' }], toAck: ['p1'] }), r.host),
    /offline/,
  );

  assert.deepEqual(r.order, ['delete:n1']);
});

test('a delete that fails pushes nothing and acknowledges nothing', async () => {
  const r = recorder({
    deleteRecursive: async () => {
      throw new Error('vault locked');
    },
  });

  await assert.rejects(
    applyProjectFolders(ACCOUNT, plan({ toDelete: [{ nodeId: 'n1', projectId: 'p1' }], toAck: ['p1'] }), r.host),
    /vault locked/,
  );

  assert.equal(r.order.includes('push'), false);
  assert.equal(r.order.includes('ack:p1'), false);
});
