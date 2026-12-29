import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorpPolicyState } from '../corpPolicy';
import { refuseMove } from '../moveGate';
import { TreeNode } from '../types';

function folder(over: Partial<TreeNode> = {}): TreeNode {
  return { id: 'f1', name: 'Folder', type: 'folder', ...over };
}

function entity(over: Partial<TreeNode> = {}): TreeNode {
  return { id: 'e1', name: 'prod db', type: 'entity', details: { id: 'e1', name: 'prod db', isSshEnabled: false, kind: 'credential' }, ...over };
}

function policy(over: Partial<CorpPolicyState> = {}): CorpPolicyState {
  return {
    corpMode: true,
    role: 'dev',
    isOfficer: false,
    isAdmin: false,
    active: true,
    policy: { export: false, share: 'project', moveOutOfProject: false },
    policyFromServer: true,
    projects: [],
    pendingFolderRemovals: [],
    leaseHours: 24,
    fetchedAt: 1_000_000,
    ...over,
  };
}


// ----- the project lock -----

test('a developer may not move an entry out of a project folder', () => {
  const refusal = refuseMove({
    moving: entity(),
    from: folder({ name: 'Atlas', projectId: 'p1' }),
    to: folder({ name: 'Elsewhere' }),
    policy: policy(),
  });

  assert.match(refusal, /inside the project folder "Atlas"/);
  assert.match(refusal, /Deleting it is still possible/);
});

test('a developer may not move the project folder itself', () => {
  const refusal = refuseMove({
    moving: folder({ id: 'f2', name: 'Atlas', projectId: 'p1' }),
    to: folder({ name: 'Elsewhere' }),
    policy: policy(),
  });

  assert.match(refusal, /project folder your organisation manages/);
});
