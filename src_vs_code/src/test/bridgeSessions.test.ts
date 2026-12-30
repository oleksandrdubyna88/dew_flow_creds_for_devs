import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { BridgeSessions, windowOwnership, type Ownership } from '../bridgeSessions';
import type { BridgeConnection } from '../bridgeSession';
import { HEARTBEAT_MS, nodeLockFs } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * Change 11.1, the 72-hour slice, S2: the bridges of a window. One window owns a bridge (a second is refused, it does not take over);
 * Close lets the ownership go; Lock ends every connection and the unlock brings them back.
 */

const scope = cleanupScope();
after(() => scope.close());

function connections() {
  const made: { stopped: boolean; end: () => void }[] = [];
  const connect = async (): Promise<BridgeConnection> => {
    let end: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      end = resolve;
    });
    const record = { stopped: false, end };
    made.push(record);
    return {
      remotePath: `/tmp/s-${made.length}.sock`,
      exited,
      stop: () => {
        record.stopped = true;
        end();
      },
      publish: () => Promise.resolve({ ok: true }),
    };
  };
  return { made, connect };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('S2: a second window is refused the bridge another window owns, and gets it once the first lets go (the real WindowLock on disk)', async () => {
  const owners = path.join(ownedDir(scope, 'owners'), 'bridge-owners');
  const first = new BridgeSessions({ takeOwnership: windowOwnership(owners), unlocked: () => true, onState: () => undefined });
  const second = new BridgeSessions({ takeOwnership: windowOwnership(owners), unlocked: () => true, onState: () => undefined });
  const a = connections();
  const b = connections();
  assert.deepEqual(await first.open('acct:srv', a.connect), { remotePath: '/tmp/s-1.sock' });
  assert.equal(await second.open('acct:srv', b.connect), 'owned-elsewhere', 'the second window does not take it over');
  assert.equal(b.made.length, 0, 'and connects nothing');
  assert.equal(await first.close('acct:srv'), true);
  assert.equal(a.made[0].stopped, true);
  assert.deepEqual(await second.open('acct:srv', b.connect), { remotePath: '/tmp/s-1.sock' }, 'after the Close the second window may own it');
  await second.close('acct:srv');
});

test('S2: Lock ends every bridge of the window; the unlock connects each again; Close forgets it', async () => {
  let unlocked = true;
  const released: string[] = [];
  const ownership = (key: string): Promise<Ownership> => Promise.resolve({ owns: () => true, release: () => (released.push(key), Promise.resolve()) });
  const sessions = new BridgeSessions({ takeOwnership: ownership, unlocked: () => unlocked, onState: () => undefined });
  const c = connections();
  await sessions.open('a:1', c.connect);
  await sessions.open('a:2', c.connect);
  unlocked = false;
  sessions.lockAll();
  assert.deepEqual(c.made.map((m) => m.stopped), [true, true], 'Lock ended both');
  assert.equal(sessions.has('a:1'), true, 'a locked bridge is still this window\'s: the unlock brings it back');
  unlocked = true;
  sessions.unlockAll();
  await settle();
  assert.equal(c.made.length, 4, 'each connected again');
  assert.equal(sessions.remotePathFor('a:1'), '/tmp/s-3.sock');
  await sessions.close('a:1');
  assert.equal(sessions.has('a:1'), false);
  assert.deepEqual(released, ['a:1'], 'Close let the ownership go');
  sessions.dispose();
  await settle();
  assert.deepEqual(released, ['a:1', 'a:2'], 'the window going lets every ownership go');
});

test('F-M7-8: a close another window asked for drops the restore record even when the lock release fails, and leaves no rejection unhandled', async () => {
  let askClose: (() => void) | undefined;
  const ownership = (_key: string, onCloseRequest?: () => void): Promise<Ownership> => {
    askClose = onCloseRequest;
    return Promise.resolve({ owns: () => true, release: () => Promise.reject(Object.assign(new Error('EBUSY: the folder is held'), { code: 'EBUSY' })) });
  };
  const sessions = new BridgeSessions({ takeOwnership: ownership, unlocked: () => true, onState: () => undefined });
  const closedByRequest: string[] = [];
  sessions.whenClosedByRequest = (key) => void closedByRequest.push(key);
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const c = connections();
    await sessions.open('acct:srv', c.connect);
    assert.ok(askClose !== undefined, 'the sessions gave the owner a close-request callback');
    askClose();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(sessions.has('acct:srv'), false, 'the bridge is closed');
    assert.equal(c.made[0].stopped, true);
    assert.deepEqual(closedByRequest, ['acct:srv'], 'the restore record goes although the release failed');
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('F-M7-8: a Close whose stop throws keeps the connection, so a second Close stops it again before the lock goes', async () => {
  let releases = 0;
  const ownership = (): Promise<Ownership> => Promise.resolve({ owns: () => true, release: () => Promise.resolve(void (releases += 1)) });
  const sessions = new BridgeSessions({ takeOwnership: ownership, unlocked: () => true, onState: () => undefined });
  let stops = 0;
  const stop = (): void => {
    stops += 1;
    if (stops === 1) {
      throw new Error('the listener would not close');
    }
  };
  const connect = (): Promise<BridgeConnection> =>
    Promise.resolve({ remotePath: '/tmp/s-retry.sock', exited: new Promise<void>(() => undefined), stop, publish: () => Promise.resolve({ ok: true }) });
  await sessions.open('acct:srv', connect);
  await assert.rejects(sessions.close('acct:srv'), /would not close/);
  assert.equal(sessions.has('acct:srv'), true, 'the first Close ended nothing');
  assert.equal(releases, 0, 'so the lock is still held');
  assert.equal(await sessions.close('acct:srv'), true);
  assert.equal(stops, 2, 'the second Close stopped the connection the first could not');
  assert.equal(releases, 1);
});

/** The real lock on disk under a clock and a read of the test's own; `beat` is one heartbeat, up to what follows its last read. */
async function beaten(owners: string, takes = 0) {
  const at = { now: Date.now(), readable: true, writable: true, hangs: false, lost: 0, read: 0 };
  const real = nodeLockFs();
  const answered = (file: string): Promise<string | undefined> => at.hangs ? new Promise(() => undefined) : (at.readable ? real.readOrFail(file) : Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' })));
  const readOrFail = (file: string): Promise<string | undefined> => answered(file).finally(() => void (at.read += 1));
  mock.timers.enable({ apis: ['setInterval'] });
  const ownership = await windowOwnership(owners, { ...real, now: () => at.now, readFile: (file) => answered(file).catch(() => undefined), readOrFail, writeNew: (file, text) => real.writeNew(file, text).finally(() => void (at.now += takes)), rename: (from, to) => (at.writable ? real.rename(from, to) : Promise.reject(new Error('EROFS'))), writeFile: (file, text) => (at.writable ? real.writeFile(file, text) : Promise.reject(new Error('EROFS'))) })('acct:srv', undefined, () => void (at.lost += 1));
  assert.ok(ownership !== undefined);
  const beat = async (after = HEARTBEAT_MS): Promise<void> => {
    const { read, lost } = at;
    at.now += after;
    mock.timers.tick(HEARTBEAT_MS);
    for (const late = Date.now() + 5_000; at.read === read && at.lost === lost; await settle()) {
      assert.ok(Date.now() < late, 'the beat never asked whose the lock is');
    }
    await settle();
  };
  return { at, beat, ownership };
}

test('#520: a beat that cannot read the lock keeps the bridge, until another window may have taken it; a lock that is gone closes it at once', async () => {
  const dir = ownedDir(scope, 'unread');
  try {
    const { at, beat, ownership } = await beaten(path.join(dir, 'unread'));
    at.readable = false;
    await beat();
    assert.deepEqual([at.lost, ownership.owns()], [0, true], 'one failed read says nothing of whose the lock is');
    at.readable = true;
    await beat();
    await beat(60_000);
    assert.equal(at.lost, 0, 'a computer that slept keeps the bridge nobody took');
    at.readable = false;
    await beat(10_000); // the window stood still for a while
    assert.equal(at.lost, 0);
    await beat();
    assert.deepEqual([at.lost, ownership.owns()], [1, false], 'unread for so long that the next beat may be too late');
    await ownership.release();

    mock.timers.reset();
    const stale = await beaten(path.join(dir, 'stale'));
    stale.at.writable = false;
    await stale.beat();
    assert.equal(stale.at.lost, 0);
    await stale.beat();
    await stale.beat();
    assert.deepEqual([stale.at.lost, stale.ownership.owns()], [1, false], 'read as ours, but not refreshed for as long');

    mock.timers.reset();
    const slow = await beaten(path.join(dir, 'slow'), 5_000);
    slow.at.readable = false;
    await slow.beat();
    await slow.beat();
    assert.equal(slow.at.lost, 1, 'the time the lock took to be taken counts');

    mock.timers.reset();
    const stuck = await beaten(path.join(dir, 'stuck'));
    stuck.at.hangs = true;
    for (let tick = 0; tick < 4; tick += 1) {
      stuck.at.now += HEARTBEAT_MS;
      mock.timers.tick(HEARTBEAT_MS);
      await settle();
    }
    assert.deepEqual([stuck.at.lost, stuck.ownership.owns()], [1, false], 'a disk that does not answer does not keep it');

    mock.timers.reset();
    const gone = path.join(dir, 'gone');
    const second = await beaten(gone);
    fs.rmSync(path.join(gone, fs.readdirSync(gone)[0]), { recursive: true });
    await second.beat();
    assert.deepEqual([second.at.lost, second.ownership.owns()], [1, false]);
  } finally {
    mock.timers.reset();
  }
});
