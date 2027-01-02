import { EntryHeader, EntryKey, Opener, entryKeyByPin, sameHeader } from './entryKey';
import { SECRET_SLOTS, SecretSlot } from './entitySlots';
import { exchangePin, forgetOpener, grantedOpener } from './pinSession';
import { SecretRead, headerOf, lockOf, readSecret, withKeyWraps } from './secretEnvelope';
import type { Revision } from './revisionHistory';
import type { StorageManager } from './storageManager';
import { StoredSecret } from './storedSecret';

/**
 * The one rule about an entry's authenticators (#290): <b>a fingerprint or a key counts only when the entry has a
 * sealed live value and all of them carry exactly the same header.</b> In every other case the entry is a PIN
 * entry, whatever an interrupted run, an older version or a merge left in it — and every value opens with the PIN,
 * because each carries its own PIN wrap.
 *
 * <p>LIVE values only. A kept version may carry the header the entry had before, or the one of the side a sync did
 * not take; it opens with the PIN it was sealed under and says nothing about the entry as it is now.</p>
 *
 * <p>Nothing repairs itself: there is no generation, no reminder and no mark. An authenticator that was removed comes
 * back only with a whole side that wins a sync — somebody edited the entry elsewhere at the same time. Pure of `vscode`.</p>
 */

/** A live slot that holds something: what is stored, and what `readSecret` says it is. */
export interface LiveValue {
  readonly slot: SecretSlot;
  readonly raw: StoredSecret;
  readonly read: SecretRead;
}

/** Every live value of the entry, in the slot table's order — the password last. */
export async function liveValues(storage: StorageManager, accountId: string, entityId: string): Promise<readonly LiveValue[]> {
  const raws = await Promise.all(SECRET_SLOTS.map((slot) => slot.read(storage, accountId, entityId)));
  return SECRET_SLOTS.flatMap((slot, at) => {
    const raw = raws[at];
    return raw === undefined ? [] : [{ slot, raw, read: readSecret(raw) }];
  });
}

/** The whole entry as one command read it: its live values and its kept versions. */
export interface EntryAsRead {
  readonly live: readonly LiveValue[];
  readonly kept: Revision[];
}

export async function entryAsRead(storage: StorageManager, accountId: string, entityId: string): Promise<EntryAsRead> {
  return { live: await liveValues(storage, accountId, entityId), kept: await storage.getHistory(accountId, entityId) };
}

/**
 * The one short step of a command that rewrites a whole entry: the lease is taken once, the entry is read again, and
 * `write` runs only if it is, byte for byte, what the command prepared its values from. The slow part, scrypt, is
 * done before and never under the lease. Answers whether it ran.
 */
export function ifUnchanged(storage: StorageManager, accountId: string, entityId: string, before: EntryAsRead, write: () => Promise<void>): Promise<boolean> {
  return storage.writes.run(async () => {
    const same = asBytes(await entryAsRead(storage, accountId, entityId)) === asBytes(before);
    await (same ? write() : Promise.resolve());
    return same;
  });
}

function asBytes(entry: EntryAsRead): string {
  return JSON.stringify([entry.live.map(({ slot, raw }) => [slot.label, raw]), entry.kept]);
}

/** What the sealed live values say together. `enrolled`: some value still carries an authenticator. */
export type LiveHeader =
  | { readonly kind: 'none' }
  | { readonly kind: 'one'; readonly header: EntryHeader }
  | { readonly kind: 'mixed'; readonly enrolled: boolean };

/** The header of every sealed value, one per value. */
export function headersOf(live: readonly LiveValue[]): readonly EntryHeader[] {
  return live.flatMap(({ read }) => {
    const lock = lockOf(read);
    return lock === undefined ? [] : [headerOf(lock)];
  });
}

export function headerAmong(live: readonly LiveValue[]): LiveHeader {
  const headers = headersOf(live);
  const [first, ...rest] = headers;
  if (first === undefined) {
    return { kind: 'none' };
  }
  return rest.every((header) => sameHeader(header, first))
    ? { kind: 'one', header: first }
    : { kind: 'mixed', enrolled: headers.some((header) => header.keyWraps !== undefined) };
}

/** The entry's count of protection decisions — what a removed authenticator raises. */
export function decisionsOf(storage: StorageManager, accountId: string, entityId: string): number {
  return storage.getNode(accountId, entityId)?.pinEpoch ?? 0;
}

/** Thrown under the lease when what the entry was opened with is no longer how it is protected. Nothing was written. */
export class EntryKeyOvertaken extends Error {
  constructor(name: string) {
    super(
      `The protection of "${name}" was changed — in another window or by a sync — after it was opened here, so this was not done. `
        + 'Do it again from the entry, which will ask for its PIN.',
    );
    this.name = 'EntryKeyOvertaken';
  }
}

/**
 * A sealed value in the form it may be stored in NOW. Runs under the storage's lease, right before the write, for
 * every writer. One sealed under the entry's key goes in only while that key is still the entry's, and takes the
 * authenticators the entry has at this moment, so one that another window added meanwhile is not lost. One sealed under
 * the PIN goes in as it is, unless the entry got an authenticator meanwhile: beside it, a value without one would switch
 * the new authenticator off. Otherwise what this window remembers is dropped and nothing is stored: a window that missed
 * a *Remove* cannot write under the old key.
 */
export async function asLive(storage: StorageManager, accountId: string, entityId: string, by: Opener, sealed: StoredSecret): Promise<StoredSecret> {
  return withLiveHeader(sealed, by, await stillOpenedBy(storage, accountId, entityId, by));
}

/** {@link asLive} for a writer of many values, which asks {@link stillOpenedBy} once in the same lease. */
export function withLiveHeader(sealed: StoredSecret, by: Opener, header: EntryHeader | undefined): StoredSecret {
  // A value that ARRIVED sealed is stored as it came (`sealText`): another key's value takes no authenticators of this one.
  return typeof by === 'object' && isUnder(by, sealed) ? withKeyWraps(sealed, header?.keyWraps) : sealed;
}

function isUnder(key: EntryKey, sealed: StoredSecret): boolean {
  const lock = lockOf(readSecret(sealed));
  return lock !== undefined && key.sealed(lock.wrap); // a lock in the middle of the writing must not cost the rest its authenticators
}

/** The entry's header now, for a value sealed under its key; nothing for one under its PIN. Throws when either is overtaken, and when the key was forgotten. */
export async function stillOpenedBy(storage: StorageManager, accountId: string, entityId: string, by: Opener): Promise<EntryHeader | undefined> {
  const standing = await standingOf(storage, accountId, entityId, by);
  if (standing === undefined) {
    forgetOpener(accountId, entityId, by);
    throw new EntryKeyOvertaken(storage.getNode(accountId, entityId)?.name ?? entityId);
  }
  return standing.header;
}

/** Nothing when the entry is not protected any more in the way `by` opened it. Throws for a key that was forgotten. */
async function standingOf(storage: StorageManager, accountId: string, entityId: string, by: Opener): Promise<{ readonly header?: EntryHeader } | undefined> {
  if (typeof by === 'object') {
    const header = await headerIfCurrent(storage, accountId, entityId, by);
    by.mustBeHeld(); // after the reading, so a lock during it counts
    return header === undefined ? undefined : { header };
  }
  return (await enrolledHeader(storage, accountId, entityId)) === undefined ? {} : undefined;
}

/** The header of an entry that is opened by its key: one for all sealed values, and with an authenticator. */
async function enrolledHeader(storage: StorageManager, accountId: string, entityId: string): Promise<EntryHeader | undefined> {
  const header = oneHeader(headerAmong(await liveValues(storage, accountId, entityId)));
  return header?.keyWraps === undefined ? undefined : header;
}

/** The entry's header while `key` is its key; nothing once it is not. With nothing sealed left, the count of protection decisions has to be the same. */
export async function headerIfCurrent(storage: StorageManager, accountId: string, entityId: string, key: EntryKey): Promise<EntryHeader | undefined> {
  const live = headerAmong(await liveValues(storage, accountId, entityId));
  const header = live.kind === 'none' ? headerWhileEmpty(storage, accountId, entityId, key) : oneHeader(live);
  if (header === undefined || !key.opens(header.wrap)) {
    return undefined;
  }
  key.saw(header); // so that an entry emptied later gets back every authenticator it had, not only those of the opening
  return header;
}

/** Nothing sealed is left to compare with: the key stands while nobody took a decision about the protection since it was opened. */
function headerWhileEmpty(storage: StorageManager, accountId: string, entityId: string, key: EntryKey): EntryHeader | undefined {
  return decisionsOf(storage, accountId, entityId) === key.decisions ? key.header : undefined;
}

/** The header all sealed live values share, or nothing. */
export function oneHeader(live: LiveHeader): EntryHeader | undefined {
  return live.kind === 'one' ? live.header : undefined;
}

/** Before a door: a key that is no longer the entry's is forgotten, so the door asks as for a closed entry. */
export async function dropStaleKey(storage: StorageManager, accountId: string, entityId: string): Promise<void> {
  const opener = grantedOpener(accountId, entityId);
  if (typeof opener === 'object' && (await headerIfCurrent(storage, accountId, entityId, opener)) === undefined) {
    forgetOpener(accountId, entityId, opener);
  }
}

/** What this window opened the entry with, as far as that is still good — for a writer that comes through no door of its own. */
export async function openerNow(storage: StorageManager, accountId: string, entityId: string): Promise<Opener | undefined> {
  await dropStaleKey(storage, accountId, entityId);
  await keepKeyNotPin(storage, accountId, entityId);
  return grantedOpener(accountId, entityId);
}

/**
 * After a door: an entry with an authenticator is remembered by its KEY and not by the PIN that opened it. Any other
 * entry, one with mixed headers too, stays remembered by the PIN, which is what opens all of it.
 */
export async function keepKeyNotPin(storage: StorageManager, accountId: string, entityId: string): Promise<void> {
  const pin = grantedOpener(accountId, entityId);
  if (typeof pin !== 'string') {
    return;
  }
  const decisions = decisionsOf(storage, accountId, entityId); // before the values: an older count can only refuse, never allow
  const header = await enrolledHeader(storage, accountId, entityId);
  if (header !== undefined) {
    await entryKeyByPin(header, accountId, pin).then(
      (key) => exchangePin(accountId, entityId, pin, new EntryKey(key, header, decisions)),
      () => undefined, // not this header's PIN after all: the PIN stays, and the next door settles it
    );
  }
}
