import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describeError } from './describeError';
import { replaceFileSync } from './replaceFile';

/**
 * One VS Code window tells the others that its vault locked (#270).
 *
 * <p>VS Code runs an extension host per WINDOW, and a lock is an event inside one of them (`VaultKeys.onDidLock`).
 * This is the road by which the other windows of the profile learn of it: ONE file, the STAMP, in the storage folder
 * every window of a profile already shares. It holds one random id and nothing else — no time, no pid, nothing to parse
 * and nothing to trust. <b>The signal is: what is read differs from what this window last saw or wrote</b> — the
 * bytes and the file itself (its inode and change time; on Windows its file id). No clock of this process is compared, so a clock
 * that jumps can neither make a signal nor hide one.</p>
 *
 * <h3>Why a file, and not the keychain or the memento</h3>
 *
 * <p>A reader must be able to ask <i>before it decides</i>, synchronously, and get an answer that is true at that
 * instant. A `SecretStorage` change event and a `globalState` value both arrive by a message with no order against the
 * reader's next decision (`windowLock.ts` records that finding for the memento). A file needs no message: a synchronous
 * read that starts after the writer's `rename` returned sees the new bytes. So the gate itself is the reader, and
 * nothing has to be delivered to a window that is busy, asleep or showing a prompt.</p>
 *
 * <h3>What it rests on, and what is left</h3>
 *
 * <p>The atomic operation is `rename` within one folder: the stamp is replaced, never half-written, so a reader sees
 * the old id or the new one. This is a SIGNAL and not a lock: nothing is acquired, held or released, and no window
 * waits for another. What is left: (1) a read that started before the rename returned sees the old id — the caller
 * narrows that by looking once more as the last thing before what it guards, and a lock published once that last
 * look has BEGUN (it may have opened the old stamp) does not stop what follows it; (2) on a network or synced folder a
 * rename may not show to the next read at once, and no timer of a reader bounds how late — every read is of the same
 * late folder; (3) a process that runs as the person — below.</p>
 *
 * <h3>A process that runs as the person (the security review, 2026-12-06)</h3>
 *
 * <p>It can write this folder, so it can try to hide a lock. What is closed: putting the old BYTES back is still a
 * change on POSIX (another inode, or another change time); taking the stamp away is a lock, and from then on "no
 * stamp" is never read as "no lock" by a window that once saw one; a link or a FIFO in the stamp's place is not
 * followed and cannot block (`unreadable`, which keeps no window). What stays open, and is accepted: on Windows
 * old bytes written into the SAME file are not a change; a window that never knew of a stamp cannot tell "none yet" from "one was made, and such a
 * process deleted it and what a removal leaves" (the publish's OWN removal it can tell: `goneStampFile`); the
 * folder above the stamp can be replaced; and such a process can reach the agent's socket and the person's files by
 * other roads anyway. The bounds that need no signal stay — a window's own end, this window's own lock and auto-lock.</p>
 *
 * <p>Pure of `vscode`; the file system is a port, so a failure can be planted in a test.</p>
 */

/** What the signal needs of a file system. Every operation is synchronous: the reader asks inside a decision. */
export interface LockSignalFs {
  /**
   * The stamp's MARK: at most `max` bytes of the file and whatever else tells this file from another with the same
   * bytes. `undefined` ONLY when the file (or its folder) is not there; every other failure is thrown — "cannot read"
   * must never look like "no stamp".
   */
  read(file: string, max: number): string | undefined;
  /** Replace the file as a whole, never leaving it half-written. Throws when it could not; a draft it could not take away again is said by the adapter. */
  replace(file: string, text: string): void;
  /** Write over the stamp that is there, in place: not atomic, and any reader sees a change. Throws when there is none. */
  overwrite(file: string, text: string): void;
  /**
   * Take the stamp away and leave it at `gone`, in place of whatever was there: a window that never read the stamp
   * reads there that one was made. Throws when it could not — also when there was none: that changes nothing a reader
   * could see.
   */
  remove(file: string, gone: string): void;
}

/**
 * What a look found. `locked`: another window published a lock since this window last looked. `unreadable`: the
 * stamp could not be read, so nothing is known — not "no".
 */
export type LockLook = 'no' | 'locked' | 'unreadable';

/** A stamp is 36 bytes; a look never reads more than this, whatever is in the file. */
export const STAMP_READ_MAX = 128;

/** A draft older than this was left by a window that was killed between its write and its rename. */
const DRAFT_STALE_MS = 60_000;

/** The folder of the stamp, under the storage folder every window of the profile shares. */
const SIGNAL_DIR = 'lock-signal';

/** The stamp's path for a storage folder. */
export function lockStampFile(storageDir: string): string {
  return path.join(storageDir, SIGNAL_DIR, 'stamp');
}

/**
 * Where the last step of a publish leaves the stamp it took away. Beside the stamp, so the move is one `rename`; not a
 * draft's name, so `sweepDrafts` leaves it.
 */
export function goneStampFile(stampFile: string): string {
  return `${stampFile}.gone`;
}

/** What a window that could not read the stamp when it started remembers: nothing it could compare with. */
const UNKNOWN = Symbol('a stamp that was never read');

type Seen = string | undefined | typeof UNKNOWN;

/** The reason a window gives while a stamp it once saw stays gone — with the way out, since nothing but a lock writes one. */
export const STAMP_REMOVED = 'the lock stamp was removed; locking the vault in any VS Code window writes it again';

/**
 * The ways a lock is told, tried in this order until one works (the security review: a publish that fails must not
 * leave the others signing when ANY change of the stamp would have told them). A new stamp by draft and rename; the
 * same once more; then the stamp written over in place; then the stamp taken away, by a `rename` to `goneStampFile` —
 * a reader that knew of one reads its absence as a lock, and a reader that never did reads what was left of it.
 */
const PUBLISH_STEPS: ReadonlyArray<{ name: string; run(files: LockSignalFs, file: string, stamp: string): void }> = [
  { name: 'a new stamp', run: (files, file, stamp) => files.replace(file, stamp) },
  { name: 'a new stamp, tried again', run: (files, file, stamp) => files.replace(file, stamp) },
  { name: 'writing over the stamp in place', run: (files, file, stamp) => files.overwrite(file, stamp) },
  { name: 'removing the stamp', run: (files, file) => files.remove(file, goneStampFile(file)) },
];

export class LockSignal {
  /** The stamp this window last saw or wrote; `undefined` when there was none. */
  private seen: Seen;
  /**
   * This window knows that a stamp was made: it read one, or it read what a removal left of one (`goneStampFile`).
   * From then on "no stamp" is never "no lock".
   */
  private had: boolean;
  /** Set while the stamp cannot be read, so one episode is said once. */
  private unreadable = false;

  /**
   * Whatever stamp is there when a window starts is SEEN, never a signal: the window has no signing window that a
   * lock made before it started could have ended. A start that cannot read it says nothing (a person with no SSH key
   * in use is told nothing) and remembers that it knows nothing: the first stamp it can read then counts as a lock.
   * A window that starts where a stamp was taken away knows that one was made, as if it had read it.
   */
  constructor(
    private readonly files: LockSignalFs,
    private readonly file: string,
    /** Told once per episode in which the stamp cannot be read, with the reason. */
    private readonly onUnreadable: (reason: string) => void = () => undefined,
    /** Told what the person need not act on but the log must hold: a lock that was told by a later step, and why. */
    private readonly note: (line: string) => void = () => undefined,
  ) {
    this.seen = this.readNow(this.file);
    this.had = [this.seen, this.readNow(goneStampFile(this.file))].some((mark) => typeof mark === 'string');
  }

  /**
   * This window's vault locked: change the stamp, by the first of `PUBLISH_STEPS` that works. What is there afterwards
   * is read back and remembered as seen, so a window never reads its own lock as one made elsewhere (a lock another
   * window made in that instant is remembered with it: this window has just ended its own windows). When EVERY step
   * fails the failure is THROWN with every reason and nothing is remembered: the caller says that the other windows
   * could not be told.
   */
  publish(): void {
    const stamp = crypto.randomUUID();
    const failed: string[] = [];
    const how = PUBLISH_STEPS.find((step) => this.tried(step, stamp, failed));
    if (how === undefined) {
      throw new Error(failed.join('; '));
    }
    this.seen = this.readNow(this.file);
    this.had = true;
    if (failed.length > 0) {
      this.note(`the lock was told to the other VS Code windows by ${how.name}, after: ${failed.join('; ')}`);
    }
  }

  private tried(step: (typeof PUBLISH_STEPS)[number], stamp: string, failed: string[]): boolean {
    try {
      step.run(this.files, this.file, stamp);
      return true;
    } catch (error) {
      failed.push(`${step.name}: ${describeError(error)}`);
      return false;
    }
  }

  private readNow(file: string): Seen {
    try {
      return this.files.read(file, STAMP_READ_MAX);
    } catch {
      return UNKNOWN;
    }
  }

  /**
   * Was a lock published by another window since this window last looked? One synchronous read; a second, of what a
   * removal leaves, only where there is no stamp and this window never knew of one. A stamp that was seen and is gone
   * counts as a lock too: this window cannot know that none was made.
   */
  look(): LockLook {
    try {
      const found = this.files.read(this.file, STAMP_READ_MAX);
      return found === undefined ? this.noStamp() : this.compared(found);
    } catch (error) {
      return this.cannotRead(error);
    }
  }

  /**
   * No stamp. A window that knows one was made: `gone`. A window that never knew of one asks whether one was made
   * AND taken away since it started — a first lock, then a lock that could only remove the stamp, both before this
   * window looked (CodeRabbit on #453). The removal leaves the stamp at `goneStampFile`, and finding it there is that
   * lock; from then on this window knows too. A read of it that fails is thrown to `look`: unreadable, never "no".
   */
  private noStamp(): LockLook {
    if (this.had) {
      return this.gone();
    }
    if (this.files.read(goneStampFile(this.file), STAMP_READ_MAX) === undefined) {
      return this.compared(undefined);
    }
    this.seen = undefined;
    this.had = true;
    this.unreadable = false;
    return 'locked';
  }

  /** What was read against what was seen: the same is no lock, anything else is one — and is seen from now on. */
  private compared(found: string | undefined): LockLook {
    this.unreadable = false;
    if (found === this.seen) {
      return 'no';
    }
    this.seen = found;
    this.had = found !== undefined; // a window that could not read at its start and now finds nothing has still seen no stamp
    return 'locked';
  }

  /**
   * No stamp, in a window that once saw one. The look that finds it gone is a lock. Every look after that, while it
   * stays gone, is `unreadable` — said once — and never "no": a lock made meanwhile and taken away again would leave
   * exactly this nothing behind. A stamp written again ends it, as a lock; the next lock in any window writes one.
   */
  private gone(): LockLook {
    if (this.seen !== undefined) {
      this.seen = undefined;
      return 'locked';
    }
    return this.cannotRead(new Error(STAMP_REMOVED));
  }

  /** What was seen before is KEPT: a stamp that reads the same after the episode is no new signal. */
  private cannotRead(error: unknown): LockLook {
    if (!this.unreadable) {
      this.unreadable = true;
      this.onUnreadable(describeError(error));
    }
    return 'unreadable';
  }
}

/** Never through a link, and never waiting for the other end of a FIFO. Neither flag exists on Windows. */
const CAREFUL = (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

/**
 * The real file system: a bounded read through one descriptor, the shared draft-and-rename write, the write in place
 * and the removal. `note` is told when a publish that failed could not take its draft away again — beside the failure
 * itself, which is thrown.
 */
export function nodeLockSignalFs(note: (line: string) => void): LockSignalFs {
  return {
    read: readMark,
    replace: (file, text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      replaceFileSync(file, text, note);
    },
    overwrite: overwriteInPlace,
    remove: (file, gone) => fs.renameSync(file, gone),
  };
}

function readMark(file: string, max: number): string | undefined {
  let descriptor: number;
  try {
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | CAREFUL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  try {
    return markOf(descriptor, max);
  } finally {
    fs.closeSync(descriptor);
  }
}

/**
 * The bytes — and on POSIX the inode and the change time before them, so the same bytes in another file, or put back
 * into this one, are not the same mark. On Windows the file id and the bytes: a replaced file and a copy put back have another id there
 * (measured on NTFS, 2026-12-30), and the change time is left out because a backup program moves it.
 */
function markOf(descriptor: number, max: number): string {
  const stat = regularFile(descriptor);
  const bytes = Buffer.alloc(max);
  // latin1: one character per byte, so two different files never compare as the same text.
  const text = bytes.toString('latin1', 0, fs.readSync(descriptor, bytes, 0, max, 0));
  return process.platform === 'win32' ? `${stat.ino}:${text}` : `${stat.ino}:${stat.ctimeNs}:${text}`;
}

/** A stamp is a regular file. Anything else in its place — a FIFO, a device, a folder — is refused, which reads as `unreadable`. */
function regularFile(descriptor: number): fs.BigIntStats {
  const stat = fs.fstatSync(descriptor, { bigint: true });
  if (!stat.isFile()) {
    throw new Error('the lock stamp is not a regular file');
  }
  return stat;
}

function overwriteInPlace(file: string, text: string): void {
  const descriptor = fs.openSync(file, fs.constants.O_WRONLY | CAREFUL);
  try {
    regularFile(descriptor);
    fs.writeSync(descriptor, text, 0, 'latin1');
    fs.ftruncateSync(descriptor, Buffer.byteLength(text, 'latin1'));
  } finally {
    fs.closeSync(descriptor);
  }
}

/**
 * Remove the drafts a killed window left in the stamp's folder — `stamp.<pid>.<random>.tmp` older than a minute. Run
 * when a window starts; it never throws, and a folder that is not there has nothing to sweep.
 */
export function sweepDrafts(folder: string, now: number): void {
  try {
    for (const name of fs.readdirSync(folder).filter((entry) => /^stamp\.\d+\.[0-9a-f]+\.tmp$/.test(entry))) {
      const draft = path.join(folder, name);
      if (now - fs.statSync(draft).mtimeMs > DRAFT_STALE_MS) {
        fs.rmSync(draft, { force: true });
      }
    }
  } catch {
    // no folder yet, or a draft another window removed first: nothing to do, and a start must not fail on it
  }
}

/**
 * The signal of one window over the profile's storage folder, as production builds it: old drafts swept first.
 * `note` gets the lines for the log only: a draft that could not be removed, a lock told by a later step.
 */
export function lockSignalIn(storageDir: string, onUnreadable?: (reason: string) => void, note: (line: string) => void = () => undefined): LockSignal {
  const file = lockStampFile(storageDir);
  sweepDrafts(path.dirname(file), Date.now());
  return new LockSignal(nodeLockSignalFs(note), file, onUnreadable, note);
}

/**
 * The stamp as the shared lock of the vaults needs it (#464, `sharedLock.ts`): its mark now, and a way to change it. Unlike
 * {@link LockSignal.look} it remembers nothing, so any number of readers can ask.
 */
export function lockStampIn(storageDir: string, note: (line: string) => void = () => undefined): { read(): string | undefined; publish(): void } {
  const files = nodeLockSignalFs(note);
  const file = lockStampFile(storageDir);
  const signal = new LockSignal(files, file, undefined, note);
  return { read: () => files.read(file, STAMP_READ_MAX), publish: () => signal.publish() };
}
