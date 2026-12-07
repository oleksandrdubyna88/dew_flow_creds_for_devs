'use strict';
// A lock folder that copies of one test take turns with (#451): `<lock>/pid` holds the pid of the holder.
//
// Three facts keep it safe between processes:
//   - A lock is MADE whole: the folder and its pid file are written under a unique name, then ONE `rename` puts the folder at the lock's path.
//     A rename onto a folder that holds a file fails, so exactly one taker wins and a lock that exists always has its pid file (a lock being
//     removed may show no pid file for a moment: that is "try again", never an error).
//   - A holder that is gone is taken over by moving its folder to a unique `<lock>.stale-<random>` name: one `rename` can win, and the winner
//     reads the pid in the moved folder. If it is still the dead one, the folder is removed; if it is anybody else's (a new holder took the lock
//     between the look and the move), the folder is put back and the loop goes on. A waiter that lost the move finds nothing and tries again.
//   - A folder that vanished between the failed take and the look is "try again"; the wait ends on the lock being free or its holder being gone,
//     and fails at a deadline.
// What is left: a new holder whose folder is moved away and put back is without its lock for that moment, so a third taker could slip in. It
// needs a dead holder, two waiters and a fresh taker inside microseconds; the holder's own release looks at the pid in the lock, so it never
// removes anybody else's.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = { deadlineMs: 180_000, unwrittenMs: 5_000, pollMs: 50 };
const NOT_TAKEN = new Set(['EEXIST', 'ENOTEMPTY', 'ENOTDIR']);

const pidFile = (lock) => path.join(lock, 'pid');
const unique = () => crypto.randomBytes(6).toString('hex');
const remove = (target) => fs.rmSync(target, { recursive: true, force: true });
const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The pid in `lock`'s file: a number, `NaN` for text that is none, `undefined` when there is no file. */
function readPid(lock) {
  try {
    const text = fs.readFileSync(pidFile(lock), 'utf8');
    return /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** Whether a process of `pid` exists (one that cannot be signalled is alive too). */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

/** The age of `lock`'s folder in ms, or `undefined` when it is gone. */
function ageOf(lock) {
  try {
    return Date.now() - fs.statSync(lock).mtimeMs;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** What to do about a lock that exists: `alive` (wait), `busy` (no pid file yet or now: wait), `gone` (take again), `dead` (take it over; `pid` is the dead one, or none). */
function judge(lock, unwrittenMs) {
  const pid = readPid(lock);
  if (Number.isInteger(pid)) {
    return isAlive(pid) ? { kind: 'alive' } : { kind: 'dead', pid };
  }
  const age = ageOf(lock);
  if (age === undefined) {
    return { kind: 'gone' };
  }
  return age > unwrittenMs ? { kind: 'dead', pid: undefined } : { kind: 'busy' };
}

/** Makes the lock whole under a unique name and renames it into place. `true` when it is ours, `false` when the path is taken. */
function tryTake(lock, pid) {
  const made = `${lock}.new-${unique()}`;
  fs.mkdirSync(made);
  fs.writeFileSync(pidFile(made), String(pid));
  try {
    fs.renameSync(made, lock);
    return true;
  } catch (error) {
    remove(made);
    if (NOT_TAKEN.has(error.code)) {
      return false;
    }
    throw error;
  }
}

/** Whether the pid found in a moved folder is the one the look saw: the dead one, or (when the look saw none) none. */
const sameOwner = (found, seen) => (seen === undefined ? !Number.isInteger(found) : found === seen);

/** Takes `lock` over from the dead holder `seen` by moving its folder away; puts the folder back when it is not the dead one's. */
async function takeOver(lock, seen, hooks) {
  await hooks.beforeTakeOver?.();
  const moved = `${lock}.stale-${unique()}`;
  try {
    fs.renameSync(lock, moved);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
  if (sameOwner(readPid(moved), seen)) {
    remove(moved);
  } else {
    try {
      fs.renameSync(moved, lock);
    } catch {
      remove(moved);
    }
  }
  await hooks.afterTakeOver?.();
}

/**
 * Takes `lock`, waiting for a live holder. `options`: `pid` (the holder's; this process's), `deadlineMs`, `unwrittenMs` (how old a folder with no
 * pid file may be before it counts as a dead holder's), `pollMs`, and `hooks` (`afterExists`, `beforeTakeOver`, `afterTakeOver`: a test's way to
 * run another step at those points). Throws at the deadline.
 */
async function takeLock(lock, options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const hooks = settings.hooks ?? {};
  const pid = settings.pid ?? process.pid;
  const deadline = Date.now() + settings.deadlineMs;
  for (;;) {
    if (tryTake(lock, pid)) {
      return;
    }
    await hooks.afterExists?.();
    const verdict = judge(lock, settings.unwrittenMs);
    if (verdict.kind === 'dead') {
      await takeOver(lock, verdict.pid, hooks);
    } else if (verdict.kind !== 'gone') {
      if (Date.now() >= deadline) {
        throw new Error(`another holder kept ${lock} for ${settings.deadlineMs} ms`);
      }
      await sleepFor(settings.pollMs);
    }
  }
}

/** Gives `lock` back when its pid is `pid` (this process's by default): a copy that gave up waiting never took it. Never throws. */
function releaseLock(lock, pid = process.pid) {
  try {
    if (readPid(lock) === pid) {
      const moved = `${lock}.done-${unique()}`;
      fs.renameSync(lock, moved);
      remove(moved);
    }
  } catch {
    // gone already: nothing to give back
  }
}

module.exports = { takeLock, releaseLock, readPid };
