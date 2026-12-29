import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { PushLog, PushRecord } from '../syncSummary';
import { EntityMetadata, TreeNode } from '../types';
import { KEY, Parts, envelope, manager, world } from './syncWorld';

/**
 * Issue #160: an entry was open to agents; Edit, untick the switch, Save. The icon changed and the agent lost
 * the entry, then Sync Now said "pulled changes for 0 profile(s), pushed the vault for 0 profile(s)".
 *
 * <p>The change WAS synced — a cycle that ran after the Save (the five-second background one) pushed it, and
 * the person's click found nothing left to do. The sentence read as "nothing happened". These tests drive the
 * real cycle through the harness the other sync tests share: the vault differs on the two sides in the
 * `mcp` field alone, a cycle pushes it, and the next Sync Now has to say so.</p>
 */

const OPEN = { view: true, use: true };

/** The entry as it is on this machine after the edit, and as the vault still has it. Only `details.mcp` differs. */
function twoSidesOfOneEdit(): { local: TreeNode; remote: TreeNode } {
  return {
    remote: entry({ updatedAt: 100, v: { M1: 1 } }, { mcp: OPEN }),
    local: entry({ updatedAt: 200, v: { M1: 2 } }, { mcp: {} }),
  };
}

/** A typed entry: no cast, so a field a later version makes required is a compile error here, not a silent gap. */
function entry(overrides: Partial<TreeNode> = {}, details: Partial<EntityMetadata> = {}): TreeNode {
  return {
    id: 'e1',
    name: 'prod db',
    type: 'entity',
    parentId: null,
    details: { id: 'e1', name: 'prod db', kind: 'credential', isSshEnabled: false, ...details },
    ...overrides,
  };
}

/**
 * The parts for a vault that still has the old entry: this machine's horizon has seen its own edit, the vault's has not.
 * A node carrying a version vector adds it to the merged horizon, so "identical" needs the horizons equal as well.
 */
function stale(): { local: TreeNode; parts: Parts } {
  const { local, remote } = twoSidesOfOneEdit();
  const parts: Parts = {
    raw: envelope(), key: KEY, localNodes: [local], remoteNodes: [remote],
    localExtra: { horizon: { M1: 2 } }, remoteExtra: { horizon: { M1: 1 } }, pushLog: memoryLog(),
  };
  return { local, parts };
}

/** What the extension wires over `globalState`, in memory. */
function memoryLog(): PushLog {
  const map = new Map<string, PushRecord>();
  return {
    record: (id, push) => {
      map.set(id, push);
      return Promise.resolve();
    },
    last: (id) => map.get(id),
  };
}

test('a cycle that failed is never reported as "Already in sync"', async () => {
  const w = world();
  // The location refuses the read: the cycle fails, the failure toast speaks, and no "finished" line follows.
  const sync = manager(w, { ...stale().parts, readFails: true });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.ok(w.warnings.some((m) => /share unreachable/.test(m)), w.warnings.join(' | '));
  assert.ok(!w.warnings.some((m) => /^(Already in sync|Sync finished)/.test(m)), w.warnings.join(' | '));
});

test('a write queue that fails does not abort the Sync PIN change: the new PIN is still kept', async () => {
  // The re-key has already written the new envelope to the sync location; a failing optional record must not stop the
  // local half, or the vault is on the new PIN and this machine on the old.
  const w = world();
  w.pin = '482915-new-pin';
  const sync = manager(w, { raw: envelope(), key: KEY, localNodes: [], remoteNodes: [], pushLog: memoryLog(), writesReject: true });

  try {
    await sync.setPin({ accountId: 'a1', email: 'me@corp.com', provider: 'google' });
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1, 'the vault was re-written under the new PIN');
  assert.deepEqual(w.savedPins, ['482915-new-pin'], 'and the PIN was kept here too');
  assert.ok(w.logs.some((m) => /EACCES/.test(m)), 'the failed record is in the log: ' + w.logs.join(' | '));
});

