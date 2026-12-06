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
 * and nothing to trust. <b>The signal is: the bytes read differ from the bytes this window last saw or wrote.</b> No
 * clock is compared, so a clock that jumps can neither make a signal nor hide one.</p>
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
 * narrows that by looking once more as the last thing before what it guards, and a lock published after that last
 * look does not stop what follows it; (2) a process that runs as the person can put
 * the old bytes back; (3) on a network or synced folder a rename may not show to the next read at once.</p>
 *
 * <p>Pure of `vscode`; the file system is a port, so a failure can be planted in a test.</p>
 */

/** What the signal needs of a file system. Both operations are synchronous: the reader asks inside a decision. */
export interface LockSignalFs {
  /**
   * At most `max` bytes of the file. `undefined` ONLY when the file (or its folder) is not there; every other
   * failure is thrown — "cannot read" must never look like "no stamp".
   */
  read(file: string, max: number): string | undefined;
  /** Replace the file as a whole, never leaving it half-written. Throws when it could not; a draft it could not take away again is said by the adapter. */
  replace(file: string, text: string): void;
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

/** What a window that could not read the stamp when it started remembers: nothing it could compare with. */
const UNKNOWN = Symbol('a stamp that was never read');

export class LockSignal {
  /** The stamp this window last saw or wrote; `undefined` when there was none. */
  private seen: string | undefined | typeof UNKNOWN;
  /** Set while the stamp cannot be read, so one episode is said once. */
  private unreadable = false;

  /**
   * Whatever stamp is there when a window starts is SEEN, never a signal: the window has no signing window that a
   * lock made before it started could have ended. A start that cannot read it says nothing (a person with no SSH key
   * in use is told nothing) and remembers that it knows nothing: the first stamp it can read then counts as a lock.
   */
  constructor(
    private readonly files: LockSignalFs,
    private readonly file: string,
    /** Told once per episode in which the stamp cannot be read, with the reason. */
    private readonly onUnreadable: (reason: string) => void = () => undefined,
  ) {
    try {
      this.seen = this.files.read(this.file, STAMP_READ_MAX);
    } catch {
      this.seen = UNKNOWN;
    }
  }

  /**
   * This window's vault locked: write a new stamp. What was written is remembered as seen, so a window never reads
   * its own lock as one made elsewhere. A failure is THROWN and nothing is remembered: the caller says that the other
   * windows could not be told.
   */
  publish(): void {
    const stamp = crypto.randomUUID();
    this.files.replace(this.file, stamp);
    this.seen = stamp;
  }

  /**
   * Was a lock published by another window since this window last looked? One synchronous read. A stamp that was
   * seen and is gone counts as a lock too: this window cannot know that none was made.
   */
  look(): LockLook {
    let found: string | undefined;
    try {
      found = this.files.read(this.file, STAMP_READ_MAX);
    } catch (error) {
      return this.cannotRead(error);
    }
    this.unreadable = false;
    if (found === this.seen) {
      return 'no';
    }
    this.seen = found;
    return 'locked';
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

/**
 * The real file system: a bounded read through one descriptor, and the shared draft-and-rename write. `onDraftLeft` is
 * told when a publish that failed could not take its draft away again — beside the failure itself, which is thrown.
 */
export function nodeLockSignalFs(onDraftLeft: (problem: string) => void): LockSignalFs {
  return {
    read: readBounded,
    replace: (file, text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      replaceFileSync(file, text, onDraftLeft);
    },
  };
}

function readBounded(file: string, max: number): string | undefined {
  let descriptor: number;
  try {
    descriptor = fs.openSync(file, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  try {
    const bytes = Buffer.alloc(max);
    // latin1: one character per byte, so two different files never compare as the same text.
    return bytes.toString('latin1', 0, fs.readSync(descriptor, bytes, 0, max, 0));
  } finally {
    fs.closeSync(descriptor);
  }
}

/**
 * Remove the drafts a killed window left in the stamp's folder — `stamp.<pid>.tmp` older than a minute. Run when a
 * window starts; it never throws, and a folder that is not there has nothing to sweep.
 */
export function sweepDrafts(folder: string, now: number): void {
  try {
    for (const name of fs.readdirSync(folder).filter((entry) => /^stamp\.\d+\.tmp$/.test(entry))) {
      const draft = path.join(folder, name);
      if (now - fs.statSync(draft).mtimeMs > DRAFT_STALE_MS) {
        fs.rmSync(draft, { force: true });
      }
    }
  } catch {
    // no folder yet, or a draft another window removed first: nothing to do, and a start must not fail on it
  }
}

/** The signal of one window over the profile's storage folder, as production builds it: old drafts swept first. */
export function lockSignalIn(
  storageDir: string,
  onUnreadable?: (reason: string) => void,
  onDraftLeft: (problem: string) => void = () => undefined,
): LockSignal {
  const file = lockStampFile(storageDir);
  sweepDrafts(path.dirname(file), Date.now());
  return new LockSignal(nodeLockSignalFs(onDraftLeft), file, onUnreadable);
}
