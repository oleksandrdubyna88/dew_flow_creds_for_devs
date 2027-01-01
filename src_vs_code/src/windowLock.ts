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
 * <p>Two windows that start together after a crash can both decide that the lock left behind is stale. A
 * rename moves whatever stands at the name WHEN it runs, so a window that acted on an old decision could
 * move the claim the other had just made, and both would run (F-M7-7, #505). So a stale lock is broken
 * under a second lock, {@link BREAK_SUFFIX}: one window at a time decides AND renames, and it decides again
 * once it is the only one. The loser takes nothing. What remains:</p>
 * <ul>
 * <li>A window can be broken while it is still working, if it went longer than the TTL without a heartbeat:
 *   a host frozen for fifteen seconds, not a slow operation, since work does not block the beat. Then two
 *   windows run. The older one's `release` is fenced, so it cannot remove the newer one's lock, and a bridge
 *   closes at its next beat (`bridgeSessions.ts`, `onLost`).</li>
 * <li>A window killed inside the few milliseconds of a break leaves the second lock behind. It is cleared by
 *   its age, without a third lock, so the old race is possible again for that one break.</li>
 * </ul>
 *
 * <p>Pure of `vscode`: the filesystem arrives as a port, so the claim, the stale break and the fenced
 * release are unit tests rather than something only two real windows could show.</p>
 */

/** What the lock needs of a filesystem. `mkdir` MUST reject when the directory exists. */
export interface LockFs {
  /** MUST reject with `code: 'EEXIST'` when it exists, and MUST NOT create parents. */
  mkdir(dir: string): Promise<void>;
  /** Atomic within a directory: the destination is replaced, never briefly absent. */
  rename(from: string, to: string): Promise<void>;
  writeFile(file: string, text: string): Promise<void>;
  /** Creates `file`: MUST reject with `code: 'EEXIST'` when it exists, and with `ENOENT` when its folder is gone. */
  writeNew(file: string, text: string): Promise<void>;
  /** `undefined` when the file is not there — a claim between its `mkdir` and its write. */
  readFile(file: string): Promise<string | undefined>;
  /** `undefined` ONLY when the file is not there: MUST reject when it could not be read (a scanner holds it, no right to it). */
  readOrFail(file: string): Promise<string | undefined>;
  remove(dir: string): Promise<void>;
  /** When the directory itself was created; the fallback age when no holder file was written. */
  createdAt(dir: string): Promise<number | undefined>;
  now(): number;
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

/** The folder beside a lock that lets one window at a time break it. */
const BREAK_SUFFIX = '.break';

/** What a holder was given — the fencing id, unique to this ACQUISITION and not to the window. */
export interface Holding {
  readonly id: string;
}

interface Holder {
  readonly id: string;
  readonly at: number;
  /** The holder's process: a Close from another window tells a frozen holder from a dead one by it (`bridgeBoard.ts`). */
  readonly pid?: number;
}

export class WindowLock {
  private readonly holderFile: string;
  private readonly breakDir: string;

  constructor(
    private readonly dir: string,
    private readonly io: LockFs,
    private readonly newId: () => string = () => crypto.randomUUID(),
    /** The process the holder file names; a test gives each of its windows one. */
    private readonly pid: number = process.pid,
  ) {
    this.holderFile = nodePath.join(dir, 'holder.json');
    this.breakDir = dir + BREAK_SUFFIX;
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
    if (claimed !== undefined || !(await this.breakIfStale())) {
      return claimed;
    }
    return this.claim();
  }

  /** Whether the lock still names THIS acquisition: a holder broken after a frozen host learns it here (the Remote Bridge's owner, S2). Rejects when it cannot be read, which says nothing of whose it is (#520). */
  async holds(held: Holding): Promise<boolean> {
    const raw = await this.io.readOrFail(this.holderFile);
    return raw !== undefined && parseHolder(raw)?.id === held.id;
  }

  /** Refresh our timestamp — and only ours. A broken holder must not resurrect its own claim. Whether it was refreshed. */
  async beat(held: Holding): Promise<boolean> {
    const ours = await this.isOurs(held);
    if (ours) {
      await this.write(held.id);
    }
    return ours;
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

  /** The atomic step. Success IS the lock; the holder file is bookkeeping written straight after. */
  private async claim(): Promise<Holding | undefined> {
    // ONLY "it is already there" means another window has it. A missing parent directory, a
    // read-only profile or a permission error are not contention, and treating them as such is an
    // infinite poll behind a notice saying another window is writing — which is the shape a fresh
    // install would have taken, since `globalStorageUri` is created lazily. (Code review, three
    // findings.)
    if (!(await this.made(this.dir))) {
      return undefined;
    }
    return this.signed(this.newId());
  }

  /**
   * The holder file of a fresh claim, as a NEW file. A window that stood still between its `mkdir` and this write for longer than the TTL
   * finds its folder gone, or another window's holder in it: it has no claim, and must not write over the one that stands. A reader that
   * sees the file half-written reads no holder, and falls back to the age of the folder, which is new.
   */
  private async signed(id: string): Promise<Holding | undefined> {
    try {
      await this.io.writeNew(this.holderFile, this.holderText(id));
      return { id };
    } catch (error) {
      if (!lostClaim(error)) {
        throw error;
      }
      return undefined;
    }
  }

  /**
   * True when a lock was there, was too old to count, and has been taken out of the way.
   *
   * <p>Judged twice: once to see whether there is anything to do, and again as the only window that may break it. The second look is the
   * one that counts, because the lock judged first may be broken and claimed by another window since (#505).</p>
   */
  private async breakIfStale(): Promise<boolean> {
    if (!(await this.isStale()) || !(await this.takeBreak())) {
      return false;
    }
    try {
      return (await this.isStale()) && (await this.moveAside(this.dir));
    } finally {
      await this.io.remove(this.breakDir).catch(() => undefined);
    }
  }

  private async isStale(): Promise<boolean> {
    return this.isOld(await this.heldSince());
  }

  private isOld(since: number | undefined): boolean {
    return since !== undefined && this.io.now() - since >= LOCK_TTL_MS;
  }

  /** The right to break this lock, for one window at a time. One left by a window that died inside a break is cleared by its age. */
  private async takeBreak(): Promise<boolean> {
    if (await this.made(this.breakDir)) {
      return true;
    }
    const left = this.isOld(await this.io.createdAt(this.breakDir)) && (await this.moveAside(this.breakDir));
    return left && this.made(this.breakDir);
  }

  /** `mkdir`, with "it is already there" as an answer. ONLY that: any other failure is a filesystem problem, and is thrown. */
  private async made(dir: string): Promise<boolean> {
    try {
      await this.io.mkdir(dir);
      return true;
    } catch (error) {
      if (!taken(error)) {
        throw error;
      }
      return false;
    }
  }

  /** Renamed, then removed: a folder removed in place is gone file by file, and another window could claim the name in the middle. */
  private async moveAside(dir: string): Promise<boolean> {
    const aside = `${dir}.stale-${this.io.now()}-${this.newId()}`;
    try {
      await this.io.rename(dir, aside);
    } catch {
      return false;
    }
    await this.io.remove(aside).catch(() => undefined);
    return true;
  }

  /**
   * When the current holder last said it was alive.
   *
   * <p>The holder file if there is one, and the directory's own creation time if there is not — which
   * is the state a window killed between its `mkdir` and its write leaves behind. Without the
   * fallback that directory would never be stale and the profile would be locked for ever by a claim
   * that never finished.</p>
   */
  private async heldSince(): Promise<number | undefined> {
    const holder = await this.read();
    return holder?.at ?? (await this.io.createdAt(this.dir));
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
  private async write(id: string): Promise<void> {
    const draft = `${this.holderFile}.${id}`;
    await this.io.writeFile(draft, this.holderText(id));
    await this.io.rename(draft, this.holderFile);
  }

  private holderText(id: string): string {
    return JSON.stringify({ id, at: this.io.now(), pid: this.pid } satisfies Holder);
  }

  /** A holder file that is absent, empty or not JSON is no holder — never a throw. */
  private async read(): Promise<Holder | undefined> {
    const raw = await this.io.readFile(this.holderFile);
    return raw === undefined ? undefined : parseHolder(raw);
  }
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

/** The folder of a claim was broken before its holder was written: gone, or another window's by now. */
function lostClaim(error: unknown): boolean {
  return taken(error) || (error as { code?: string } | null)?.code === 'ENOENT';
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
    rename: renameWhenFree,
    writeFile: (file, text) => fsp.writeFile(file, text, 'utf8'),
    writeNew: (file, text) => fsp.writeFile(file, text, { encoding: 'utf8', flag: 'wx' }),
    readFile: (file) => fsp.readFile(file, 'utf8').then((text) => text as string | undefined, () => undefined),
    readOrFail: (file) => fsp.readFile(file, 'utf8').then((text) => text as string | undefined, whenMissing),
    remove: (dir) => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
    createdAt: (dir) => fsp.stat(dir).then((stat) => stat.birthtimeMs || stat.ctimeMs, () => undefined),
    now: () => Date.now(),
  };
}

function whenMissing(error: unknown): undefined {
  if ((error as { code?: string } | null)?.code !== 'ENOENT') {
    throw error;
  }
  return undefined;
}

/** The pauses between the tries of a refused {@link renameWhenFree}: under half a second in all. */
const RENAME_PAUSES_MS = [25, 50, 100, 200] as const;

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * A rename, tried again while Windows refuses it because some program (another window that reads the holder, a virus scanner) has a file
 * of it open: `EPERM`, measured in VS Code's own Node 24. Without it, two windows that look at one stale lock could each stop the other
 * from breaking it, and neither would hold it.
 */
export async function renameWhenFree(from: string, to: string): Promise<void> {
  for (const pause of RENAME_PAUSES_MS) {
    const refused = await fsp.rename(from, to).then(() => undefined, (error: unknown) => error);
    if (refused === undefined) {
      return;
    }
    if (!BUSY.has(String((refused as { code?: unknown }).code))) {
      throw refused;
    }
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  await fsp.rename(from, to);
}
