import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import { cleanupScope, formatOwner, ownedDir, shortSocketRoot, thisOwner } from '../../scripts/lib/leftovers.cjs';

/**
 * Issue #451: the stray-name guards of `npm run itest:ssh-agent` (M1.18, the stand-in guard of M2.5 and of the other rows, P1.7) listed the
 * machine's SHARED short socket root, so two runs on one machine read each other's live bridge socket as their own leak. They now drop a new name
 * only on positive evidence that ANOTHER run, alive now, holds it (`scripts/lib/runTmp.cjs`).
 *
 * <p>Held here: (1) a socket or an owned folder of another live run is no finding, in the helper and in the two real guards; (2) every leak that is
 * this run's stays a finding: a socket held by a process of this run's tree, a socket nobody holds, a socket held by an orphan with no mark of
 * another run, an owned folder whose claim names this run, a dead process or nobody. Linux only: the helper reads `/proc`.</p>
 */

const SCRIPTS = path.join(__dirname, '..', '..', 'scripts');
const requireScript = createRequire(__filename);
const runTmp = requireScript(path.join(SCRIPTS, 'lib', 'runTmp.cjs')) as {
  RUN_ROOT_ENV: string;
  claimRunRoot(env?: Record<string, string | undefined>, pid?: number): number;
  runRootOf(env?: Record<string, string | undefined>): number | undefined;
  whoseProcess(pid: number, root: number): 'own' | 'other' | 'unknown';
  heldByAnotherRun(full: string, root?: number): boolean;
  newNamesOfThisRun(before: string[], after: string[], options?: { folder?: string; runRoot?: number }): string[];
};
const linux = process.platform === 'linux';
const skip = linux ? false : 'reads /proc: Linux only';

const scope = cleanupScope();
after(() => scope.close());
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The private folder of the helper's tests; made once the lock below is held. */
let folder = '';

/**
 * Two copies of this file at once (two worktrees' suites; a repeat under load) read each other's owned folders and sockets in the shared root
 * as new names, so OT7 went red now and then (seen in a 5-round run of 4 copies, #451). The copies take turns: one lock folder with the holder's
 * pid, taken before any folder or socket is made and released after the last one is removed. The wait ends on the lock being free or its
 * holder being gone, and fails at a deadline; a fixed sleep decides nothing.
 */
const LOCK = path.join(shortSocketRoot(), 'itest451-unit-lock');
const LOCK_DEADLINE_MS = 180_000;
const LOCK_UNWRITTEN_MS = 5_000;

/** Whether the process of the lock's pid file has gone, or the file never came (the taker died between the two steps). */
function lockIsStale(): boolean {
  try {
    process.kill(Number(fs.readFileSync(path.join(LOCK, 'pid'), 'utf8')), 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH' || Date.now() - fs.statSync(LOCK).mtimeMs > LOCK_UNWRITTEN_MS;
  }
}

/** Takes the lock, waiting for a holder that is alive. */
async function takeLock(): Promise<void> {
  const deadline = Date.now() + LOCK_DEADLINE_MS;
  for (;;) {
    try {
      fs.mkdirSync(LOCK);
      fs.writeFileSync(path.join(LOCK, 'pid'), String(process.pid));
      return;
    } catch (error) {
      assert.equal((error as NodeJS.ErrnoException).code, 'EEXIST', 'the lock folder could be made');
    }
    if (lockIsStale()) {
      fs.rmSync(LOCK, { recursive: true, force: true });
    } else {
      assert.ok(Date.now() < deadline, `another copy of this file held ${LOCK} for ${LOCK_DEADLINE_MS} ms`);
      await sleep(50);
    }
  }
}

before(async () => {
  if (linux) {
    await takeLock();
    folder = ownedDir(scope, 'otmp', { parent: shortSocketRoot() });
  }
});
/** Gives the lock back, only when it is this process's: a copy that gave up waiting never took it. */
function releaseLock(): void {
  try {
    if (fs.readFileSync(path.join(LOCK, 'pid'), 'utf8') === String(process.pid)) {
      fs.rmSync(LOCK, { recursive: true, force: true });
    }
  } catch {
    // not there: nothing to give back
  }
}
after(releaseLock);

/** Holds a unix socket at `argv[1]` until it is ended. */
const HOLDER = "require('node:net').createServer().listen(process.argv[1], () => console.log('bound')); setInterval(() => undefined, 1000);";
/** A stand-in for another run's main process: a `node` whose command line holds `ssh-agent-itest`, which starts a holder of `argv[1]`. */
const FAKE_MAIN = `const { spawn } = require('node:child_process'); spawn(process.execPath, ['-e', ${JSON.stringify(HOLDER)}, process.argv[1]], { stdio: 'inherit' }); setInterval(() => undefined, 1000);`;

const started: number[] = [];
after(() => {
  for (const pid of started) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone already
    }
  }
});

/** Waits (at most 5 s) until `socket` exists; its holder has bound it by then. */
async function bound(socket: string): Promise<void> {
  for (let waited = 0; waited < 5_000 && !fs.existsSync(socket); waited += 25) {
    await sleep(25);
  }
  assert.ok(fs.existsSync(socket), `the holder bound ${socket}`);
}

/** A child of THIS process (so of this run's tree) that holds `socket`, with `env` as its environment. */
async function ownHolder(socket: string, env?: NodeJS.ProcessEnv): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['-e', HOLDER, socket], { stdio: 'ignore', ...(env === undefined ? {} : { env }) });
  started.push(child.pid ?? 0);
  await bound(socket);
  return child;
}

/** A process that only stays alive. */
const SLEEPER = 'setInterval(() => undefined, 1000);';

interface Orphan {
  readonly env?: NodeJS.ProcessEnv;
  readonly main?: boolean;
}

/** The program an orphan runs: the stand-in of another run's main, a holder of `socket`, or a process that only stays alive. */
const codeOf = (socket: string | undefined, main: boolean): string => (main ? FAKE_MAIN : socket === undefined ? SLEEPER : HOLDER);

/** Starts `code` through a shell that exits at once, so the process is no child of this one; answers its pid. */
function startAway(code: string, socket: string | undefined, main: boolean, env: NodeJS.ProcessEnv | undefined): number {
  const words = ['-c', 'node -e "$1" "$2" "$3" >/dev/null 2>&1 </dev/null & echo $!', 'sh', code, socket ?? 'none', main ? 'ssh-agent-itest.cjs' : 'none'];
  return Number(execFileSync('sh', words, { encoding: 'utf8', env }).trim());
}

/**
 * A process that is NOT of this run's tree. With a `socket` it holds that socket (and waits until it is bound); with `main` it is the stand-in
 * of another run's main process, whose command line holds `ssh-agent-itest.cjs` and which holds the socket through a child of its own.
 */
async function orphan(socket: string | undefined, options: Orphan = {}): Promise<number> {
  const pid = startAway(codeOf(socket, options.main === true), socket, options.main === true, options.env);
  started.push(pid);
  if (socket !== undefined) {
    await bound(socket);
  }
  return pid;
}

const withRoot = (root: number | undefined): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env[runTmp.RUN_ROOT_ENV];
  if (root !== undefined) {
    env[runTmp.RUN_ROOT_ENV] = String(root);
  }
  return env;
};

const ME = process.pid;
const OTHER_ROOT = 1_999_999;
let counter = 0;
const nameOf = (what: string): string => `creds-itest451-${process.pid}-${what}-${(counter += 1)}.sock`;

test('[OT1] the run root is written into the environment and read back; a different run\'s value is replaced', { skip }, () => {
  const env: Record<string, string | undefined> = { [runTmp.RUN_ROOT_ENV]: '42' };
  assert.equal(runTmp.runRootOf(env), 42);
  assert.equal(runTmp.claimRunRoot(env, 4711), 4711);
  assert.equal(runTmp.runRootOf(env), 4711);
  assert.equal(runTmp.runRootOf({}), undefined, 'with no root nothing is known');
  assert.equal(runTmp.runRootOf({ [runTmp.RUN_ROOT_ENV]: 'x' }), undefined);
});

test('[OT2] a socket held by a process of ANOTHER live run is no new name of this run', { skip }, async () => {
  const marked = nameOf('marked');
  const main = nameOf('main');
  await orphan(path.join(folder, marked), { env: withRoot(OTHER_ROOT) });
  await orphan(path.join(folder, main), { env: withRoot(undefined), main: true });
  assert.ok(runTmp.heldByAnotherRun(path.join(folder, marked), ME), 'its environment names another root');
  assert.ok(runTmp.heldByAnotherRun(path.join(folder, main), ME), 'its parent is another run\'s main process');
  assert.deepEqual(runTmp.newNamesOfThisRun([], [marked, main], { folder, runRoot: ME }), []);
});

test('[OT3] a leak of THIS run stays a new name: a socket held in its tree, a socket nobody holds, a socket held by an orphan with no mark', { skip }, async () => {
  const own = nameOf('own');
  const kept = nameOf('kept');
  const stale = nameOf('stale');
  const bare = nameOf('bare');
  const holder = await ownHolder(path.join(folder, own));
  const ownByEnvironment = await orphan(path.join(folder, kept), { env: withRoot(ME) });
  const dying = await ownHolder(path.join(folder, stale));
  dying.kill('SIGKILL');
  await new Promise((resolve) => dying.once('exit', resolve));
  const unmarked = await orphan(path.join(folder, bare), { env: withRoot(undefined) });
  assert.equal(runTmp.whoseProcess(holder.pid ?? 0, ME), 'own');
  assert.equal(runTmp.whoseProcess(ownByEnvironment, ME), 'own', 'an orphan that carries this run\'s root is still ours');
  assert.equal(runTmp.whoseProcess(unmarked, ME), 'unknown', 'no mark: never another run\'s');
  assert.ok(fs.existsSync(path.join(folder, stale)), 'the killed holder left its file, as sshd leaves a forwarded socket');
  assert.deepEqual(runTmp.newNamesOfThisRun([], [own, kept, stale, bare], { folder, runRoot: ME }), [own, kept, stale, bare]);
});

test('[OT4] with no run root nothing is another run\'s: the guard judges exactly as before', { skip }, async () => {
  const name = nameOf('noroot');
  await orphan(path.join(folder, name), { env: withRoot(OTHER_ROOT) });
  const saved = process.env[runTmp.RUN_ROOT_ENV];
  delete process.env[runTmp.RUN_ROOT_ENV];
  try {
    assert.deepEqual(runTmp.newNamesOfThisRun([], [name], { folder }), [name]);
  } finally {
    if (saved !== undefined) {
      process.env[runTmp.RUN_ROOT_ENV] = saved;
    }
  }
});

/** An owned-form folder and its claim `<folder>.owner`, naming `pid`; answers the name of the folder. */
function claimed(pid: number): string {
  const name = `testsToDelete-${thisOwner().owner}-creds-otmp-c${(counter += 1)}x${process.pid}`;
  fs.mkdirSync(path.join(folder, name));
  fs.writeFileSync(path.join(folder, `${name}.owner`), `${formatOwner({ ...thisOwner(), pid })}\n`);
  return name;
}

test('[OT5] an owned folder and its claim are another run\'s while the claim names a live process that is not this run\'s; this run\'s own and a dead one\'s stay findings', { skip }, async () => {
  const other = await orphan(undefined, { env: withRoot(OTHER_ROOT) });
  const unmarked = await orphan(undefined, { env: withRoot(undefined) });
  const ownOrphan = await orphan(undefined, { env: withRoot(ME) });
  const foreign = [claimed(other), claimed(unmarked)];
  const mine = [claimed(ME), claimed(ownOrphan)];
  const dead = claimed(2_147_000_000);
  const keep = [...mine, dead].flatMap((name) => [name, `${name}.owner`]);
  const names = [...foreign.flatMap((name) => [name, `${name}.owner`]), ...keep];
  assert.deepEqual(runTmp.newNamesOfThisRun([], names, { folder, runRoot: ME }), keep);
});

test('[OT6] a name that was there before the run is never new, and an ordinary file is never another run\'s', { skip }, () => {
  const plain = nameOf('plain');
  fs.writeFileSync(path.join(folder, plain), 'x');
  assert.deepEqual(runTmp.newNamesOfThisRun([plain], [plain], { folder, runRoot: ME }), []);
  assert.deepEqual(runTmp.newNamesOfThisRun([], [plain], { folder, runRoot: ME }), [plain]);
});

// ---- the real guards, over the real shared root ----------------------------------------------------------------------------------------------

const ROOT = linux ? shortSocketRoot() : '';
const PROBE = linux ? (requireScript(path.join(SCRIPTS, 'itestProbeInstall.cjs')) as {
  listingOf(): unknown[];
  tmpNames(): string[];
  nothingWritten(ctx: Ctx, ownedFolder: string, before: unknown[], after: unknown[], tmpBefore: string[], tmpAfter: string[]): void;
}) : undefined;
const OTHERKEY = linux ? (requireScript(path.join(SCRIPTS, 'itestRowOtherKey.cjs')) as {
  standInGuard(ctx: Ctx, label: string, given: unknown, roads: unknown, id: string): void;
}) : undefined;

interface Ctx {
  check(name: string, ok: boolean, detail?: string): void;
  info(text: string): void;
}
/** A `ctx` that records each check's verdict. */
function recorder(): { ctx: Ctx; verdicts: boolean[]; failed: string[] } {
  const verdicts: boolean[] = [];
  const failed: string[] = [];
  const check = (name: string, ok: boolean, detail?: string): void => {
    verdicts.push(ok);
    if (!ok) {
      failed.push(`${name.slice(0, 40)}: ${detail ?? ''}`);
    }
  };
  return { ctx: { check, info: () => undefined }, verdicts, failed };
}

/** Runs the real guard P1.7 and the stand-in guard of the rows around `act`, with this process as the run's root. */
async function guards(act: () => Promise<void>): Promise<{ p17: boolean; standIn: boolean; why: string }> {
  assert.ok(PROBE !== undefined && OTHERKEY !== undefined);
  const saved = process.env[runTmp.RUN_ROOT_ENV];
  process.env[runTmp.RUN_ROOT_ENV] = String(ME);
  try {
    const files = PROBE.listingOf();
    const tmp = PROBE.tmpNames();
    await act();
    const p17 = recorder();
    PROBE.nothingWritten(p17.ctx, path.join(ROOT, 'not-the-folder-of-this-run'), files, PROBE.listingOf(), tmp, PROBE.tmpNames());
    const rows = recorder();
    OTHERKEY.standInGuard(rows.ctx, 'M2', { before: { files, tmp }, stand: { marker: path.join(folder, 'no-marker') } }, { bridges: [] }, 'M2.5');
    return { p17: p17.verdicts.at(-1) === true, standIn: rows.verdicts.at(-1) === true, why: [...p17.failed, ...rows.failed].join(' | ') };
  } finally {
    if (saved === undefined) {
      delete process.env[runTmp.RUN_ROOT_ENV];
    } else {
      process.env[runTmp.RUN_ROOT_ENV] = saved;
    }
  }
}

/** The shared root's own socket of this test: a `creds-<user>-<id>.sock`-shaped name, removed at the end of the test. */
function sharedSocket(what: string): string {
  const full = path.join(ROOT, nameOf(what));
  scope.after(() => fs.rmSync(full, { force: true }));
  return full;
}

test('[OT7] a live socket another run holds in the shared root leaves P1.7 and the stand-in guard (M2.5) green', { skip }, async () => {
  const socket = sharedSocket('foreign');
  const verdict = await guards(async () => {
    await orphan(socket, { env: withRoot(OTHER_ROOT) });
  });
  const { why, ...judged } = verdict;
  assert.deepEqual(judged, { p17: true, standIn: true }, why);
});

test('[OT8] the same socket held by a process of THIS run turns P1.7 and the stand-in guard red: the guards keep their teeth', { skip }, async () => {
  const socket = sharedSocket('leak');
  const verdict = await guards(async () => {
    await ownHolder(socket);
  });
  const { why, ...judged } = verdict;
  assert.deepEqual(judged, { p17: false, standIn: false }, why);
});

test('[OT9] a socket nobody holds in the shared root (a product leak, or a killed run\'s) turns both guards red', { skip }, async () => {
  const socket = sharedSocket('stale');
  const verdict = await guards(async () => {
    const holder = await ownHolder(socket);
    holder.kill('SIGKILL');
    await new Promise((resolve) => holder.once('exit', resolve));
  });
  const { why, ...judged } = verdict;
  assert.deepEqual(judged, { p17: false, standIn: false }, why);
});
