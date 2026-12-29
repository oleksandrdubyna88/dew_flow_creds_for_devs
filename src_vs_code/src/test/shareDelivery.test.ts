import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorpPolicyState } from '../corpPolicy';
import { SHARE_FORMAT_PROJECT, openShare } from '../shareFormat';
import { deliverToRecipient, projectsOfPayloads } from '../shareDelivery';
import { SharePayload, ShareItem, StoredAccount, TeamMember, TreeNode } from '../types';

const ATLAS = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const sender: StoredAccount = { accountId: 'acct-1', email: 'alice@example.com', provider: 'microsoft' };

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

function recipient(over: Partial<TeamMember> = {}): TeamMember {
  return {
    account: { accountId: 'bob@example.com', email: 'bob@example.com', provider: 'microsoft' },
    location: 'https://vault.example.com',
    shareKeyId: 'bob@example.com',
    isSelf: false,
    ...over,
  };
}

function payload(name: string, parentId: string | null): SharePayload {
  return {
    node: {
      id: `id-${name}`,
      name,
      type: 'entity',
      parentId,
      details: { id: `id-${name}`, name, isSshEnabled: false, isDb: true, dbType: 'mysql' },
    },
    secrets: { dbConnection: 'mysql://u:p@h/db' },
  };
}

const tree: Record<string, TreeNode> = {
  'folder-atlas': { id: 'folder-atlas', name: 'Atlas', type: 'folder', parentId: null, projectId: ATLAS },
  'folder-sub': { id: 'folder-sub', name: 'keys', type: 'folder', parentId: 'folder-atlas' },
  'folder-mine': { id: 'folder-mine', name: 'Mine', type: 'folder', parentId: null },
};

const getNode = (id: string): TreeNode | undefined => tree[id];

/** The diagnostic sink these cases do not assert on. `shareInboxDiagnostics.test.ts` asserts it. */
const silentLog = (): { info: () => void; warn: () => void; error: () => void } => ({
  info: (): void => undefined,
  warn: (): void => undefined,
  error: (): void => undefined,
});

test('an entity inherits the project of the folder above it, however deep', () => {
  const found = projectsOfPayloads(
    [payload('a', 'folder-atlas'), payload('b', 'folder-sub'), payload('c', 'folder-mine'), payload('d', null)],
    getNode,
  );

  assert.deepEqual(found, [ATLAS, ATLAS, undefined, undefined]);
});

test('a developer sharing inside their project seals the project form and delivers', async () => {
  const sent: ShareItem[] = [];
  const outcome = await deliverToRecipient(
    { log: silentLog(), sharing: { appendShares: async (_s, _r, items) => void sent.push(...items) },
      policyOf: () => policy(),
    },
    { sender, recipient: recipient({ projectIds: [ATLAS] }), pin: '1234', form: 'server' },
    [payload('a', 'folder-atlas')],
    [ATLAS],
  );

  assert.equal(outcome.ok, true);
  assert.equal(sent[0].format, SHARE_FORMAT_PROJECT);
  assert.equal(sent[0].projectId, ATLAS);
  assert.equal(openShare(sent[0], 'bob@example.com', '1234', '0.0.0', true).node.name, 'a');
});
