import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CorpPolicyFacts,
  MOST_RESTRICTIVE_POLICY,
  afterPolicyFetch,
  corpPolicy,
  describeLease,
  factsOf,
} from '../corpPolicy';
import { MemberSelf, NO_ORG_POLICY } from '../orgMembersClient';

/**
 * What the extension makes of the role-and-policy document — the decision layer between
 * `GET /api/org/me` and the tree. Pure, so every row of the table below is a test rather than a
 * comment in a `vscode`-bound file nobody can load.
 */

const PERMISSIVE = { export: true, share: 'any', moveOutOfProject: true };

function facts(overrides: Partial<CorpPolicyFacts> = {}): CorpPolicyFacts {
  return {
    corpMode: true,
    role: 'member',
    isOfficer: false,
    active: true,
    policy: PERMISSIVE,
    projects: [],
    pendingFolderRemovals: [],
    offlineLeaseHours: 24,
    fetchedAt: 1_700_000_000_000,
    ...overrides,
  };
}

test('a malformed or absent policy degrades to the MOST restrictive, never the member default', () => {
  // The one case where the client fills in: the document says nothing usable about what is
  // allowed, and guessing "everything" would hand a developer an export on a parse error.
  for (const broken of [undefined, null, 'export', 42, {}, { export: 'yes' }, { export: true, share: 'any' }]) {
    assert.deepEqual(corpPolicy(facts({ policy: broken })).policy, MOST_RESTRICTIVE_POLICY, String(broken));
  }
  assert.deepEqual(MOST_RESTRICTIVE_POLICY, { export: false, share: 'none', moveOutOfProject: false });
});

test('a failed fetch keeps the previous answer — not knowing changes nothing', () => {
  // The org-escrow rule applied here: an unreachable server for one cycle must not strip an
  // admin of the admin view, nor hand a dev the member's. The heartbeat does not advance either.
  const previous = corpPolicy(facts({ role: 'admin', fetchedAt: 1_000 }));
  assert.equal(afterPolicyFetch(previous, undefined), previous);
  assert.equal(afterPolicyFetch(undefined, undefined), undefined, 'nothing known stays nothing known');
  const fresh = afterPolicyFetch(previous, facts({ role: 'dev', fetchedAt: 2_000 }));
  assert.equal(fresh?.role, 'dev');
  assert.equal(fresh?.fetchedAt, 2_000);
});

test('the lease is carried as the server said it, and a nonsense value is strictly online', () => {
  assert.equal(corpPolicy(facts({ offlineLeaseHours: 24 })).leaseHours, 24);
  assert.equal(corpPolicy(facts({ offlineLeaseHours: 0 })).leaseHours, 0, '0 is the legal strictly-online');
  assert.equal(corpPolicy(facts({ offlineLeaseHours: -3 })).leaseHours, 0, 'negative is not a lease');
  assert.equal(corpPolicy(facts({ offlineLeaseHours: Number.NaN })).leaseHours, 0);
  assert.match(describeLease(0), /strictly online/);
  assert.match(describeLease(24), /24 hours/);
});

// ------------------------------------------------------------------------- the Team row


test('a folder-removal row this build cannot read is dropped, never guessed at', () => {
  // The reconcile derives a NODE ID from a project id and deletes what that names, so a row from a
  // newer server or a foreign build must not reach it half-read.
  const rows = [
    { projectId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', deleteFolder: true },
    { projectId: '', deleteFolder: true },
    { projectId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', deleteFolder: 'yes' },
    { deleteFolder: true },
  ] as unknown as MemberSelf['pendingFolderRemovals'];

  const facts = factsOf({ ...NO_ORG_POLICY, corpMode: true, pendingFolderRemovals: rows }, 1);

  assert.deepEqual(facts.pendingFolderRemovals, [
    { projectId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', deleteFolder: true },
  ]);
});
