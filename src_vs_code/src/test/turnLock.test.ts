import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir, shortSocketRoot } from '../../scripts/lib/leftovers.cjs';

/**
 * #451: the lock that the copies of `itestOwnTmp.test.ts` take turns with (`scripts/lib/turnLock.cjs`). Two races of its first form were found in
 * review: (1) the holder finishes and removes the lock between the failed take and the look at its pid, so the look threw; (2) two waiters see
 * the same dead holder, the first takes over and holds a new lock, and the second removes THAT lock. Each test injects one interleaving through
 * the module's hooks, at the point where it happens, so none of them waits for a lucky timing.
 */

const requireScript = createRequire(__filename);
const turnLock = requireScript(path.join(__dirname, '..', '..', 'scripts', 'lib', 'turnLock.cjs')) as {
  takeLock(lock: string, options?: Options): Promise<void>;
  releaseLock(lock: string, pid?: number): void;
  readPid(lock: string): number | undefined;
};

interface Options {
  pid?: number;
  deadlineMs?: number;
  unwrittenMs?: number;
  pollMs?: number;
  hooks?: { afterExists?: () => unknown; beforeTakeOver?: () => unknown; afterTakeOver?: () => unknown };
}

const scope = cleanupScope();
after(() => scope.close());
const skip = process.platform === 'win32' ? 'a pid file and rename of folders: POSIX only' : false;
const home = ownedDir(scope, 'tlk', { parent: shortSocketRoot() });
let counter = 0;
const lockOf = (): string => path.join(home, `lock-${(counter += 1)}`);
const FAST = { pollMs: 5, deadlineMs: 5_000 };
const SELF = process.pid;
const OTHER = process.ppid;

/** A pid that no process has: the pid of a child that has ended and been waited for. */
const deadPid = (): number => {
  const pid = spawnSync(process.execPath, ['-e', '']).pid;
  assert.ok(pid > 0 && spawnSync('kill', ['-0', String(pid)]).status !== 0, 'the pid is of a process that is gone');
  return pid;
};

/** A lock folder as a holder of `pid` leaves it. */
function held(lock: string, pid: number): void {
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), String(pid));
}
const leftovers = (lock: string): string[] => fs.readdirSync(home).filter((name) => name.startsWith(`${path.basename(lock)}.`));

test('[TL1] a free lock is taken and given back; a live holder keeps it until the deadline', { skip }, async () => {
  const lock = lockOf();
  await turnLock.takeLock(lock, { ...FAST, pid: SELF });
  assert.equal(turnLock.readPid(lock), SELF);
  await assert.rejects(turnLock.takeLock(lock, { pollMs: 5, deadlineMs: 60, pid: OTHER }), /kept .* for 60 ms/, 'a live holder is never taken over');
  assert.equal(turnLock.readPid(lock), SELF, 'the waiter that gave up did not touch it');
  turnLock.releaseLock(lock, OTHER);
  assert.equal(turnLock.readPid(lock), SELF, 'a release by a pid that is not the holder\'s removes nothing');
  turnLock.releaseLock(lock, SELF);
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(leftovers(lock), []);
});

test('[TL2] the holder finishes between the failed take and the look: the lock is taken, nothing throws', { skip }, async () => {
  const lock = lockOf();
  held(lock, OTHER);
  let calls = 0;
  await turnLock.takeLock(lock, {
    ...FAST,
    pid: SELF,
    hooks: {
      afterExists: () => {
        calls += 1;
        fs.rmSync(lock, { recursive: true });
      },
    },
  });
  assert.equal(calls, 1);
  assert.equal(turnLock.readPid(lock), SELF);
});

test('[TL3] a lock folder with no pid file (its holder is removing it) is waited for, then taken; an empty one is simply replaced', { skip }, async () => {
  const lock = lockOf();
  held(lock, OTHER);
  const steps: string[] = [];
  await turnLock.takeLock(lock, {
    ...FAST,
    pid: SELF,
    hooks: {
      afterExists: () => {
        steps.push('look');
        if (steps.length === 1) {
          fs.rmSync(path.join(lock, 'pid'));
          fs.writeFileSync(path.join(lock, 'half-removed'), '');
        } else {
          fs.rmSync(lock, { recursive: true });
        }
      },
    },
  });
  assert.deepEqual(steps, ['look', 'look'], 'the first look met a folder with no pid file and waited; the second met nothing');
  assert.equal(turnLock.readPid(lock), SELF);
});

test('[TL4] a folder that never gets a pid file, and one whose holder is dead, are taken over', { skip }, async () => {
  const bare = lockOf();
  fs.mkdirSync(bare);
  await turnLock.takeLock(bare, { ...FAST, pid: SELF, unwrittenMs: 20 });
  assert.equal(turnLock.readPid(bare), SELF);
  const dead = lockOf();
  held(dead, deadPid());
  await turnLock.takeLock(dead, { ...FAST, pid: SELF });
  assert.equal(turnLock.readPid(dead), SELF);
  assert.deepEqual([...leftovers(bare), ...leftovers(dead)], [], 'the moved-away folders are removed');
});

test('[TL5] two waiters see the same dead holder: the second does not remove the first\'s new lock', { skip }, async () => {
  const lock = lockOf();
  held(lock, deadPid());
  let first = true;
  let seenAfter: number | undefined;
  const second = turnLock.takeLock(lock, {
    ...FAST,
    pid: OTHER,
    hooks: {
      // The second waiter has judged the holder dead and is about to move its folder: the first waiter runs to the end here.
      beforeTakeOver: async () => {
        if (first) {
          first = false;
          await turnLock.takeLock(lock, { ...FAST, pid: SELF });
        }
      },
      // The second waiter has moved the first one's live lock away, read its pid, and put it back: it is whole, with the first one's pid.
      afterTakeOver: () => {
        seenAfter = turnLock.readPid(lock);
        setTimeout(() => turnLock.releaseLock(lock, SELF), 20);
      },
    },
  });
  await second;
  assert.equal(seenAfter, SELF, 'the first waiter\'s lock was intact after the second one\'s attempt');
  assert.equal(turnLock.readPid(lock), OTHER, 'the second waiter took it only after the first gave it back');
  assert.deepEqual(leftovers(lock), []);
});
