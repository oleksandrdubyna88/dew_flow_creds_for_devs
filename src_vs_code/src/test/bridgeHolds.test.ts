import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BridgeHolds, type HoldFs, type HoldReading, type HoldRecord, keysToHold } from '../bridgeHolds';

/**
 * The hold of a locked bridge (`todo/PLAN_bridge_m7_findings.md`, H; the parent's §4.7, Q9): clause 5 of the claim predicate, with the
 * uptime, the person's act and the account injected, over an in-memory filesystem.
 */

function memoryFs(): HoldFs & { readonly files: Map<string, string>; broken?: string } {
  const files = new Map<string, string>();
  const io = {
    files,
    broken: undefined as string | undefined,
    readFile: (file: string) => {
      if (io.broken !== undefined && file.endsWith(io.broken)) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
      return files.get(file);
    },
    writeAtomic: (file: string, text: string) => void files.set(file, text),
    remove: (file: string) => void files.delete(file),
    removeIfUnchanged: (file: string, text: string) => void (files.get(file) === text && files.delete(file)),
  };
  return io;
}

const KEY = 'acct:srv';

function hold(over: Partial<HoldRecord> = {}): HoldRecord {
  return { key: KEY, cause: 'idle', lockedAt: 1_000, uptimeAtLock: 5_000, ...over };
}

function reading(over: Partial<HoldReading> = {}): HoldReading {
  return { uptimeNow: 6_000, rebootReadable: true, personActUptime: undefined, accountActive: () => false, ...over };
}

test('H: no hold is free; a hold with no person\'s act since is held, with its cause and time', () => {
  const holds = new BridgeHolds('/h', memoryFs());
  assert.deepEqual(holds.verdict(KEY, reading()), { held: false });
  holds.write(hold());
  assert.deepEqual(holds.verdict(KEY, reading()), { held: true, cause: 'idle', lockedAt: 1_000 });
});

test('H: a person\'s act in this window later than the hold clears it for this window, and the file stays', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold());
  assert.deepEqual(holds.verdict(KEY, reading({ personActUptime: 4_999 })), { held: true, cause: 'idle', lockedAt: 1_000 }, 'an act before the lock does not count');
  assert.deepEqual(holds.verdict(KEY, reading({ personActUptime: 5_500 })), { held: false });
  assert.equal(io.files.size, 1, 'a clear is a reading: another window, with no act of its own, still reads it held');
  assert.equal(holds.verdict(KEY, reading()).held, true);
});

test('H: a newer hold written after this window\'s act is held again here (no window deletes a hold it did not read)', () => {
  const holds = new BridgeHolds('/h', memoryFs());
  holds.write(hold());
  const acted = reading({ personActUptime: 5_500, uptimeNow: 7_000 });
  assert.equal(holds.verdict(KEY, acted).held, false);
  holds.write(hold({ cause: 'person', uptimeAtLock: 6_500, lockedAt: 2_000 }));
  assert.deepEqual(holds.verdict(KEY, acted), { held: true, cause: 'person', lockedAt: 2_000 });
});

test('H: a reload or a VS Code restart clears nothing — no person\'s act in the new window, the same boot', () => {
  const holds = new BridgeHolds('/h', memoryFs());
  holds.write(hold());
  assert.equal(holds.verdict(KEY, reading({ uptimeNow: 9_999, personActUptime: undefined })).held, true);
});

test('H: an uptime lower than at the lock is a reboot on Windows: the idle or person hold is removed for everyone', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold({ cause: 'person' }));
  assert.deepEqual(holds.verdict(KEY, reading({ uptimeNow: 120 })), { held: false });
  assert.equal(io.files.size, 0);
});

test('H: where a reboot cannot be read (WSL, a container, macOS) a low uptime is not one, and the hold stays', () => {
  const holds = new BridgeHolds('/h', memoryFs());
  holds.write(hold());
  assert.equal(holds.verdict(KEY, reading({ uptimeNow: 120, rebootReadable: false })).held, true);
});

test('H: a reboot the uptime misses (the new boot already ran longer than the old one had at the lock) reads as held; Open (a person\'s act) clears it', () => {
  const holds = new BridgeHolds('/h', memoryFs());
  holds.write(hold());
  assert.equal(holds.verdict(KEY, reading({ uptimeNow: 8_000 })).held, true, 'fails toward held, as §4.7 decided');
  assert.equal(holds.verdict(KEY, reading({ uptimeNow: 8_000, personActUptime: 7_900 })).held, false);
});

test('H: an uptime that cannot be read, a hold that is not JSON, and one that cannot be read at all are held', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold());
  assert.equal(holds.verdict(KEY, reading({ uptimeNow: undefined, personActUptime: 5_500 })).held, true);
  const [file] = [...io.files.keys()];
  io.files.set(file!, 'not a hold');
  assert.equal(holds.verdict(KEY, reading({ personActUptime: 5_500 })).held, true);
  io.files.set(file!, JSON.stringify(hold()));
  io.broken = '.hold';
  assert.equal(holds.verdict(KEY, reading({ personActUptime: 5_500 })).held, true);
});

test('H: a corporate hold is cleared by no person\'s act and no reboot, only when the account reads active again (then removed)', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold({ cause: 'corporate', accountId: 'acct' }));
  assert.deepEqual(holds.verdict(KEY, reading({ personActUptime: 5_500 })), { held: true, cause: 'corporate', lockedAt: 1_000 });
  assert.equal(holds.verdict(KEY, reading({ uptimeNow: 10 })).held, true, 'a reboot does not clear it');
  assert.deepEqual(holds.verdict(KEY, reading({ accountActive: (id) => id === 'acct' })), { held: false });
  assert.equal(io.files.size, 0);
});

test('H: a person\'s hold written beside a corporate one never replaces it, and both must clear', () => {
  const holds = new BridgeHolds('/h', memoryFs());
  holds.write(hold({ cause: 'corporate', accountId: 'acct' }));
  holds.write(hold({ cause: 'person' }));
  assert.equal(holds.verdict(KEY, reading({ accountActive: () => true })).held, true, 'the corporate block lifted, the person\'s lock still holds');
  assert.equal(holds.verdict(KEY, reading({ accountActive: () => true, personActUptime: 5_500 })).held, false);
});

test('H: Close removes both holds of the key', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold({ cause: 'corporate', accountId: 'acct' }));
  holds.write(hold());
  holds.remove(KEY);
  assert.equal(io.files.size, 0);
});

test('H: which keys a lock holds, by its cause', () => {
  const accountOf = (key: string): string => key.slice(0, key.lastIndexOf(':'));
  const owned = ['a:1'];
  const records = ['a:1', 'a:2', 'b:3'];
  assert.deepEqual(keysToHold('idle', owned, records, accountOf), { local: ['a:1'], corporate: [] });
  assert.deepEqual(keysToHold('person', owned, records, accountOf), { local: ['a:1', 'a:2', 'b:3'], corporate: [] });
  assert.deepEqual(keysToHold('corporate', owned, records, accountOf, 'a'), { local: ['a:1'], corporate: ['a:1', 'a:2'] });
});

test('H (review): a reboot reading does not remove a newer hold written after it read the old one', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold());
  const [file] = [...io.files.keys()];
  // Between this window's read and its removal, another window locks again: the newer hold stands at the name.
  const read = io.readFile;
  let raced = false;
  io.readFile = (name: string) => {
    const text = read(name);
    if (name === file && !raced) {
      raced = true;
      // Written in the new boot: its uptime at the lock is below this reading's, so it is no reboot's to remove.
      io.files.set(file, JSON.stringify(hold({ cause: 'person', uptimeAtLock: 100, lockedAt: 9_000 })));
    }
    return text;
  };
  holds.verdict(KEY, reading({ uptimeNow: 120 }));
  assert.equal(JSON.parse(io.files.get(file!)!).lockedAt, 9_000, 'the newer hold is still there');
});

test('H (review): where a reboot is not read, an uptime below the lock\'s still proves a reset, so a person\'s act in this boot clears the hold here', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold({ uptimeAtLock: 600_000 }));
  const linux = { rebootReadable: false, uptimeNow: 700 };
  assert.equal(holds.verdict(KEY, reading(linux)).held, true, 'no act yet: held');
  assert.equal(holds.verdict(KEY, reading({ ...linux, personActUptime: 650 })).held, false);
  assert.equal(io.files.size, 1, 'a reading, not a removal');
});

test('H (review): after a claim, the hold this window\'s act cleared goes, so a reload restores again; one the act did not clear stays', () => {
  const io = memoryFs();
  const holds = new BridgeHolds('/h', io);
  holds.write(hold());
  holds.clearAfterClaim(KEY, reading());
  assert.equal(io.files.size, 1, 'no act since the lock: the hold stays');
  holds.clearAfterClaim(KEY, reading({ personActUptime: 5_500 }));
  assert.equal(io.files.size, 0);
  holds.write(hold({ cause: 'corporate', accountId: 'acct' }));
  holds.clearAfterClaim(KEY, reading({ personActUptime: 5_500 }));
  assert.equal(io.files.size, 1, 'a corporate hold is never cleared by a claim');
});
