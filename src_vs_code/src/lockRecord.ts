/**
 * The one record that says "the vaults are open" (#464): `1 <stamp mark> <time of last use> <auto-lock minutes>`, in `SecretStorage`, which every
 * VS Code window of this computer shares (measured on 1.151.1: seen everywhere after 0.2 s, profiles included).
 *
 * <p>It names the STAMP it was made under (`lockSignal.ts`). A lock changes the stamp, so a lock voids the record without touching it,
 * and an old copy of the storage put back opens nothing. There is no record of "locked": nothing can arrive late and undo a lock.</p>
 *
 * <p>Pure: no `vscode`, no clock of its own.</p>
 */

/** Everything the shared lock keeps in `SecretStorage` starts with this; the listeners that follow entries skip it. */
export const LOCK_SHARE_PREFIX = 'credSshManager.lockShare.';
export const OPEN_RECORD_KEY = `${LOCK_SHARE_PREFIX}open`;

export function isLockShareKey(key: string | undefined): boolean {
  return key !== undefined && key.startsWith(LOCK_SHARE_PREFIX);
}

export interface OpenRecord {
  /** The mark of the stamp the vaults were opened under: its id and the file's own mark. */
  readonly stamp: string;
  /** When a person last used the vaults in any window, in epoch ms. */
  readonly usedAt: number;
  /** The auto-lock minutes in force at that use, 0 for none: a setting changed while VS Code was closed gives an old record no longer life. */
  readonly minutes: number;
}

const MINUTE = 60_000;
/** The time in the record may be this much behind: a window in use stores it at most once a minute. */
export const RECORD_LAG_MS = MINUTE;
/** A record from further in the future than this is not believed. */
const FUTURE_MS = 2 * MINUTE;

/** The setting as the record keeps it: 0 for "no idle lock", whatever was typed into the settings file. */
function wholeMinutes(minutes: number): number {
  return minutes > 0 ? Math.min(Math.ceil(minutes), 999_999_999) : 0;
}

/** The shorter of two auto-lock times, where 0 is none at all. */
export function stricterMinutes(one: number, other: number): number {
  const [a, b] = [wholeMinutes(one), wholeMinutes(other)];
  return a === 0 || b === 0 ? a + b : Math.min(a, b);
}

export function formatRecord(record: OpenRecord): string {
  return `1 ${record.stamp} ${record.usedAt} ${wholeMinutes(record.minutes)}`;
}

export function parseRecord(text: string | undefined): OpenRecord | undefined {
  const match = /^1 (\S+) (\d{1,15}) (\d{1,9})$/.exec(text ?? '');
  return match === null ? undefined : { stamp: match[1], usedAt: Number(match[2]), minutes: Number(match[3]) };
}

/** Whether a last use is recent enough to keep the vaults open. `idleMinutes` of 0 (or anything that is not a positive number) is "no idle lock". */
export function recentEnough(usedAt: number, nowMs: number, idleMinutes: number): boolean {
  if (usedAt - nowMs > FUTURE_MS) {
    return false;
  }
  return !(idleMinutes > 0) || nowMs - usedAt < idleMinutes * MINUTE + RECORD_LAG_MS;
}
