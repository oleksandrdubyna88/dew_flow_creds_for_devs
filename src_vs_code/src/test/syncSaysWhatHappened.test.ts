import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PushLog, PushRecord } from '../syncSummary';
import { EntityMetadata, TreeNode } from '../types';
import { KEY, Parts, World, envelope, manager, world } from './syncWorld';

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

/** The vault after a push: it carries what this machine has. */
function pushed(parts: Parts, local: TreeNode): void {
  parts.remoteNodes = [local];
  parts.remoteExtra = { horizon: { M1: 2 } };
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

function lastToast(w: World): string {
  return w.warnings[w.warnings.length - 1] ?? '';
}

test('Sync Now after a cycle already pushed an mcp-only change names that push', async () => {
  const { local, parts } = stale();
  const w = world();
  const sync = manager(w, parts);

  try {
    await sync.pullAccount('a1'); // a cycle that is not the person's click pushes the edit
    assert.equal(w.writes.length, 1, 'the mcp-only edit is a change, and the cycle pushed it');
    pushed(parts, local);
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1, 'the click had nothing left to push');
  assert.match(lastToast(w), /^Already in sync/, lastToast(w));
  assert.match(lastToast(w), /push recorded for this vault was 20\d\d-\d\d-\d\d \d\d:\d\d:\d\d \(UTC[+-]\d\d:\d\d\)/, lastToast(w));
  assert.match(lastToast(w), /while adding an account/, 'it says what pushed it');
  assert.doesNotMatch(lastToast(w), /pushed the vault for 0 profile/, 'no pair of zeros that reads as "nothing happened"');
});

test('Sync Now with nothing to do and no push on record says only that it is in sync', async () => {
  const { local, parts } = stale();
  pushed(parts, local);
  const w = world();
  const sync = manager(w, parts);

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(lastToast(w), 'Already in sync — nothing to pull or push.');
});

test('Sync Now that did push keeps the sentence that names its units', async () => {
  const w = world();
  const sync = manager(w, stale().parts);

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(lastToast(w), 'Sync finished: pulled changes for 0 profile(s), pushed the vault for 1 profile(s).');
});

test('a manual Sync Now that pushes is itself recorded, so the next one can name it', async () => {
  const { local, parts } = stale();
  const w = world();
  const sync = manager(w, parts);

  try {
    await sync.syncNow();
    pushed(parts, local);
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.match(lastToast(w), /push recorded for this vault was .* by Sync Now\./, lastToast(w));
});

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

test('the extension hands the sync manager its push log, or the sentence above never has a record to name', () => {
  const source = readFileSync(join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');
  assert.ok(source.includes('pushLogOver(context.globalState)'), 'extension.ts must pass pushLogOver(context.globalState) to the SyncManager');
});

test('the cycle records the push at the manager\'s clock, not the machine\'s', async () => {
  const log = memoryLog();
  const w = world();
  const sync = manager(w, { ...stale().parts, pushLog: log });
  sync.clock = { now: () => 1_700_000_000_000, offsetMinutesAt: () => 0 };

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(log.last('a1'), { at: 1_700_000_000_000, trigger: 'manual', offsetMinutes: 0 });
});

test('a record the store refuses is logged, and the cycle still pushed and said so', async () => {
  const refusing: PushLog = { record: () => Promise.reject(new Error('quota exceeded')), last: () => undefined };
  const w = world();
  const sync = manager(w, { ...stale().parts, pushLog: refusing });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1, 'the vault was written');
  assert.equal(lastToast(w), 'Sync finished: pulled changes for 0 profile(s), pushed the vault for 1 profile(s).');
  assert.ok(w.logs.some((m) => /quota exceeded/.test(m)), w.logs.join(' | '));
});

test('a push that finishes after its account was removed leaves no record behind', async () => {
  // "Keep remote" removes the account while a cycle is still pushing; the record written after the wipe would be a key nobody removes.
  const log = memoryLog();
  const w = world();
  const sync = manager(w, { ...stale().parts, pushLog: log, accountRemoved: true });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1, 'the vault was pushed');
  assert.equal(log.last('a1'), undefined, 'and no record of it was made for an account that is gone');
});

test('the record is written inside the storage\'s write queue, the road the account\'s removal runs in', async () => {
  const inWrites = { value: false };
  let insideAtRecord: boolean | undefined;
  const log: PushLog = {
    record: () => {
      insideAtRecord = inWrites.value;
      return Promise.resolve();
    },
    last: () => undefined,
  };
  const w = world();
  const sync = manager(w, { ...stale().parts, pushLog: log, inWrites });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(insideAtRecord, true, 'a record written outside the queue can land after the removal has wiped the account');
});

test('a manual Sync Now shows the failure even when background sync already warned about it', async () => {
  const w = world();
  const sync = manager(w, { ...stale().parts, readFails: true });
  const unreachable = (): number => w.warnings.filter((m) => /share unreachable/.test(m)).length;

  try {
    await sync.pullAccount('a1'); // background: warns once, then the dedupe keeps it quiet
    assert.equal(unreachable(), 1);
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(unreachable(), 2, 'the person asked, so the answer is shown again');
  assert.ok(!w.warnings.some((m) => /^(Already in sync|Sync finished)/.test(m)), w.warnings.join(' | '));
});

test('the push is recorded at the moment it finished, not when the write queue got free', async () => {
  // A queue held open for five minutes: the push ended at 12:00, so the record says 12:00.
  let now = Date.UTC(2026, 11, 5, 12, 0, 0);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const log = memoryLog();
  const w = world();
  const sync = manager(w, { ...stale().parts, pushLog: log, holdWrites: held });
  sync.clock = { now: () => now, offsetMinutesAt: () => 0 };

  try {
    const cycle = sync.syncNow();
    await new Promise((resolve) => setTimeout(resolve, 20)); // the cycle is now waiting for the queue
    now += 5 * 60_000;
    release();
    await cycle;
  } finally {
    sync.dispose();
  }

  assert.equal((log.last('a1') as PushRecord | undefined)?.at, Date.UTC(2026, 11, 5, 12, 0, 0));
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

test('a write queue that fails does not abort a push either', async () => {
  const w = world();
  const sync = manager(w, { ...stale().parts, writesReject: true });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(lastToast(w), 'Sync finished: pulled changes for 0 profile(s), pushed the vault for 1 profile(s).');
});

test('a manual Sync Now shows why sync is paused even when it already said so', async () => {
  const w = world();
  const sync = manager(w, { ...stale().parts, metadataFault: 'the keychain refused' });
  const paused = (): number => w.warnings.filter((m) => /^Sync is paused for/.test(m)).length;

  try {
    await sync.pullAccount('a1'); // background: says it once, then the dedupe keeps it quiet
    assert.equal(paused(), 1);
    await sync.pullAccount('a1');
    assert.equal(paused(), 1, 'a background run stays quiet');
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(paused(), 2, 'the person asked, so the cause is shown again');
  assert.ok(!w.warnings.some((m) => /^(Already in sync|Sync finished)/.test(m)), w.warnings.join(' | '));
});

/** The two roads that end in the tamper warning: the file's signature failing at unlock, and its envelope MAC failing after it. */
const TAMPER_ROADS: readonly { readonly name: string; readonly parts: Partial<Parts> }[] = [
  { name: 'unlock refuses the file', parts: { unlockTampered: true } },
  { name: 'the envelope MAC does not match', parts: { raw: envelope({ version: 2, mac: 'AAAA' }), key: { masterKey: Buffer.alloc(32, 1), version: 2 } } },
];

for (const road of TAMPER_ROADS) {
  test(`a manual Sync Now shows the tamper warning again even when background sync already did (${road.name})`, async () => {
    const w = world();
    const sync = manager(w, { ...stale().parts, ...road.parts });
    const tamper = (): number => w.warnings.filter((m) => /integrity check/.test(m)).length;

    try {
      await sync.pullAccount('a1');
      assert.equal(tamper(), 1);
      await sync.pullAccount('a1');
      assert.equal(tamper(), 1, 'a background run stays quiet');
      await sync.syncNow();
    } finally {
      sync.dispose();
    }

    assert.equal(tamper(), 2, 'the person asked, so the cause is shown again');
    assert.ok(!w.warnings.some((m) => /^(Already in sync|Sync finished)/.test(m)), w.warnings.join(' | '));
  });
}

test('a manual Sync Now offers the unlock again for a locked vault that background sync already reported', async () => {
  const w = world();
  const sync = manager(w, { raw: envelope(), key: undefined });
  const offers = (): number => w.prompts.filter((p) => p.buttons.includes('Unlock…')).length;
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

  try {
    await sync.pullAccount('a1');
    await settle();
    assert.equal(offers(), 1);
    await sync.pullAccount('a1');
    await settle();
    assert.equal(offers(), 1, 'a background run stays quiet');
    await sync.syncNow();
    await settle();
  } finally {
    sync.dispose();
  }

  assert.equal(offers(), 2, 'the person asked, so the locked vault is reported again');
});
