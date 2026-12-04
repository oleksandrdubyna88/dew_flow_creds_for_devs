import assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { BridgeHolds, type HoldCause, type HoldFs, nodeHoldFs } from '../bridgeHolds';
import { type HeldSessions, type HoldWindow, heldWords, holdOnLock, holdVerdictOf } from '../bridgeHoldWiring';
import type { BridgeConnection } from '../bridgeSession';
import { BridgeSessions, windowOwnership } from '../bridgeSessions';
import { HEARTBEAT_MS } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * H of `todo/PLAN_bridge_m7_findings.md` (F-M7-1, F-M7-6): what a lock writes and closes, and a holder that reads another window's hold
 * at its beat. The parent's §4.7 and Q9 are the contract.
 */

const scope = cleanupScope();
after(() => scope.close());

function memoryHolds(failOn?: string): { readonly holds: BridgeHolds; readonly files: Map<string, string> } {
  const files = new Map<string, string>();
  const io: HoldFs = {
    readFile: (file) => files.get(file),
    writeAtomic: (file, text) => {
      if (failOn !== undefined && text.includes(failOn)) {
        throw new Error('EACCES');
      }
      files.set(file, text);
    },
    remove: (file) => void files.delete(file),
    removeIfUnchanged: (file, text) => void (files.get(file) === text && files.delete(file)),
  };
  return { holds: new BridgeHolds('/h', io), files };
}

function windowOf(holds: BridgeHolds, cause: HoldCause, over: Partial<HoldWindow> = {}): HoldWindow {
  return {
    holds,
    lastLock: () => ({ cause, accountId: cause === 'corporate' ? 'a' : undefined }),
    personActUptime: () => undefined,
    accountActive: () => false,
    recordKeys: () => ['a:1', 'a:2', 'b:3'],
    log: () => undefined,
    uptime: () => 5_000,
    platform: 'win32',
    now: () => 1_000,
    ...over,
  };
}

function fakeSessions(owned: string[]): HeldSessions & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    keys: () => owned,
    lockAll: () => void calls.push('lockAll'),
    close: (key) => {
      calls.push(`close ${key}`);
      return Promise.resolve(true);
    },
  };
}

test('H: an idle lock writes a hold for each bridge this window owns, THEN ends the connections, then closes those bridges (F-M7-1)', () => {
  const { holds, files } = memoryHolds();
  const sessions = fakeSessions(['a:1']);
  const order: string[] = [];
  const watched: HoldWindow = windowOf(holds, 'idle', { log: (line) => void order.push(line) });
  const lockAll = sessions.lockAll;
  holdOnLock(watched, { ...sessions, lockAll: () => {
    order.push(`holds at lockAll: ${files.size}`);
    lockAll();
  } })();
  assert.deepEqual(order, ['holds at lockAll: 1'], 'the hold is on disk before any connection ends');
  assert.deepEqual(sessions.calls, ['lockAll', 'close a:1']);
  const verdict = holdVerdictOf(watched);
  assert.deepEqual(verdict('a:1'), { held: true, cause: 'idle', lockedAt: 1_000 });
  assert.deepEqual(verdict('a:2'), { held: false }, 'an idle lock holds only what this window owns');
});

test('H: Lock Vaults (person) holds every restore record, owned or not; a corporate lock holds that account\'s records in their own files', () => {
  const person = memoryHolds();
  holdOnLock(windowOf(person.holds, 'person'), fakeSessions([]))();
  assert.deepEqual(['a:1', 'a:2', 'b:3'].map((key) => holdVerdictOf(windowOf(person.holds, 'person'))(key).held), [true, true, true]);

  const corporate = memoryHolds();
  holdOnLock(windowOf(corporate.holds, 'corporate'), fakeSessions(['b:3']))();
  const verdict = holdVerdictOf(windowOf(corporate.holds, 'corporate', { personActUptime: () => 5_500, uptime: () => 6_000 }));
  assert.deepEqual(verdict('a:1'), { held: true, cause: 'corporate', lockedAt: 1_000 }, 'a person\'s act does not lift a corporate hold');
  assert.deepEqual(verdict('b:3'), { held: false }, 'the window\'s own other bridge was held as an idle lock, and the act lifts it');
});

test('H: a bridge whose hold cannot be written is not closed: it keeps its owner lock and waits for the unlock, as before', () => {
  const { holds } = memoryHolds('"a:1"');
  const sessions = fakeSessions(['a:1', 'a:2']);
  holdOnLock(windowOf(holds, 'idle'), sessions)();
  assert.deepEqual(sessions.calls, ['lockAll', 'close a:2']);
});

test('H: the row of a held bridge says so, and a corporate one says the account is blocked', () => {
  assert.equal(heldWords({ held: false }), undefined);
  assert.match(heldWords({ held: true, cause: 'idle', lockedAt: 1_000 }) ?? '', /^locked at .+; unlock or Open here to bring it back$/);
  assert.equal(heldWords({ held: true, cause: 'corporate', lockedAt: 1_000 }), 'locked: the account is blocked');
});

test('H, two windows on real files: B\'s Lock Vaults holds the bridge A owns, and A\'s next beat closes it; the restore record is not A\'s to drop', async (t) => {
  const root = ownedDir(scope, 'hold-two-windows');
  const holds = new BridgeHolds(path.join(root, 'bridges', 'holds'), nodeHoldFs());
  const owners = path.join(root, 'bridge-owners');
  // A has had no person's act since the hold: the hold stands for A.
  const aWindow = windowOf(holds, 'person', { personActUptime: () => 4_000, recordKeys: () => ['acct:srv'] });
  const aHeld = holdVerdictOf(aWindow);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  const closedByRequest: string[] = [];
  const a = new BridgeSessions({ takeOwnership: windowOwnership(owners, undefined, undefined, { held: (key) => aHeld(key).held }), unlocked: () => true, onState: () => undefined });
  a.whenClosedByRequest = (key) => void closedByRequest.push(key);
  try {
    let stopped = false;
    const connect = (): Promise<BridgeConnection> => Promise.resolve({ remotePath: '/tmp/s.sock', exited: new Promise<void>(() => undefined), stop: () => void (stopped = true), publish: () => Promise.resolve({ ok: true }) });
    await a.open('acct:srv', connect);
    assert.equal(a.has('acct:srv'), true);
    mock.timers.tick(HEARTBEAT_MS);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(a.has('acct:srv'), true, 'no hold yet: the beat keeps it');

    // Window B: Lock Vaults, which owns nothing, holds every record.
    holdOnLock(windowOf(holds, 'person', { recordKeys: () => ['acct:srv'] }), fakeSessions([]))();
    mock.timers.tick(HEARTBEAT_MS);
    const deadline = Date.now() + 3_000;
    while (a.has('acct:srv') && Date.now() < deadline) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(a.has('acct:srv'), false, 'A\'s beat read the hold and closed the bridge');
    assert.equal(stopped, true);
    assert.deepEqual(closedByRequest, [], 'a hold is not a Close: the restore record stays');
  } finally {
    a.dispose();
  }
});
