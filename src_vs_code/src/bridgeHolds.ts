import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';

/**
 * The hold of a locked bridge (`todo/PLAN_bridge_m7_findings.md`, H; the parent's §4.7 and the owner's Q9, 2026-11-06).
 *
 * <p>A lock closes a bridge and writes a hold beside the bridges every window shares; no window claims a held bridge until a person has
 * acted IN THAT WINDOW later than the hold (an unlock, a touch of the vault, or Open). A reload or a VS Code restart clears nothing; a
 * reboot clears an `idle` or `person` hold, read on Windows from the kernel's uptime (a *Restart*; a *Shut down* under Fast Startup keeps
 * the count and stays held). A `corporate` hold, the server's word that the account is blocked, is cleared by no local act and by no
 * reboot: only when the account reads active again, or by Close.</p>
 *
 * <p>A clear is a READING, not a removal: each window decides for itself that a hold is older than its own last person's act, and the
 * file stays, so a newer hold written meanwhile by another window is never deleted by a window that read the older one. Only Close and
 * a reboot reading remove a file. The writes are synchronous on purpose: a lock writes its holds BEFORE anything closes, so a crash in
 * the middle leaves a hold and never an unheld bridge.</p>
 *
 * <p>Pure of `vscode`: the files, the clock and the uptime arrive as values, and the rules are unit tests.</p>
 */

export type HoldCause = 'idle' | 'person' | 'corporate';

export interface HoldRecord {
  readonly key: string;
  readonly cause: HoldCause;
  /** For a `corporate` hold: the account the server blocked. */
  readonly accountId?: string;
  /** Wall clock, epoch ms: for the row's words only, never for a decision. */
  readonly lockedAt: number;
  /** `os.uptime()` in seconds when the lock landed: what a person's act and a reboot are compared with. */
  readonly uptimeAtLock: number;
}

/** What the holds need of a filesystem: small files, read and written synchronously. */
export interface HoldFs {
  /** `undefined` when the file is not there; a throw on any other error. */
  readFile(file: string): string | undefined;
  /** Written whole: a draft, then a rename over the name. */
  writeAtomic(file: string, text: string): void;
  /** A file that is not there is no error. */
  remove(file: string): void;
  /**
   * Removes `file` only while it still holds `text`: a newer hold written by another window between the read and the removal stays
   * (coai code review, 2026-12-04). Moved aside, compared, and a newer one put back with a link that never replaces a newest one.
   */
  removeIfUnchanged(file: string, text: string): void;
}

/** What one window knows when it asks whether a key is held. */
export interface HoldReading {
  /** `os.uptime()` now, or `undefined` when it cannot be read (then nothing is cleared). */
  readonly uptimeNow: number | undefined;
  /** Whether a reboot may be read from the uptime here: Windows only (WSL, a container and macOS refuse it, §4.7). */
  readonly rebootReadable: boolean;
  /** The uptime of the last person's act in THIS window, or `undefined` when none since it started. */
  readonly personActUptime: number | undefined;
  /** Whether the account is active (the corporate block lifted); a `corporate` hold is cleared only then. */
  readonly accountActive: (accountId: string) => boolean;
}

/** Whether a key may be claimed, and when not, by which hold. */
export type HoldVerdict = { readonly held: false } | { readonly held: true; readonly cause: HoldCause; readonly lockedAt: number | undefined };

export const HOLDS_DIR = 'bridges/holds';

export class BridgeHolds {
  constructor(
    private readonly dir: string,
    private readonly io: HoldFs,
  ) {}

  /** Writes the hold of `record.key`: a `corporate` hold in its own file, so an `idle` or `person` hold never replaces it. */
  write(record: HoldRecord): void {
    this.io.writeAtomic(this.fileOf(record.key, record.cause === 'corporate'), JSON.stringify(record));
  }

  /** Close: both holds of `key` go with its restore record. */
  remove(key: string): void {
    this.io.remove(this.fileOf(key, false));
    this.io.remove(this.fileOf(key, true));
  }

  /**
   * After this window claimed a bridge whose `idle` or `person` hold its own person's act had cleared: the hold goes, only if it is
   * unchanged, so a reload of this window restores the bridge again (D8) and a newer lock's hold is never deleted.
   */
  clearAfterClaim(key: string, reading: HoldReading): void {
    const file = this.fileOf(key, false);
    const hold = this.read(file);
    if (typeof hold !== 'string' && (actedSince(hold, reading) || actedAfterReset(hold, reading))) {
      this.io.removeIfUnchanged(file, JSON.stringify(hold));
    }
  }

  /**
   * Clause 5 of the claim predicate, read fresh: held, unless every hold standing on `key` is cleared for this window. A reboot reading
   * removes the `idle` or `person` file (every window would read the same); a lifted corporate block removes the corporate one.
   */
  verdict(key: string, reading: HoldReading): HoldVerdict {
    const corporate = this.corporateVerdict(key, reading);
    return corporate.held ? corporate : this.localVerdict(key, reading);
  }

  /** An `idle` or `person` hold: a reboot removes it for everyone; a person's act here clears it for this window only. */
  private localVerdict(key: string, reading: HoldReading): HoldVerdict {
    return this.judge(this.fileOf(key, false), (hold) => (rebooted(hold, reading) ? 'remove' : actedSince(hold, reading) || actedAfterReset(hold, reading) ? 'clear' : 'held'));
  }

  /** A `corporate` hold: removed when the account reads active again, else held whatever this window did. */
  private corporateVerdict(key: string, reading: HoldReading): HoldVerdict {
    return this.judge(this.fileOf(key, true), (hold) => (hold.accountId !== undefined && reading.accountActive(hold.accountId) ? 'remove' : 'held'));
  }

  /** Reads `file` and applies `rule` to a readable hold; no file is free, a broken one is held. */
  private judge(file: string, rule: (hold: HoldRecord) => 'remove' | 'clear' | 'held'): HoldVerdict {
    const hold = this.read(file);
    if (typeof hold === 'string') {
      return hold === 'none' ? { held: false } : heldBy(hold);
    }
    return this.apply(file, hold, rule(hold));
  }

  private apply(file: string, hold: HoldRecord, outcome: 'remove' | 'clear' | 'held'): HoldVerdict {
    if (outcome === 'remove') {
      this.io.removeIfUnchanged(file, JSON.stringify(hold));
    }
    return outcome === 'held' ? heldBy(hold) : { held: false };
  }

  /** A hold file, or `broken` for one that cannot be read or is not a hold (held: it fails toward held). */
  private read(file: string): HoldRecord | 'none' | 'broken' {
    let raw: string | undefined;
    try {
      raw = this.io.readFile(file);
    } catch {
      return 'broken';
    }
    return raw === undefined ? 'none' : parseHold(raw);
  }

  private fileOf(key: string, corporate: boolean): string {
    const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
    return nodePath.join(this.dir, corporate ? `${hash}.corporate.hold` : `${hash}.hold`);
  }
}

/** The kernel's uptime fell below the one at the lock: a boot came between (Windows only; elsewhere never read). */
function rebooted(hold: HoldRecord, reading: HoldReading): boolean {
  return reading.rebootReadable && reading.uptimeNow !== undefined && reading.uptimeNow < hold.uptimeAtLock;
}

/** A person acted in this window later than the lock, in this boot. */
function actedSince(hold: HoldRecord, reading: HoldReading): boolean {
  const act = reading.personActUptime;
  return act !== undefined && reading.uptimeNow !== undefined && act > hold.uptimeAtLock && act <= reading.uptimeNow;
}

/**
 * Where a reboot is not read (WSL's `wsl --shutdown`, a container, macOS), an uptime below the lock's still proves the kernel's count was
 * reset since the lock, so ANY person's act in this window came after the lock and clears the hold here (a reading, never a removal).
 * Without it a hold written late in a long boot would outlive every unlock until the new boot ran as long (coai code review, 2026-12-04).
 */
function actedAfterReset(hold: HoldRecord, reading: HoldReading): boolean {
  const now = reading.uptimeNow;
  return now !== undefined && now < hold.uptimeAtLock && reading.personActUptime !== undefined && reading.personActUptime <= now;
}

function heldBy(hold: HoldRecord | 'broken'): HoldVerdict {
  return hold === 'broken' ? { held: true, cause: 'person', lockedAt: undefined } : { held: true, cause: hold.cause, lockedAt: hold.lockedAt };
}

const CAUSES: readonly HoldCause[] = ['idle', 'person', 'corporate'];

function parseHold(raw: string): HoldRecord | 'broken' {
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    return isHold(value) ? value : 'broken';
  } catch {
    return 'broken';
  }
}

function isHold(value: Record<string, unknown> | null): value is Record<string, unknown> & HoldRecord {
  return typeof value === 'object' && value !== null && hasHoldFields(value);
}

function hasHoldFields(value: Record<string, unknown>): boolean {
  return [typeof value.key === 'string', CAUSES.includes(value.cause as HoldCause), typeof value.lockedAt === 'number', typeof value.uptimeAtLock === 'number'].every(Boolean);
}

/**
 * Which keys a lock holds, by its cause (§4.7): `idle` the bridges this window owns; `person` (*Lock Vaults*, the person's word for the
 * whole machine) every restore record, owned or not; `corporate` every record of the blocked account, and this window's own bridges as an
 * idle lock would (the whole window is locked).
 */
export function keysToHold(cause: HoldCause, owned: readonly string[], records: readonly string[], accountOf: (key: string) => string, accountId?: string): { readonly local: readonly string[]; readonly corporate: readonly string[] } {
  if (cause === 'person') {
    return { local: [...new Set([...owned, ...records])], corporate: [] };
  }
  if (cause === 'corporate') {
    return { local: owned, corporate: records.filter((key) => accountOf(key) === accountId) };
  }
  return { local: owned, corporate: [] };
}

/** The real filesystem, as the holds see it. */
export function nodeHoldFs(): HoldFs {
  const absent = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'ENOENT';
  return {
    readFile: (file) => {
      try {
        return fs.readFileSync(file, 'utf8');
      } catch (error) {
        if (absent(error)) {
          return undefined;
        }
        throw error;
      }
    },
    writeAtomic: (file, text) => {
      fs.mkdirSync(nodePath.dirname(file), { recursive: true });
      const draft = `${file}.${process.pid}.${crypto.randomUUID()}`;
      fs.writeFileSync(draft, text, 'utf8');
      fs.renameSync(draft, file);
    },
    remove: (file) => fs.rmSync(file, { force: true }),
    removeIfUnchanged: (file, text) => removeIfUnchanged(file, text),
  };
}

function removeIfUnchanged(file: string, text: string): void {
  const aside = `${file}.gone-${process.pid}.${crypto.randomUUID()}`;
  try {
    fs.renameSync(file, aside);
  } catch {
    return;
  }
  if (fs.readFileSync(aside, 'utf8') !== text) {
    // A newer hold was moved: put it back with a link, which fails when a newest one stands at the name already (then that one is kept).
    try {
      fs.linkSync(aside, file);
    } catch {
      // EEXIST: a hold newer still stands; nothing to restore.
    }
  }
  fs.rmSync(aside, { force: true });
}
