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
