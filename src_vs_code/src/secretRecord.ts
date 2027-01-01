import * as crypto from 'node:crypto';

/**
 * What one window says about a keychain value it has changed, so that another window can tell the value it still reads from the new one
 * (#582): keyed digests, never the value. `vscode`-free.
 */
export interface SecretRecord {
  /** The digest of the value as it is now. "No value" has a digest too. */
  readonly now: string;
  /** The digests of what it replaced, the last one last. A window that reads one of them has not heard yet. */
  readonly replaced: readonly string[];
  /** The number of the window that stored it (`WindowNumbers`). */
  readonly by: number;
}

/** Far more than the values one key can have on their way at once: a window would have to hear nothing for as many changes of one secret. */
const KEPT = 200;

/** Keyed, so a short password cannot be guessed from the file; over the key's name as well, so that equal values of two entries look different. */
export function digestOfSecret(device: Buffer, key: string, value: string | undefined): string {
  return crypto.createHmac('sha256', device).update(JSON.stringify([key, value ?? null])).digest('base64');
}

/** The record of a change to `next`, made by a window that still reads `read`. */
export function recordOf(was: SecretRecord | undefined, read: string, next: string, by: number): SecretRecord {
  const known = was === undefined ? [] : [...was.replaced, was.now];
  const replaced = [...new Set([...known, read])].filter((digest) => digest !== next);
  return { now: next, replaced: replaced.slice(-KEPT), by };
}

/** Whether what a window reads was replaced since. A digest no record names is a value that an older version stored: it is taken. */
export function isReplaced(record: SecretRecord | undefined, read: string): boolean {
  return record?.replaced.includes(read) === true;
}

export function secretRecordIn(value: unknown): SecretRecord | undefined {
  const record = Object(value) as Partial<SecretRecord>;
  return typeof record.now === 'string' && Array.isArray(record.replaced) && Number.isInteger(record.by) ? (value as SecretRecord) : undefined;
}
