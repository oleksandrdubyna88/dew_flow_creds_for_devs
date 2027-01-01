import * as crypto from 'node:crypto';

/**
 * What one window says about a keychain value it has changed, so that another window can tell the value it still reads from the new one
 * (#582): keyed digests, never the value. `vscode`-free.
 */
export interface SecretRecord {
  /** The digest of the value as it is now. "No value" has a digest too. */
  readonly now: string;
  /** The digests of all it replaced while the record is there. A window that reads one of them has not heard yet. */
  readonly replaced: readonly string[];
  /** The number of the window that stored it (`WindowNumbers`). */
  readonly by: number;
  /** When: a record goes once every open window has heard of all changes up to then. */
  readonly at: number;
}

/** The file of one entry: a record for each of its values that was changed a moment ago, by its key. */
export type SecretRecords = Readonly<Record<string, SecretRecord>>;

/** All values of one entry share a file. A keychain key is the account and the entry, and a suffix after `:` (`secretKeys.ts`). */
export const fileOfSecret = (key: string): string => key.split(':', 1)[0];

/** Keyed, so a short password cannot be guessed from the file; over the key's name as well, so that equal values of two entries look different. */
export function digestOfSecret(device: Buffer, key: string, value: string | undefined): string {
  return crypto.createHmac('sha256', device).update(JSON.stringify([key, value ?? null])).digest('base64');
}

/** The record of a change to `next`, made by a window that still reads `read`. */
export function recordOf(was: SecretRecord | undefined, read: string, next: string, by: number, at: number): SecretRecord {
  const known = was === undefined ? [] : [...was.replaced, was.now];
  const replaced = [...new Set([...known, read])].filter((digest) => digest !== next);
  return { now: next, replaced, by, at };
}

/** Whether what a window reads was replaced since. A digest no record names is a value that an older version stored: it is taken. */
export function isReplaced(record: SecretRecord | undefined, read: string): boolean {
  return record?.replaced.includes(read) === true;
}

/** `read` is the value after all: its writer was gone before it stored another one. Who still reads an older one has not heard yet. */
export function settledOn(record: SecretRecord, read: string, by: number, at: number): SecretRecord {
  return { now: read, replaced: record.replaced.filter((digest) => digest !== read), by, at };
}

export const isSameRecord = (one: SecretRecord, other: SecretRecord | undefined): boolean => one.now === other?.now && one.by === other.by && one.at === other.at;

export function secretRecordsIn(value: unknown): SecretRecords {
  return Object.fromEntries(Object.entries(Object(value) as object).filter(([, record]) => isRecord(record)));
}

function isRecord(value: unknown): value is SecretRecord {
  const record = Object(value) as Partial<SecretRecord>;
  return typeof record.now === 'string' && Array.isArray(record.replaced) && Number.isInteger(record.by) && typeof record.at === 'number';
}
