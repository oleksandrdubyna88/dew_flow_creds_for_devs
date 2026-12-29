import * as fsp from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as crypto from 'node:crypto';

/**
 * One profile, many windows — a lock built on the one operation that cannot half-happen.
 *
 * <p>VS Code runs an extension host per WINDOW, and every window of a profile shares one
 * `globalState` and one `SecretStorage`. `SerialQueue` serializes this extension's dangerous
 * operations within ONE instance and says so in its own header. Two windows are serialized by
 * nothing, and `crossWindowWrites.test.ts` shows what that costs: an import that SUCCEEDS and is
 * reported as successful, then destroyed by another window's account removal, with no error on
 * either side.</p>
 *
 * <h3>Why a directory and not a key</h3>
 *
 * <p>The first design was a lease record in `globalState` with a write-then-read-back to settle a
 * tie. Its review round returned three Blocking findings from three vendors independently, all the
 * same: `Memento.update` is asynchronous and a foreign write arrives by broadcast with no ordering
 * against a local read, so both windows read empty, both write, and each re-reads its own value. Two
 * enter, and nothing is locked.</p>
 *
 * <p><b>`mkdir` without `recursive` is atomic on every platform this ships to</b> — it creates the
 * directory or it fails because one exists, and there is no read-then-write in between to lose. That
 * is the operation this rests on, named first, per `reliability.md`. The directory lives under the
 * extension's `globalStorageUri`, which every window of the profile already shares — the same sharing
 * that makes the problem exist.</p>
 *
 * <h3>The residual race, stated here rather than in a plan</h3>
 *
 * <p>Breaking a stale lock is a RENAME and then a claim. Two windows can both decide a lock is stale,
 * and a rename moves whatever stands at the name WHEN it runs: if the first breaker has already claimed,
 * the second one's rename moves that live claim (F-M7-7, two windows that start together after a
 * reboot, both restoring one bridge). So the breaker reads what it moved, and when it is not the holder
 * it judged, it puts it back and takes nothing. If a third window claimed the free name meanwhile, the
 * moved holder learns at its next beat that it lost, and a holder that broke in waits that beat before
 * it serves (`Holding.broke`). On Windows a claim is built aside and moved into place whole, so no reader
 * sees a lock without its holder. What remains: a window can be broken while it is still working, if it
 * went longer than the TTL without a heartbeat — a host frozen for fifteen seconds, not a slow
 * operation, since work does not block the beat. Then two windows run until its next beat, when the
 * older one finds the lock is not its own and closes its bridge (`bridgeSessions.ts`, `onLost`); its
 * `release` is fenced so it cannot remove the newer one's lock.</p>
 *
 * <p>Pure of `vscode`: the filesystem arrives as a port, so the claim, the stale break and the fenced
 * release are unit tests rather than something only two real windows could show.</p>
 */

/** What the lock needs of a filesystem. `mkdir` MUST reject when the directory exists. */
export interface LockFs {
  /**
   * Moves the finished claim `staged` (a folder with its holder file) to `dir`, and MUST reject with `code: 'EEXIST'` when `dir`
   * exists, empty or not. Only where the platform's rename of a folder refuses an existing target (Windows, measured in VS Code's own
   * Node 24: `EPERM` for an empty and for a full target, 2026-12-04); absent elsewhere (Linux replaces an EMPTY target), and then a claim
   * is the `mkdir` followed by the holder's write.
   */
  placeDir?(staged: string, dir: string): Promise<void>;
  /** MUST reject with `code: 'EEXIST'` when it exists, and MUST NOT create parents. */
  mkdir(dir: string): Promise<void>;
  /** Atomic within a directory: the destination is replaced, never briefly absent. */
  rename(from: string, to: string): Promise<void>;
  writeFile(file: string, text: string): Promise<void>;
  /** `undefined` when the file is not there — a claim between its `mkdir` and its write. */
  readFile(file: string): Promise<string | undefined>;
  remove(dir: string): Promise<void>;
  /** When the directory itself was created; the fallback age when no holder file was written. */
  createdAt(dir: string): Promise<number | undefined>;
  now(): number;
  /** The names in the folder that holds `dir` (its siblings); an empty list when it is not there. Absent: no break is seen in progress. */
  siblings?(dir: string): Promise<readonly string[]>;
  /** This process, written with each beat, so a window can tell a frozen holder from a dead one (the F-M7-8 follow-up). */
  pid?(): number;
}

/**
 * How long a holder may go without writing a heartbeat before another window may break its lock.
 *
 * <p>A heartbeat rather than a renewed deadline, which is the distinction the review round insisted
 * on: a holder that renews a deadline goes on being a holder while wedged, and a holder that stops
 * writing a timestamp stops being one without having to notice. A killed window and a stuck window
 * look the same from outside, and that is the point.</p>
 */
export const LOCK_TTL_MS = 15_000;

/** How often a holder refreshes its timestamp. Comfortably inside the TTL, and not chatty. */
export const HEARTBEAT_MS = 4_000;

/** The removal of a lock folder: recursive, quiet when it is gone, and retried on the codes Windows answers while a file is busy. */
const REMOVE_RETRIES = { recursive: true, force: true, maxRetries: 5, retryDelay: 50 } as const;

/** What a holder was given — the fencing id, unique to this ACQUISITION and not to the window. */
export interface Holding {
  readonly id: string;
  /**
   * The lock was free only after this window broke a stale one. With three windows, a breaker can move a live claim aside and a third
   * window can claim the free name before the claim is put back; the moved holder learns it at its next beat. So a holder that broke
   * in waits a beat before it serves (`bridgeSessions.ts`, F-M7-7).
   */
  readonly broke?: boolean;
}

/** What a stale break judged: the holder it read, or no holder and the folder's creation time. */
type Judged = { readonly holder: Holder } | { readonly createdAt: number };

interface Holder {
  readonly id: string;
  readonly at: number;
  readonly pid?: number;
}

export class WindowLock {
  private readonly holderFile: string;

  constructor(
    private readonly dir: string,
    private readonly io: LockFs,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {
    this.holderFile = nodePath.join(dir, 'holder.json');
  }

  /**
   * Take the lock, or answer that somebody fresh has it.
   *
   * <p>One retry and no more: the second attempt exists because a stale break makes a `mkdir` that
   * would have failed succeed. A loop here would be a window spinning against a peer that is simply
   * working, which is what `LeasedQueue`'s waiting is for.</p>
   */
  async take(): Promise<Holding | undefined> {
    const claimed = await this.claim();
    if (claimed !== undefined) {
      return this.markedIfBreaking(claimed);
    }
    if (!(await this.breakIfStale())) {
      return undefined;
    }
    const after = await this.claim();
    return after === undefined ? undefined : { ...after, broke: true };
  }

  /**
   * A claim on a free name made while another window's stale break is in progress (its `.stale-` folder younger than the TTL stands
   * beside the name) may have taken the name of a live claim that break moved aside by mistake: three windows at once. It waits a beat
   * like a claim that broke in, so the moved holder learns it lost before this one serves (coai code review, 2026-12-04).
   */
  private async markedIfBreaking(claimed: Holding): Promise<Holding> {
    const names = (await this.io.siblings?.(this.dir)) ?? [];
    const prefix = `${nodePath.basename(this.dir)}.stale-`;
    const now = this.io.now();
    const breaking = names.some((name) => name.startsWith(prefix) && now - Number(name.slice(prefix.length).split('-')[0]) < LOCK_TTL_MS);
    return breaking ? { ...claimed, broke: true } : claimed;
  }

  /** Whether the lock still names THIS acquisition: a holder broken after a frozen host learns it here (the Remote Bridge's owner, S2). */
  holds(held: Holding): Promise<boolean> {
    return this.isOurs(held);
  }

  /** Refresh our timestamp — and only ours. A broken holder must not resurrect its own claim. */
  async beat(held: Holding): Promise<void> {
    if (await this.isOurs(held)) {
      await this.write(held.id);
    }
  }

  /**
   * Give it up, fenced.
   *
   * <p>Only if the holder file still names THIS acquisition. Without that check, a holder that
   * overran its TTL and was broken would delete the lock of the window that replaced it, and two
   * would run — which is the failure the lock exists to prevent, arriving through its exit.</p>
   */
  async release(held: Holding): Promise<void> {
    if (await this.isOurs(held)) {
      await this.io.remove(this.dir);
    }
  }

  /** The atomic step. Success IS the lock: a finished claim moved into place where the platform allows it, else a `mkdir` and a write. */
  private async claim(): Promise<Holding | undefined> {
    return this.io.placeDir === undefined ? this.claimByMkdir() : this.claimByPlace(this.io.placeDir.bind(this.io));
  }

  /**
   * Builds the claim aside, holder file and all, and moves it to the lock's name. No reader ever sees the lock without a holder, so no
   * reader falls back to a creation time, and a claim cannot write its holder into a folder that is not its own.
   */
  private async claimByPlace(placeDir: (staged: string, dir: string) => Promise<void>): Promise<Holding | undefined> {
    const id = this.newId();
    const staged = `${this.dir}.claim-${id}`;
    await this.io.mkdir(staged);
    try {
      await this.writeIn(staged, id);
      await placeDir(staged, this.dir);
    } catch (error) {
      await this.io.remove(staged).catch(() => undefined);
      if (!taken(error)) {
        throw error;
      }
      return undefined;
    }
    return { id };
  }

  private async claimByMkdir(): Promise<Holding | undefined> {
    try {
      await this.io.mkdir(this.dir);
    } catch (error) {
      // ONLY "it is already there" means another window has it. A missing parent directory, a
      // read-only profile or a permission error are not contention, and treating them as such is an
      // infinite poll behind a notice saying another window is writing — which is the shape a fresh
      // install would have taken, since `globalStorageUri` is created lazily. (Code review, three
      // findings.)
      if (!taken(error)) {
        throw error;
      }
      return undefined;
    }
    return this.writeClaim(this.newId());
  }

  /**
   * The holder write after a `mkdir`. A folder moved aside between the two (a stale break by another window) is not ours: the write then
   * fails, or it lands in the folder that stands at the name now and reads back another id. Either way this is no claim.
   */
  private async writeClaim(id: string): Promise<Holding | undefined> {
    const wrote = await this.write(id).then(() => true, (error: unknown) => (gone(error) ? false : Promise.reject(error)));
    return wrote && (await this.isOurs({ id })) ? { id } : undefined;
  }

  /**
   * True when a lock was there, was too old to count, and has been taken out of the way.
   *
   * <p><b>By RENAME, not by remove.</b> Remove-then-mkdir let two windows both decide a lock was
   * stale: the first removed it and a third claimed the free directory, and then the second executed
   * its already-decided remove and deleted that fresh claim — two windows running, which is the
   * failure this class exists to prevent. A rename can only succeed for ONE of them; the losers get
   * an error and never remove anything, and what the winner deletes is the directory it renamed and
   * not whatever now stands in its place. (Code review, Blocking.)</p>
   */
  private async breakIfStale(): Promise<boolean> {
    const judged = await this.judge();
    if (!this.isStale(judged)) {
      return false;
    }
    const aside = `${this.dir}.stale-${this.io.now()}-${this.newId()}`;
    try {
      await this.io.rename(this.dir, aside);
    } catch {
      return false;
    }
    if (!(await this.isJudged(aside, judged))) {
      // The rename moved what stands at the name NOW, and that is not the lock this window judged: another window broke the stale one and
      // claimed in between (F-M7-7, two windows that start together after a reboot). Put its claim back and take nothing. When a third
      // window has claimed the free name meanwhile, the moved holder is lost either way: it learns so at its next beat.
      await this.io.rename(aside, this.dir).catch(() => this.io.remove(aside).catch(() => undefined));
      return false;
    }
    await this.io.remove(aside).catch(() => undefined);
    return true;
  }

  private isStale(judged: Judged | undefined): judged is Judged {
    return judged !== undefined && this.io.now() - ageOf(judged) >= LOCK_TTL_MS;
  }

  /** What the lock at the name is: its holder, or (none written) the folder's creation time; `undefined` when there is no lock. */
  private async judge(): Promise<Judged | undefined> {
    const holder = await this.read();
    if (holder !== undefined) {
      return { holder };
    }
    const createdAt = await this.io.createdAt(this.dir);
    return createdAt === undefined ? undefined : { createdAt };
  }

  /** Whether the folder moved to `aside` is still the lock that was judged stale. */
  private async isJudged(aside: string, judged: Judged): Promise<boolean> {
    const now = await readHolder(this.io, nodePath.join(aside, 'holder.json'));
    if ('holder' in judged) {
      return sameHolder(now, judged.holder);
    }
    return now === undefined && (await this.io.createdAt(aside)) === judged.createdAt;
  }

  private async isOurs(held: Holding): Promise<boolean> {
    return (await this.read())?.id === held.id;
  }

  /**
   * Write the holder file so that no reader can ever see it half-written.
   *
   * <p>A plain write TRUNCATES, and the heartbeat rewrites this file every few seconds. A peer
   * reading in that window saw an empty file, read it as "no holder", fell back to the directory's
   * creation time — which for any operation running longer than the TTL is stale — and broke a lock
   * that was alive and working. Two reviewers found this independently and both were right: it made
   * the heartbeat, the mechanism that protects a long operation, the thing that killed it.</p>
   */
  private write(id: string): Promise<void> {
    return this.writeIn(this.dir, id);
  }

  private async writeIn(dir: string, id: string): Promise<void> {
    const file = nodePath.join(dir, 'holder.json');
    const draft = `${file}.${id}`;
    await this.io.writeFile(draft, JSON.stringify({ id, at: this.io.now(), pid: this.io.pid?.() } satisfies Holder));
    await this.io.rename(draft, file);
  }

  /** A holder file that is absent, empty or not JSON is no holder — never a throw. */
  private read(): Promise<Holder | undefined> {
    return readHolder(this.io, this.holderFile);
  }
}

/**
 * When the judged lock last said it was alive: its holder's beat, or, for a folder with no holder file, its creation time — the state a
 * window killed between its `mkdir` and its write leaves behind. Without the fallback that folder would never be stale. A folder made
 * again with an old name gets a NEW creation time on NTFS (probed 2026-12-04; Windows carries the old time over for files only).
 */
function ageOf(judged: Judged): number {
  return 'holder' in judged ? judged.holder.at : judged.createdAt;
}

function sameHolder(a: Holder | undefined, b: Holder): boolean {
  return a?.id === b.id && a.at === b.at;
}

async function readHolder(io: LockFs, file: string): Promise<Holder | undefined> {
  const raw = await io.readFile(file);
  return raw === undefined ? undefined : parseHolder(raw);
}

function parseHolder(raw: string): Holder | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return isHolder(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** "Already there" and nothing else. Anything else is a real filesystem problem, not a peer. */
function taken(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'EEXIST';
}

/** The folder a write went into is gone: it was moved aside by a stale break. */
function gone(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'ENOENT';
}

function isHolder(value: unknown): value is Holder {
  const record = value as Record<string, unknown> | null;
  return record !== null && typeof record === 'object'
    && typeof record.id === 'string' && typeof record.at === 'number';
}

/**
 * The real filesystem, as the port sees it.
 *
 * <p>`mkdir` deliberately without `recursive`: with it, an existing directory is a SUCCESS and the
 * lock would hand itself to everybody. That one option is the whole primitive.</p>
 */
export function nodeLockFs(): LockFs {
  return {
    // The parent first and RECURSIVELY, because `globalStorageUri` is created lazily and does not
    // exist on a fresh profile — then the lock directory itself, non-recursively, which is the
    // atomic step. With `recursive` on that second call an existing directory would be a SUCCESS and
    // the lock would hand itself to everybody.
    mkdir: async (dir) => {
      await fsp.mkdir(nodePath.dirname(dir), { recursive: true });
      await fsp.mkdir(dir);
    },
    rename: (from, to) => fsp.rename(from, to),
    ...(process.platform === 'win32' ? { placeDir: placeDirOnWindows } : {}),
    siblings: (dir) => fsp.readdir(nodePath.dirname(dir)).catch(() => []),
    writeFile: (file, text) => fsp.writeFile(file, text, 'utf8'),
    readFile: (file) => fsp.readFile(file, 'utf8').then((text) => text as string | undefined, () => undefined),
    // On Windows a folder whose file is still being written or deleted (a heartbeat landing during a release, a scanner) refuses its
    // rmdir with ENOTEMPTY, EBUSY or EPERM; Node retries exactly those (the CI run on `windows-latest`, 2026-12-04).
    remove: (dir) => fsp.rm(dir, REMOVE_RETRIES),
    createdAt: (dir) => fsp.stat(dir).then((stat) => stat.birthtimeMs || stat.ctimeMs, () => undefined),
    now: () => Date.now(),
    pid: () => process.pid,
  };
}

/** The pauses between the tries of a refused {@link placeDirOnWindows}: under two seconds in all. */
const PLACE_PAUSES_MS = [25, 50, 100, 200, 400, 800] as const;

/**
 * Windows: a folder renamed onto an existing folder fails with `EPERM`, empty or not. It fails with the same code when any program (a virus
 * scanner) has a file of the moved folder open, also with no target there (both measured in VS Code's own Node 24). So a refusal is
 * "already there" only when the target is there; else it is tried again, because this lock is also the vault's write lock and a scanner
 * must not fail a person's save. A refusal that outlasts the pauses is a real filesystem problem and is thrown.
 */
async function placeDirOnWindows(staged: string, dir: string): Promise<void> {
  for (const pause of PLACE_PAUSES_MS) {
    const refused = await fsp.rename(staged, dir).then(() => undefined, (error: unknown) => error);
    if (refused === undefined) {
      return;
    }
    await throwUnlessBusy(refused, dir);
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  await fsp.rename(staged, dir);
}

const REFUSED_BY_WINDOWS = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY', 'EEXIST']);

/** `EEXIST` when the target folder stands (contention); the error itself when Windows did not refuse the rename as busy. */
async function throwUnlessBusy(error: unknown, dir: string): Promise<void> {
  if (!REFUSED_BY_WINDOWS.has(String((error as { code?: unknown }).code))) {
    throw error;
  }
  if (await fsp.stat(dir).then(() => true, () => false)) {
    throw Object.assign(new Error(`EEXIST: ${dir}`), { code: 'EEXIST' });
  }
}
