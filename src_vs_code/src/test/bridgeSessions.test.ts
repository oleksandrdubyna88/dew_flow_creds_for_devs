import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BridgeSessions, windowOwnership, type Ownership } from '../bridgeSessions';
import type { BridgeConnection } from '../bridgeSession';
import { HEARTBEAT_MS, type LockFs, nodeLockFs } from '../windowLock';
import { HOLDER_FILE, REQUEST_FILE, STATE_FILE, type BoardFs, nodeBoardFs, ownerFolderOf } from '../bridgeBoard';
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

test('S2: a first open that fails leaves no bridge and lets the ownership go', async () => {
  const released: string[] = [];
  const sessions = new BridgeSessions({
    takeOwnership: (key) => Promise.resolve({ owns: () => true, release: () => (released.push(key), Promise.resolve()) }),
    unlocked: () => true,
    onState: () => undefined,
  });
  assert.equal(await sessions.open('a:1', () => Promise.resolve(undefined)), undefined);
  await settle();
  assert.equal(sessions.has('a:1'), false);
  assert.deepEqual(released, ['a:1']);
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

test('F-M7-8: a close another window asked for that fails to end the bridge (its stop throws) keeps the restore record, and rejects nothing', async () => {
  let askClose: (() => void) | undefined;
  const ownership = (_key: string, onCloseRequest?: () => void): Promise<Ownership> => {
    askClose = onCloseRequest;
    return Promise.resolve({ owns: () => true, release: () => Promise.resolve() });
  };
  const sessions = new BridgeSessions({ takeOwnership: ownership, unlocked: () => true, onState: () => undefined });
  const closedByRequest: string[] = [];
  sessions.whenClosedByRequest = (key) => void closedByRequest.push(key);
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const connect = (): Promise<BridgeConnection> =>
      Promise.resolve({ remotePath: '/tmp/s-stuck.sock', exited: new Promise<void>(() => undefined), stop: () => { throw new Error('the listener would not close'); }, publish: () => Promise.resolve({ ok: true }) });
    await sessions.open('acct:srv', connect);
    assert.ok(askClose !== undefined);
    askClose();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(sessions.has('acct:srv'), true, 'the bridge is still held');
    assert.deepEqual(closedByRequest, [], 'so its restore record stays');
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

test('F-M7-8: a heartbeat that ends after the release does not make the bridge ours again, nor write its state into a folder taken anew', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const owners = path.join(ownedDir(scope, 'late-beat'), 'bridge-owners');
  const real = nodeLockFs();
  let armed = false;
  let reads = 0;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let reachedNow: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reachedNow = resolve;
  });
  // The beat reads the holder twice (beat, then holds): the second read has said "ours" and waits until the release is done.
  const io: LockFs = {
    ...real,
    readFile: async (file) => {
      const text = await real.readFile(file);
      reads += armed ? 1 : 0;
      if (armed && reads === 2) {
        reachedNow();
        await gate;
      }
      return text;
    },
  };
  const own = await windowOwnership(owners, io)('acct:srv');
  assert.ok(own !== undefined);
  own.publish?.('open');
  armed = true;
  t.mock.timers.tick(HEARTBEAT_MS);
  await reached;
  armed = false;
  await own.release();
  const folder = ownerFolderOf(owners, 'acct:srv');
  await fsp.mkdir(folder, { recursive: true });
  open();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(own.owns(), false, 'the late beat does not make it ours again');
  assert.equal(await fsp.stat(path.join(folder, STATE_FILE)).then(() => true, () => false), false, 'and writes no state into the new take');
});

test('F-M7-8: a close request a beat read just before the release does not reach the callback, which closes by key and could end a new bridge', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const owners = path.join(ownedDir(scope, 'late-request'), 'bridge-owners');
  const real = nodeBoardFs();
  let armed = false;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let reachedNow: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reachedNow = resolve;
  });
  // The beat has read a request for its own acquisition, and waits until the release is done.
  const board: BoardFs = {
    ...real,
    readFile: async (file) => {
      const text = await real.readFile(file);
      if (armed && file.endsWith(REQUEST_FILE)) {
        armed = false;
        reachedNow();
        await gate;
      }
      return text;
    },
  };
  let asked = 0;
  const own = await windowOwnership(owners, nodeLockFs(), board)('acct:srv', () => void (asked += 1));
  assert.ok(own !== undefined);
  const folder = ownerFolderOf(owners, 'acct:srv');
  const { id } = JSON.parse(await fsp.readFile(path.join(folder, HOLDER_FILE), 'utf8')) as { id: string };
  await fsp.writeFile(path.join(folder, REQUEST_FILE), JSON.stringify({ id, at: Date.now() }));
  armed = true;
  t.mock.timers.tick(HEARTBEAT_MS);
  await reached;
  await own.release();
  open();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(asked, 0, 'the released acquisition asks nothing to close');
});
