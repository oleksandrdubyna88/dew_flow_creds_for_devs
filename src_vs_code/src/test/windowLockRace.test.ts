import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { BridgeSessions, windowOwnership } from '../bridgeSessions';
import { ownerFolderOf } from '../bridgeBoard';
import { LeasedQueue } from '../leasedQueue';
import { HEARTBEAT_MS, LOCK_TTL_MS, type LockFs, WindowLock, nodeLockFs } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * Two windows that start together after a reboot (#505, F-M7-7). The old lock folder is there and stale, and both windows judge it so. One
 * breaks it and claims; the other then runs the rename it had already decided, which moves whatever stands at the name NOW: the first
 * window's live claim. On real files, because the defect is what a rename moves.
 */

const scope = cleanupScope();
after(() => scope.close());

const KEY = 'acct:srv';

const holderIn = async (dir: string): Promise<string> => (JSON.parse(await fsp.readFile(path.join(dir, 'holder.json'), 'utf8')) as { id: string }).id;

async function holderFile(dir: string, id: string, at = Date.now()): Promise<void> {
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'holder.json'), JSON.stringify({ id, at }));
}

/** A lock as a window killed before a reboot leaves it. */
const staleLock = (dir: string): Promise<void> => holderFile(dir, 'before-the-reboot', Date.now() - LOCK_TTL_MS * 4);

/** A promise and the function that settles it. */
function signal(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve: () => resolve() };
}

/** The real filesystem with the stale break's rename held until `go`: the moment between a window's decision and its rename. */
function heldAtBreak(io: LockFs): { readonly io: LockFs; readonly reached: Promise<void>; readonly go: () => void } {
  const reached = signal();
  const gate = signal();
  let first = true;
  const rename = async (from: string, to: string): Promise<void> => {
    if (first && path.basename(to).includes('.stale-')) {
      first = false;
      reached.resolve();
      await gate.promise;
    }
    return io.rename(from, to);
  };
  return { io: { ...io, rename }, reached: reached.promise, go: gate.resolve };
}

/** Lets real file work finish while the timers are mocked. */
async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  for (const deadline = performance.now() + 5_000; !(await done()) && performance.now() < deadline; ) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function connection() {
  const seen = { made: 0, stopped: 0 };
  const connect = () => {
    seen.made += 1;
    return Promise.resolve({ remotePath: '/tmp/s.sock', exited: new Promise<void>(() => undefined), stop: () => void (seen.stopped += 1), publish: () => Promise.resolve({ ok: true as const }) });
  };
  return { seen, connect };
}

test('two windows break the same stale lock: the second does not move the claim the first has made since, and exactly one holds', async () => {
  const dir = path.join(ownedDir(scope, 'race'), 'lock');
  await staleLock(dir);
  const b = heldAtBreak(nodeLockFs());
  const bTake = new WindowLock(dir, b.io, () => 'B').take();
  await b.reached;
  const a = await new WindowLock(dir, nodeLockFs(), () => 'A').take();
  assert.equal(a?.id, 'A', 'fixture: A broke the stale lock and claimed while B stood between its decision and its rename');
  b.go();

  assert.equal(await bTake, undefined, 'B took nothing');
  assert.equal(await holderIn(dir), 'A', 'and the claim of A stands');
});

test('two windows write at once over a stale lock: no write is lost, and no two run together', async () => {
  const root = ownedDir(scope, 'write-queue');
  const dir = path.join(root, 'write.lock');
  const file = path.join(root, 'counter');
  await staleLock(dir);
  await fsp.writeFile(file, '0');
  let running = 0;
  let together = 0;
  const addOne = async (): Promise<void> => {
    running += 1;
    together = Math.max(together, running);
    const was = Number(await fsp.readFile(file, 'utf8'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fsp.writeFile(file, String(was + 1));
    running -= 1;
  };
  const b = heldAtBreak(nodeLockFs());
  const inB = new LeasedQueue(new WindowLock(dir, b.io)).run(addOne);
  await b.reached;
  const started = signal();
  const inA = new LeasedQueue(new WindowLock(dir, nodeLockFs())).run(() => (started.resolve(), addOne()));
  await started.promise;
  b.go();
  await Promise.all([inA, inB]);

  assert.equal(together, 1, 'the two writes took turns');
  assert.equal(await fsp.readFile(file, 'utf8'), '2', 'and both are in the file');
});

for (const [name, prepare] of [
  ['broke the stale lock itself', staleLock],
  ['claimed a free name while another window was breaking the lock', (dir: string) => fsp.mkdir(`${dir}.stale-${Date.now()}-other`, { recursive: true }).then(() => undefined)],
] as const) {
  test(`a window that ${name} waits longer than a beat, and serves nothing when the lock is another window's by then`, async (t) => {
    const owners = path.join(ownedDir(scope, 'broke-in'), 'bridge-owners');
    const folder = ownerFolderOf(owners, KEY);
    await prepare(folder);
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    t.after(() => mock.timers.reset());
    const c = connection();
    const sessions = new BridgeSessions({ takeOwnership: windowOwnership(owners), unlocked: () => true, onState: () => undefined });
    let answer: unknown;
    void sessions.open(KEY, c.connect).then((given) => (answer = given));
    await until(async () => (await fsp.readFile(path.join(folder, 'holder.json'), 'utf8').catch(() => 'before-the-reboot')).includes('before-the-reboot') === false);
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(HEARTBEAT_MS);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(c.seen.made, 0, 'nothing is served within a beat of the holder it may have moved');

    await holderFile(folder, 'A'); // the claim that was moved aside is put back
    await until(() => (mock.timers.tick(500), answer !== undefined));
    assert.equal(answer, 'owned-elsewhere');
    assert.equal(c.seen.made, 0);
    assert.equal(await holderIn(folder), 'A', 'and the lock of A is left alone');
  });
}

test('a holder that was frozen and lost its lock closes its bridge at its first beat, and keeps the restore record', async (t) => {
  const owners = path.join(ownedDir(scope, 'lost-lock'), 'bridge-owners');
  const folder = ownerFolderOf(owners, KEY);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  const c = connection();
  const dropped: string[] = [];
  const sessions = new BridgeSessions({ takeOwnership: windowOwnership(owners), unlocked: () => true, onState: () => undefined });
  sessions.whenClosedByRequest = (key: string) => void dropped.push(key);
  await sessions.open(KEY, c.connect);
  await holderFile(folder, 'C'); // while this window was frozen, C broke its lock and claimed
  mock.timers.tick(HEARTBEAT_MS);
  await until(() => !sessions.has(KEY));

  assert.equal(sessions.has(KEY), false);
  assert.equal(c.seen.stopped, 1, 'its connection ended');
  assert.deepEqual(dropped, [], 'nobody asked for a Close, so the restore record stays');
  assert.equal(await holderIn(folder), 'C', 'and the lock of C is left alone');
});

test('Windows: a scanner that holds a file of the new claim open does not fail the lock', { skip: process.platform !== 'win32' }, async () => {
  const dir = path.join(ownedDir(scope, 'scanner'), 'lock');
  const io = nodeLockFs();
  let scanner: fsp.FileHandle | undefined;
  const scanned: LockFs = {
    ...io,
    placeDir: async (staged, to) => {
      scanner = await fsp.open(path.join(staged, 'holder.json'), 'r');
      setTimeout(() => void scanner?.close(), 150);
      await io.placeDir?.(staged, to);
    },
  };
  assert.equal((await new WindowLock(dir, scanned, () => 'A').take())?.id, 'A');
  assert.equal(await holderIn(dir), 'A');
});
