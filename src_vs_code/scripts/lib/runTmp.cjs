'use strict';
// What a harness run may call its own in the machine's SHARED short socket root (issue #451).
//
// Some of the product's paths are fixed words the harness cannot move into its owned folder: the bridge's forwarded socket is
// `/tmp/creds-<user>-<id>.sock` (`sshBridge.ts`), the install script is `/tmp/creds-install.$$.sh` (`remoteCliInstall.ts`). The guards of
// the rows (M1.18, M2.5 and the guards of the other rows that call `standInGuard`, P1.7) therefore list that root before and after, and say
// "a new `creds-*` name is a leak". Two runs on one machine (two worktrees, one CI runner with two jobs) then read each other's LIVE socket
// and owned folder as their own leak.
//
// The cure keeps the guard's teeth: a new name is dropped from the list ONLY on positive evidence that another run, alive right now, holds
// it. Anything else is still new, still a finding: a name nobody holds (the product left it, or a killed run did), a socket held by a process
// of THIS run's tree, a socket held by an orphan that carries no mark of another run.
//
//   - The run's root is the pid of the harness's main process, written once into `CREDS_ITEST_RUN_ROOT` at its start. Every child
//     inherits it, so a process is "ours" by the chain of its parents OR by the value in its own environment (an orphan whose parent ended).
//   - A process is "another run's" when its environment names a DIFFERENT root, or it, or one of its parents, is a `ssh-agent-itest` main
//     process that is not ours.
//   - A name is another run's when it is a socket whose holders are ALL another run's, or an owned folder (or its `.owner` claim) whose claim
//     names a live process that is another run's.
//
// Linux only: it reads `/proc`. Anywhere else, and with no root set, nothing is ever another run's, so the guards judge exactly as before.
const fs = require('node:fs');
const path = require('node:path');
const { readOwner, processProbe, shortSocketRoot } = require('./leftovers.cjs');

/** The environment variable that carries the run's root pid to every process it starts. */
const RUN_ROOT_ENV = 'CREDS_ITEST_RUN_ROOT';
/** Part of the command line of a harness main process: how a parent that never got the variable is still known as a run's main. */
const RUN_MAIN_MARK = 'ssh-agent-itest';
/** A parent chain longer than this is a loop or a broken read, never a real tree. */
const MAX_DEPTH = 64;

/** The run's root, written into `env` once at the start of the harness's main process (an inherited value of a different run is replaced). */
function claimRunRoot(env = process.env, pid = process.pid) {
  env[RUN_ROOT_ENV] = String(pid);
  return pid;
}

/** The root pid that `env` names, or `undefined`. */
function runRootOf(env = process.env) {
  const value = Number(env[RUN_ROOT_ENV]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/** The file of `pid` under `proc`, or `undefined` when it cannot be read (the process ended, or is another user's). */
function readProc(pid, name, proc) {
  try {
    return fs.readFileSync(path.join(proc, String(pid), name));
  } catch {
    return undefined;
  }
}

/** The parent of `pid` from its `stat` (the name field may hold spaces and `)`, so the fields start after the LAST `)`), or `undefined`. */
function parentOf(pid, proc = '/proc') {
  const stat = readProc(pid, 'stat', proc)?.toString('latin1');
  const fields = stat?.slice(stat.lastIndexOf(')') + 2).split(' ');
  const parent = Number(fields?.[1]);
  return Number.isInteger(parent) ? parent : undefined;
}

/** The value of `CREDS_ITEST_RUN_ROOT` in the environment `pid` was started with, or `undefined`. */
function rootInEnvironment(pid, proc = '/proc') {
  const text = readProc(pid, 'environ', proc)?.toString('latin1');
  const line = text?.split('\0').find((one) => one.startsWith(`${RUN_ROOT_ENV}=`));
  const value = Number(line?.slice(RUN_ROOT_ENV.length + 1));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/** The pids from `pid` up to the top (itself first). */
function lineage(pid, proc = '/proc') {
  const found = [];
  let at = pid;
  while (at !== undefined && at > 0 && found.length < MAX_DEPTH && !found.includes(at)) {
    found.push(at);
    at = parentOf(at, proc);
  }
  return found;
}

/**
 * Whose is `pid`: `own` (the root is in its parent chain, or its environment names our root), `other` (positive evidence of another run:
 * its environment names a different root, or it or a parent has `ssh-agent-itest` in its command line and is not our root), or `unknown`
 * (a dead process, one that cannot be read, or one with no mark at all). Only `other` ever lets a name pass.
 */
function whoseProcess(pid, root, proc = '/proc') {
  const chain = lineage(pid, proc);
  if (chain.length === 0 || readProc(pid, 'stat', proc) === undefined) {
    return 'unknown';
  }
  if (chain.includes(root) || rootInEnvironment(pid, proc) === root) {
    return 'own';
  }
  const named = rootInEnvironment(pid, proc);
  if (named !== undefined) {
    return 'other';
  }
  const mainOfAnother = chain.some((one) => one !== root && (readProc(one, 'cmdline', proc)?.toString('latin1') ?? '').includes(RUN_MAIN_MARK));
  return mainOfAnother ? 'other' : 'unknown';
}

/** The inode of each unix socket bound at `socketPath`, read from `<proc>/net/unix` (the last column of a line is the path). */
function inodesBoundTo(socketPath, proc = '/proc') {
  let text;
  try {
    text = fs.readFileSync(path.join(proc, 'net', 'unix'), 'latin1');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((cells) => cells.length >= 8 && cells.slice(7).join(' ') === socketPath)
    .map((cells) => cells[6]);
}

/** The pids that hold an open descriptor of one of `inodes`, from `<proc>/<pid>/fd`; a process that cannot be read is not listed. */
function holdersOf(inodes, proc = '/proc') {
  if (inodes.length === 0) {
    return [];
  }
  const wanted = new Set(inodes.map((inode) => `socket:[${inode}]`));
  const holders = [];
  for (const entry of fs.readdirSync(proc)) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    try {
      const held = fs.readdirSync(path.join(proc, entry, 'fd')).some((fd) => wanted.has(fs.readlinkSync(path.join(proc, entry, 'fd', fd))));
      if (held) {
        holders.push(Number(entry));
      }
    } catch {
      // ended, or not ours to read
    }
  }
  return holders;
}

/** The target an owned folder's claim names: `<folder>.owner` is the claim of `<folder>`, and a folder is judged by its own claim. */
const claimTarget = (full) => (full.endsWith('.owner') ? full.slice(0, -'.owner'.length) : full);

/**
 * Is `full` (a path in the shared root) held, right now, by ANOTHER run? A socket: it has holders and every one is `other`. An owned
 * folder or its claim file: the claim names a process that is alive and not this run's. Anything else, and every doubt, is `false`.
 */
function heldByAnotherRun(full, root = runRootOf(), proc = '/proc') {
  if (root === undefined || process.platform !== 'linux') {
    return false;
  }
  let stat;
  try {
    stat = fs.lstatSync(full);
  } catch {
    return false;
  }
  if (stat.isSocket()) {
    const holders = holdersOf(inodesBoundTo(full, proc), proc);
    return holders.length > 0 && holders.every((pid) => whoseProcess(pid, root, proc) === 'other');
  }
  const claim = readOwner(claimTarget(full), 'folder');
  if (claim === null || claim.unreadable === true || processProbe(claim.pid).state !== 'live') {
    return false;
  }
  // A claim is a statement of ownership by a live process: any live process that is not this run's holds it. (Another test suite of the same user,
  // with no mark of a harness, makes owned folders in the shared root too.) A claim of this run, or of a dead process, stays a finding.
  return whoseProcess(claim.pid, root, proc) !== 'own';
}

/** Whether `full` exists now: a name in a listing that another run removed since (a folder and its claim, at the end of its test) is no leftover. */
function stillThere(full) {
  try {
    fs.lstatSync(full);
    return true;
  } catch {
    return false;
  }
}

/**
 * The names new in `after` since `before`, minus those another live run holds: what THIS run (or nobody) made. `folder` is the shared root
 * the names are in; `runRoot` is this run's root pid (the environment's by default; with none, nothing is dropped). A name that is gone by the
 * time it is judged is dropped too: it is no leftover.
 */
function newNamesOfThisRun(before, after, { folder = shortSocketRoot(), runRoot = runRootOf() } = {}) {
  return after.filter((name) => !before.includes(name) && stillThere(path.join(folder, name)) && !heldByAnotherRun(path.join(folder, name), runRoot));
}

module.exports = {
  RUN_ROOT_ENV,
  claimRunRoot,
  runRootOf,
  parentOf,
  lineage,
  rootInEnvironment,
  whoseProcess,
  inodesBoundTo,
  holdersOf,
  heldByAnotherRun,
  newNamesOfThisRun,
};
