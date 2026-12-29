import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorpPolicyState } from '../corpPolicy';
import { leaseExpired } from '../corpLease';
import { refuseExit } from '../corpExits';

const HOUR = 60 * 60 * 1000;

function state(over: Partial<CorpPolicyState> = {}): CorpPolicyState {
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

test('a corporate account expires when its last read is older than its lease', () => {
  const facts = { state: state({ leaseHours: 24 }) };

  assert.equal(leaseExpired(facts, 1_000_000 + 23 * HOUR), false);
  assert.equal(leaseExpired(facts, 1_000_000 + 25 * HOUR), true);
});

test('a developer is refused all three exits, in their own words', () => {
  const dev = state();

  assert.match(refuseExit(dev, 'export'), /^Exporting is not allowed/);
  assert.match(refuseExit(dev, 'backup'), /^Backing this account up to disk is not allowed/);
  assert.match(refuseExit(dev, 'clone'), /^Cloning into another account is not allowed/);
  assert.match(refuseExit(dev, 'export'), /\(dev\)/);
});
