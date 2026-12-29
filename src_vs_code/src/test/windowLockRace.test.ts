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
 * Two windows that start together after a crash (#505, F-M7-7). The old lock is there and stale, and both windows judge it so. One breaks
 * it and claims; the other must not act on what it saw before that. On real files, because the defect is what a rename moves.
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

/** Where the window that comes second is held: right after it judged the lock stale, or right before it moves the lock away. */
const AFTER_JUDGING = /\.(break|stale-[^/\\]*)$/;
const BEFORE_MOVING = /\.stale-[^/\\]*$/;

/** The real filesystem that stands still, once, at the first folder it would make or rename to a name like `at`, until `go`. */
function heldAt(at: RegExp): { readonly io: LockFs; readonly reached: Promise<void>; readonly go: () => void } {
  const real = nodeLockFs();
  const reached = signal();
  const gate = signal();
  let first = true;
  const stop = async (name: string): Promise<void> => {
    if (first && at.test(name)) {
      first = false;
      reached.resolve();
      await gate.promise;
    }
  };
  const io: LockFs = { ...real, mkdir: (dir) => stop(dir).then(() => real.mkdir(dir)), rename: (from, to) => stop(to).then(() => real.rename(from, to)) };
  return { io, reached: reached.promise, go: gate.resolve };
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

for (const [name, at] of [['it judged the lock', AFTER_JUDGING], ['it is about to move the lock away', BEFORE_MOVING]] as const) {
  test(`two windows break one stale lock, and one of them stands still when ${name}: exactly one holds`, async () => {
    const dir = path.join(ownedDir(scope, 'race'), 'lock');
    await staleLock(dir);
    const b = heldAt(at);
    const bTake = new WindowLock(dir, b.io, () => 'B').take();
    await b.reached;
    const a = await new WindowLock(dir, nodeLockFs(), () => 'A').take();
    b.go();
    const holding = [a, await bTake].flatMap((held) => held?.id ?? []);

    assert.equal(holding.length, 1, 'one window holds, not two and not none');
    assert.equal(await holderIn(dir), holding[0], 'and the lock names it');
  });
}

test('two windows write at once over a stale lock: no write is lost, and no two run together', async () => {
  const root = ownedDir(scope, 'write-queue');
  const dir = path.join(root, 'write.lock');
  const file = path.join(root, 'counter');
  await staleLock(dir);
  await fsp.writeFile(file, '0');
  let running = 0;
  let together = 0;
  const addOne = async (between: () => Promise<void>): Promise<void> => {
    running += 1;
    together = Math.max(together, running);
    const was = Number(await fsp.readFile(file, 'utf8'));
    await between();
    await fsp.writeFile(file, String(was + 1));
    running -= 1;
  };
  const b = heldAt(AFTER_JUDGING);
  // B has acted on its old decision once it either writes, or finds the lock taken again.
  const bActed = signal();
  let released = false;
  const mkdir = (name: string): Promise<void> =>
    b.io.mkdir(name).catch((error: unknown) => {
      if (released && name === dir) {
        bActed.resolve();
      }
      throw error;
    });
  const inB = new LeasedQueue(new WindowLock(dir, { ...b.io, mkdir })).run(() => addOne(() => Promise.resolve(bActed.resolve())));
  await b.reached;
  const aStarted = signal();
  const inA = new LeasedQueue(new WindowLock(dir, nodeLockFs())).run(() => addOne(() => (aStarted.resolve(), bActed.promise)));
  await aStarted.promise;
  released = true;
  b.go();
  await Promise.all([inA, inB]);

  assert.equal(together, 1, 'the two writes took turns');
  assert.equal(await fsp.readFile(file, 'utf8'), '2', 'and both are in the file');
});

test('a window that stood still between its claim and its holder file for longer than the TTL does not write over the window that replaced it', async () => {
  const dir = path.join(ownedDir(scope, 'late-claim'), 'lock');
  const real = nodeLockFs();
  const reached = signal();
  const gate = signal();
  const slow = new WindowLock(dir, { ...real, writeNew: async (file, text) => (reached.resolve(), await gate.promise, real.writeNew(file, text)) }, () => 'A').take();
  await reached.promise;
  const c = await new WindowLock(dir, { ...real, now: () => Date.now() + LOCK_TTL_MS * 2 }, () => 'C').take();
  assert.equal(c?.id, 'C', 'fixture: C broke the claim that was never finished');
  gate.resolve();

  assert.equal(await slow, undefined, 'A has no claim');
  assert.equal(await holderIn(dir), 'C', 'and C still holds');
});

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

test('Windows: a stale lock whose holder file another program has open for a moment is still broken', { skip: process.platform !== 'win32' }, async () => {
  const dir = path.join(ownedDir(scope, 'scanner'), 'lock');
  await staleLock(dir);
  const scanner = await fsp.open(path.join(dir, 'holder.json'), 'r');
  setTimeout(() => void scanner.close(), 60);
  assert.equal((await new WindowLock(dir, nodeLockFs(), () => 'A').take())?.id, 'A');
});
