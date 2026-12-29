import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorpPolicyState } from '../corpPolicy';
import { MemberListEntry, MemberSelf, OrgMembersClient, ProjectRow } from '../orgMembersClient';
import { OrgPolicyHost, refreshOrgPolicy } from '../orgPolicyRefresh';
import { StoredAccount } from '../types';

/**
 * The per-account refresh that fills the tree's `orgPolicy` cache — the vscode-free half of what
 * `extension.ts` runs in its readiness loop. Tested here because the loop's guarantees are the
 * ones a repaint depends on: a failure never throws (it would break the repaint that draws every
 * other row), a failure keeps the previous answer, and only a success advances the heartbeat.
 */

const account: StoredAccount = { accountId: 'a1', email: 'anna@corp.com', provider: 'microsoft' };

const ME: MemberSelf = {
  corpMode: true,
  email: 'anna@corp.com',
  role: 'member',
  active: true,
  isOfficer: false,
  shareDefault: 'project',
  projects: [],
  pendingFolderRemovals: [],
  policy: { export: true, share: 'any', moveOutOfProject: true },
  offlineLeaseHours: 24,
  loginKeyVersion: 0,
  serverContract: 3,
};

const ROW: MemberListEntry = {
  email: 'boris@corp.com',
  role: 'dev',
  active: true,
  shareDefault: 'none',
  projectIds: [],
  isOfficer: false,
  updatedAt: 0,
  updatedBy: '',
};

interface Fake {
  me: () => Promise<MemberSelf>;
  members: () => Promise<MemberListEntry[]>;
  /** Optional: most tests do not care, and an absent one answers an empty list. */
  projects?: () => Promise<ProjectRow[]>;
}

function host(fake: Fake | undefined, now = 1_000): OrgPolicyHost & { beats: [string, number][] } {
  const beats: [string, number][] = [];
  const client = fake === undefined ? undefined : ({ readMe: fake.me, listMembers: fake.members, listProjects: fake.projects ?? (async () => []) } as unknown as OrgMembersClient);
  return {
    beats,
    clientFor: () => client,
    orgPolicy: new Map<string, CorpPolicyState>(),
    orgRoster: new Map<string, readonly MemberListEntry[]>(),
    orgProjects: new Map<string, readonly ProjectRow[]>(),
    orgPolicyServer: new Map<string, string>(),
    heartbeat: (accountId, at) => {
      beats.push([accountId, at]);
      return Promise.resolve();
    },
    now: () => now,
  };
}

test('a success caches the state and writes the heartbeat — the offline lease reads it later', async () => {
  const h = host({ me: () => Promise.resolve(ME), members: () => Promise.reject(new Error('not asked')) }, 5_000);

  await refreshOrgPolicy(h, account);

  assert.equal(h.orgPolicy.get('a1')?.role, 'member');
  assert.equal(h.orgPolicy.get('a1')?.fetchedAt, 5_000);
  assert.deepEqual(h.beats, [['a1', 5_000]]);
});

test('a failed fetch keeps the previous answer, advances nothing, and never throws', async () => {
  // Not knowing changes nothing. An unreachable server for one cycle must not demote an admin
  // in the tree, and a heartbeat written on a failure would be a lie the lease later believes.
  let calls = 0;
  const h = host({
    me: () => (calls++ === 0 ? Promise.resolve({ ...ME, role: 'admin' }) : Promise.reject(new Error('ECONNREFUSED'))),
    members: () => Promise.resolve([ROW]),
  });
  await refreshOrgPolicy(h, account);
  const before = h.orgPolicy.get('a1');

  await refreshOrgPolicy(h, account);

  assert.equal(h.orgPolicy.get('a1'), before, 'the same object — nothing replaced it');
  assert.equal(h.beats.length, 1, 'one heartbeat, from the one success');
  assert.deepEqual(h.orgRoster.get('a1'), [ROW], 'the roster survives too');
});



