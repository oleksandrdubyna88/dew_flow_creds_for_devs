import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCK_TTL_MS, LockFs, WindowLock } from '../windowLock';
import { LeasedQueue, sweepWithRetry } from '../leasedQueue';

/**
 * The lock, and the queue that uses it.
 *
 * <p>Everything here is over a fake filesystem, which is the point of the port: the claim, the stale
 * break and the fenced release are decisions, and a decision that can only be shown by opening two
 * real VS Code windows is one nobody checks again.</p>
 *
 * <p>The first test is the one the whole design rests on. `mkdir` without `recursive` either creates
 * the directory or fails — that is the atomic operation the review round said to name before building
 * anything, after three vendors independently refuted a lease built on a store with no
 * compare-and-swap.</p>
 */

interface FakeFs extends LockFs {
  readonly dirs: Set<string>;
  readonly files: Map<string, string>;
  clock: number;
}

/** A folder moves with its files, as on a real filesystem: a stale lock's holder file must not be left for the claim that follows. */
function moveFiles(files: Map<string, string>, from: string, to: string): void {
  for (const [file, text] of [...files].filter(([name]) => name.startsWith(`${from}/`))) {
    files.delete(file);
    files.set(to + file.slice(from.length), text);
  }
}

/**
 * One spelling for every path the fake keeps. The lock joins its file names with `path.join`, which on Windows writes `\` for every
 * separator, the leading one too, while the folder it was given keeps `/` (the CI job on `windows-latest`).
 */
function same(path: string): string {
  return path.replace(/\\/g, '/');
}

function fakeFs(): FakeFs {
  const dirs = new Set<string>();
  const files = new Map<string, string>();
  const made = new Map<string, number>();
  const io: FakeFs = {
    dirs,
    files,
    clock: 1_000_000,
    mkdir: (raw) => {
      const dir = same(raw);
      // The whole primitive: creating an existing directory is a FAILURE, never a success — and it
      // fails with a CODE, because only that code means contention. Anything else is a real
      // filesystem problem and must not be mistaken for a peer.
      if (dirs.has(dir)) {
        return Promise.reject(Object.assign(new Error('EEXIST'), { code: 'EEXIST' }));
      }
      dirs.add(dir);
      made.set(dir, io.clock);
      return Promise.resolve();
    },
    writeFile: (file, text) => {
      files.set(same(file), text);
      return Promise.resolve();
    },
    writeNew: (file, text) => (files.has(same(file)) ? Promise.reject(Object.assign(new Error('EEXIST'), { code: 'EEXIST' })) : io.writeFile(file, text)),
    rename: (rawFrom, rawTo) => {
      const [from, to] = [same(rawFrom), same(rawTo)];
      if (dirs.has(from)) {
        dirs.delete(from);
        dirs.add(to);
        made.set(to, made.get(from) ?? io.clock);
        made.delete(from);
        moveFiles(files, from, to);
        return Promise.resolve();
      }
      const text = files.get(from);
      if (text === undefined) {
        return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
      }
      files.delete(from);
      files.set(to, text);
      return Promise.resolve();
    },
    readFile: (file) => Promise.resolve(files.get(same(file))),
    readOrFail: (file) => io.readFile(file),
    remove: (raw) => {
      const dir = same(raw);
      dirs.delete(dir);
      made.delete(dir);
      [...files.keys()].filter((f) => f.startsWith(dir)).forEach((f) => files.delete(f));
      return Promise.resolve();
    },
    createdAt: (dir) => Promise.resolve(made.get(same(dir))),
    now: () => io.clock,
  };
  return io;
}

const DIR = '/profile/write.lock';

function lock(io: LockFs, id: string): WindowLock {
  return new WindowLock(DIR, io, () => id);
}

test('the second window does not get the lock — the atomic mkdir is the whole primitive', async () => {
  const io = fakeFs();

  const first = await lock(io, 'A').take();
  const second = await lock(io, 'B').take();

  assert.notEqual(first, undefined, 'the first claim creates the directory');
  assert.equal(second, undefined, 'and the second finds it there, which is a failure and not a merge');
});

test('a holder that stopped saying it was alive is broken, and only then', async () => {
  // The TTL is a liveness signal, not a deadline: it is the heartbeat going quiet that makes a lock
  // takeable, which is what a killed window and a wedged one have in common.
  const io = fakeFs();
  await lock(io, 'A').take();

  io.clock += LOCK_TTL_MS - 1;
  assert.equal(await lock(io, 'B').take(), undefined, 'still fresh, still held');

  io.clock += 2;
  assert.notEqual(await lock(io, 'B').take(), undefined, 'gone quiet for longer than the TTL');
});

test('a heartbeat keeps a long operation holding it, however long it runs', async () => {
  const io = fakeFs();
  const a = lock(io, 'A');
  const held = await a.take();

  for (let elapsed = 0; elapsed < LOCK_TTL_MS * 3; elapsed += LOCK_TTL_MS / 2) {
    io.clock += LOCK_TTL_MS / 2;
    await a.beat(held!);
  }

  assert.equal(await lock(io, 'B').take(), undefined, 'three TTLs later and still legitimately held');
});

test('a broken holder cannot delete the lock of the window that replaced it', async () => {
  // The fencing check. Without it the release is the failure the lock exists to prevent, arriving
  // through the exit: A overruns, B takes over, A finishes and removes B's lock, and two run.
  const io = fakeFs();
  const a = lock(io, 'A');
  const stale = await a.take();
  io.clock += LOCK_TTL_MS + 1;
  const b = lock(io, 'B');
  const fresh = await b.take();
  assert.notEqual(fresh, undefined, 'B broke the stale lock and holds it');

  await a.release(stale!);

  assert.equal(await lock(io, 'C').take(), undefined, "A's release did not free B's lock");
  await b.release(fresh!);
  assert.notEqual(await lock(io, 'C').take(), undefined, 'and B releasing it does free it');
});

test('a broken holder cannot resurrect its claim with a heartbeat either', async () => {
  const io = fakeFs();
  const a = lock(io, 'A');
  const stale = await a.take();
  io.clock += LOCK_TTL_MS + 1;
  const fresh = await lock(io, 'B').take();

  await a.beat(stale!);
  io.clock += LOCK_TTL_MS - 1;

  assert.equal(await lock(io, 'C').take(), undefined, "B's lock is what stands");
  assert.notEqual(fresh, undefined);
});

test('a window killed between its mkdir and its write does not lock the profile for ever', async () => {
  // The directory exists and names nobody. Without the created-at fallback its age is unknowable and
  // the profile is held by a claim that never finished.
  const io = fakeFs();
  await io.mkdir(DIR);

  assert.equal(await lock(io, 'B').take(), undefined, 'fresh enough to respect');
  io.clock += LOCK_TTL_MS + 1;
  assert.notEqual(await lock(io, 'B').take(), undefined, 'and stale enough to break');
});

test('the sweep SKIPS while another window holds it — and comes back', async () => {
  // Skipping is right: the other window is doing this work. Skipping and never returning is a leak,
  // because the sweep runs once at startup and the holder may be killed a moment later.
  const io = fakeFs();
  await lock(io, 'OTHER').take();
  const queue = new LeasedQueue(lock(io, 'MINE'), { every: () => ({ stop: () => undefined }) });
  const retries: number[] = [];
  let ran = 0;

  const answer = await sweepWithRetry(queue, () => {
    ran += 1;
    return Promise.resolve(['acc-1']);
  }, { after: (ms) => retries.push(ms), attempts: 3 });

  assert.deepEqual(answer, [], 'it finished nothing, and said so honestly');
  assert.equal(ran, 0, 'the work did not run');
  assert.deepEqual(retries, [LOCK_TTL_MS], 'and it asked to be tried again once the lock could be broken');
});

test('the sweep runs normally when nothing holds the lock', async () => {
  const io = fakeFs();
  const queue = new LeasedQueue(lock(io, 'MINE'), { every: () => ({ stop: () => undefined }) });

  const answer = await sweepWithRetry(queue, () => Promise.resolve(['acc-1']), { after: () => undefined });

  assert.deepEqual(answer, ['acc-1']);
});

test('a filesystem problem is NOT another window — it is reported, not waited on', async () => {
  // Found by three reviewers in one round, and it is the fresh-install case: `globalStorageUri` is
  // created lazily, so the first mkdir fails with ENOENT. Treated as contention that becomes an
  // infinite poll behind a notice saying another window is writing, which is never true.
  const io = fakeFs();
  const broken: LockFs = {
    ...io,
    mkdir: () => Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })),
  };

  await assert.rejects(() => new WindowLock(DIR, broken, () => 'A').take(), /ENOENT/);
});

test('a window killed while it broke a stale lock does not lock the profile for ever', async () => {
  const io = fakeFs();
  await lock(io, 'dead').take();
  io.clock += LOCK_TTL_MS;
  await io.mkdir(`${DIR}.break`); // a window began to break the stale lock, and was killed there

  assert.equal(await lock(io, 'A').take(), undefined, 'a break that has just begun is another window at work');
  io.clock += LOCK_TTL_MS;
  assert.equal((await lock(io, 'A').take())?.id, 'A', 'one that is as old as a dead lock is cleared, and the lock is free to take');
});
