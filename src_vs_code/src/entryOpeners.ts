import { Authenticator, EntryHeader, EntryKey, authenticatorsOf, entryKeyByPin, newEntryKey, openEntryKeyWrap, withAuthenticator, wrapEntryKey } from './entryKey';
import { EntryAsRead, LiveValue, decisionsOf, entryAsRead, headerAmong, headersOf, ifUnchanged, liveValues, oneHeader } from './entryHeader';
import type { SecretSlot } from './entitySlots';
import type { KeyWrap } from './keyWrap';
import { attemptUnlock, cooldownMs, coolingReason, retryGranted } from './pinAttempts';
import { WRONG_PIN, interruptedReason } from './pinGate';
import { forgetPin, pinEpoch } from './pinSession';
import { SecretRead, lockWithEntryKey, withKeyWraps } from './secretEnvelope';
import type { StorageManager } from './storageManager';
import { StoredSecret, stored } from './storedSecret';
import { protectionDecision } from './syncPinRule';

/**
 * Adding an authenticator to a PIN-protected entry, and taking all of them away (#290).
 *
 * <p>Both ask for the PIN, typed for this very command ({@link checkTypedPin}); an entry that is open already is not
 * enough. Both prepare everything in memory — every live value opened with the PIN, the new header made and read back,
 * the values sealed — and then write under the cross-window lease ONCE, and only if the entry is still what was read
 * (`entryHeader.ifUnchanged`). So no other window lands in the middle. A crash can: then each slot holds its old
 * string or its new one, each opens with the PIN, the headers differ, and the entry is a PIN entry until the command
 * is run again.</p>
 *
 * <p>Pure of `vscode`; the ceremony and the words around it are the caller's.</p>
 */

/** The entry a command works on, as the person knows it. */
export interface EntryAt {
  readonly accountId: string;
  readonly entityId: string;
  readonly entryName: string;
}

/** Said with the PIN box when some value still carries an authenticator and not all values carry the same. */
export const PART_WITHOUT = 'Part of this entry was saved without the fingerprint. Enter the PIN, then add or remove the fingerprint again.';

/** What may open the entry beside its PIN. `why` is said only when a person would otherwise wonder where the fingerprint went. */
export type Offer =
  | { readonly kind: 'authenticators'; readonly authenticators: readonly KeyWrap[] }
  | { readonly kind: 'pin'; readonly why?: string };

export async function offered(storage: StorageManager, accountId: string, entityId: string): Promise<Offer> {
  const live = headerAmong(await liveValues(storage, accountId, entityId));
  if (live.kind === 'mixed' && live.enrolled) {
    return { kind: 'pin', why: PART_WITHOUT };
  }
  const authenticators = authenticatorsOf(oneHeader(live));
  return authenticators.length > 0 ? { kind: 'authenticators', authenticators } : { kind: 'pin' };
}

/** The entry's key out of what an authenticator released, for the door (`PinGate.choose`) — nothing when it is not the entry's any more. */
export async function releasedKey(storage: StorageManager, accountId: string, entityId: string, credentialId: string, prfSecret: Buffer): Promise<EntryKey | undefined> {
  const decisions = decisionsOf(storage, accountId, entityId); // before the values: an older count can only refuse, never allow
  const header = oneHeader(headerAmong(await liveValues(storage, accountId, entityId)));
  const item = authenticatorsOf(header).find((one) => one.id === credentialId);
  const key = item === undefined ? undefined : openEntryKeyWrap(item, accountId, prfSecret);
  return header === undefined || key === undefined ? undefined : new EntryKey(key, header, decisions);
}

/**
 * A PIN the person typed for this command, which opened every sealed value of the entry. Only {@link checkTypedPin}
 * makes one, so a remembered PIN or a released key can never stand in for it. It lives as long as the command.
 */
export class TypedPin {
  private readonly checked = true;

  /** Not for callers: `checkTypedPin` is the only maker. */
  constructor(
    readonly at: EntryAt,
    readonly pin: string,
    /** The session's lock count when it was typed: a lock or a sign-out during the ceremony ends the command (#446). */
    readonly since: number,
  ) {}

  /** Whether nothing locked or signed out since. */
  stands(): boolean {
    return this.checked && pinEpoch() === this.since;
  }
}

/** Why nothing was done. Every kind has the sentence to say. */
export interface Refused {
  readonly kind: 'wrong' | 'cooling' | 'refused' | 'interrupted';
  readonly reason: string;
}

/** The typed PIN, tried as the guess it is (`since`: `pinEpoch()` from before its box) — and on every sealed value: an entry under two PINs, or with a damaged value, is refused by name. */
export async function checkTypedPin(storage: StorageManager, at: EntryAt, pin: string, since: number): Promise<{ readonly kind: 'checked'; readonly typed: TypedPin } | Refused> {
  const live = await liveValues(storage, at.accountId, at.entityId);
  const opened = (await refusedAtOnce(live, at, pin)) ?? (await openedAll(live, at, pin));
  return 'kind' in opened ? opened : { kind: 'checked', typed: new TypedPin(at, pin, since) };
}

/** Before the PIN is tried on every value: the wait, an entry it cannot work on, and the guess itself. */
async function refusedAtOnce(live: readonly LiveValue[], at: EntryAt, pin: string): Promise<Refused | undefined> {
  return coolingNow(at) ?? unfitFor(live, at.entryName) ?? guessedWrong(live, at, pin);
}

/** While the entry waits after wrong PINs, nothing is tried. */
function coolingNow(at: EntryAt): Refused | undefined {
  const cooling = cooldownMs(at.accountId, at.entityId, Date.now());
  return cooling > 0 ? { kind: 'cooling', reason: coolingReason(cooling, at.entryName) } : undefined;
}

/** A damaged value cannot be sealed anew, and an entry with nothing sealed has nothing an authenticator could open. */
function unfitFor(live: readonly LiveValue[], name: string): Refused | undefined {
  const damaged = live.filter(({ read }) => read.kind === 'corrupt').map(({ slot }) => slot.label);
  if (damaged.length > 0) {
    return { kind: 'refused', reason: `"${name}" holds a damaged protected value (${damaged.join(', ')}). Nothing has been changed.` };
  }
  return live.some(({ read }) => read.kind === 'locked') ? undefined : { kind: 'refused', reason: `"${name}" holds no value under a PIN yet. Nothing has been changed.` };
}

/** The first sealed value is what the guess is counted on; the rest are no guesses any more (`pinAttempts`). */
async function guessedWrong(live: readonly LiveValue[], at: EntryAt, pin: string): Promise<Refused | undefined> {
  const [first] = live.flatMap(({ read }) => (read.kind === 'locked' ? [read.envelope] : []));
  const value = await attemptUnlock(first, at.accountId, at.entityId, pin);
  return value === undefined ? { kind: 'wrong', reason: WRONG_PIN } : undefined;
}

/** One live value as text, with the mark it must keep. */
interface Opened extends LiveValue {
  readonly value: string;
  readonly woven: boolean;
}

async function openedAll(live: readonly LiveValue[], at: EntryAt, pin: string): Promise<readonly Opened[] | Refused> {
  const opened = await Promise.all(live.map((one) => openedOne(one, at, pin)));
  const closed = live.filter((_one, i) => opened[i] === undefined).map(({ slot }) => slot.label);
  return closed.length === 0
    ? opened.flatMap((one) => (one === undefined ? [] : [one]))
    : { kind: 'refused', reason: `This PIN does not open every value of "${at.entryName}": ${closed.join(', ')} went under another PIN. Nothing has been changed.` };
}

async function openedOne(one: LiveValue, at: EntryAt, pin: string): Promise<Opened | undefined> {
  const value = await textOf(one.read, at, pin);
  return value === undefined ? undefined : { ...one, value, woven: 'woven' in one.read && one.read.woven };
}

/** A value in the clear as it is, a sealed one with the PIN; nothing for one that does not open. */
async function textOf(read: SecretRead, at: EntryAt, pin: string): Promise<string | undefined> {
  if (read.kind === 'value') {
    return read.value;
  }
  return read.kind === 'locked' ? retryGranted(read.envelope, at.accountId, at.entityId, pin) : undefined;
}

/** Done; `dropped` names the authenticators the entry had and has no longer, for the person to add again. */
export type HeaderChange = { readonly kind: 'done'; readonly dropped: readonly string[] } | Refused;

/** The new stored values, in slot order, and what they leave out. */
interface Prepared {
  readonly values: readonly (readonly [SecretSlot, StoredSecret])[];
  readonly dropped: readonly string[];
}

/** An authenticator and the secret it released for this account. The secret is the caller's to zero. */
export interface Released extends Authenticator {
  readonly prfSecret: Buffer;
}

/**
 * Add one authenticator. An entry whose values all carry one header with authenticators keeps its key and gets one
 * more; the same credential replaces its own item. Any other entry gets a NEW key: a key found in only a part of the
 * entry could be the one of an authenticator that was removed.
 */
export function addAuthenticator(storage: StorageManager, typed: TypedPin, released: Released, now: number = Date.now()): Promise<HeaderChange> {
  return changed(storage, typed, (opened) => withOneMore(opened, typed, released, now), async (values) => {
    await storeEach(storage, typed.at, values); // the password last, as the slot table orders them
    await storage.updateNodeFields(typed.at.accountId, typed.at.entityId, {}); // stamped as changed, so it syncs; no decision about the PIN
  });
}

/**
 * Take every authenticator away: a NEW key under the PIN alone. The password goes first, so a crash leaves the least
 * important value behind; the kept versions lose what an older version may have left in them; and it counts as a
 * decision about the entry's protection. Another authenticator cannot be put under the new key without its own touch.
 */
export async function removeAuthenticators(storage: StorageManager, typed: TypedPin, now: number = Date.now()): Promise<HeaderChange> {
  const { accountId, entityId } = typed.at;
  const outcome = await changed(storage, typed, (opened) => underNewKey(opened, typed, undefined, now), async (values) => {
    await storeEach(storage, typed.at, [...values].reverse());
    await storage.replaceHistory(accountId, entityId, (kept) => kept);
    await storage.updateNodeFields(accountId, entityId, protectionDecision(true));
  });
  if (outcome.kind === 'done') {
    forgetPin(accountId, entityId); // the key this window may hold opens nothing any more
  }
  return outcome;
}

/** How often a command starts again because the entry changed under it. Each time takes another window's write to happen. */
const TURNS = 5;

/** Prepared in memory, then written in one short step — or prepared again when the entry changed meanwhile. */
async function changed(
  storage: StorageManager,
  typed: TypedPin,
  prepare: (opened: readonly Opened[]) => Promise<Prepared>,
  write: (values: Prepared['values']) => Promise<void>,
): Promise<HeaderChange> {
  for (let turn = 0; turn < TURNS; turn += 1) {
    const before = await entryAsRead(storage, typed.at.accountId, typed.at.entityId);
    const opened = await fitAndOpened(before, typed);
    if ('kind' in opened) {
      return opened;
    }
    const outcome = await writtenOnce(storage, typed, before, await prepare(opened), write);
    if (outcome !== undefined) {
      return outcome;
    }
  }
  return { kind: 'refused', reason: `"${typed.at.entryName}" is being changed in another window. Nothing has been changed here — try again.` };
}

async function fitAndOpened(before: EntryAsRead, typed: TypedPin): Promise<readonly Opened[] | Refused> {
  return unfitFor(before.live, typed.at.entryName) ?? (await openedAll(before.live, typed.at, typed.pin));
}

/** Nothing when the entry is no longer what was read; `interrupted` when a lock or a sign-out came first. */
async function writtenOnce(storage: StorageManager, typed: TypedPin, before: EntryAsRead, made: Prepared, write: (values: Prepared['values']) => Promise<void>): Promise<HeaderChange | undefined> {
  let stopped = false;
  const wrote = await ifUnchanged(storage, typed.at.accountId, typed.at.entityId, before, async () => {
    stopped = !typed.stands();
    await (stopped ? Promise.resolve() : write(made.values));
  });
  if (!wrote) {
    return undefined;
  }
  return stopped ? { kind: 'interrupted', reason: interruptedReason(typed.at.entryName) } : { kind: 'done', dropped: made.dropped };
}

async function storeEach(storage: StorageManager, at: EntryAt, values: Prepared['values']): Promise<void> {
  for (const [slot, value] of values) {
    await slot.store(storage, at.accountId, at.entityId, value);
  }
}

async function withOneMore(opened: readonly Opened[], typed: TypedPin, released: Released, now: number): Promise<Prepared> {
  const live = headerAmong(opened);
  return live.kind === 'one' && live.header.keyWraps !== undefined ? underSameKey(opened, live.header, typed, released, now) : underNewKey(opened, typed, released, now);
}

/** The entry's key stays: the sealed values change nothing but their list of authenticators. A value found in the clear is sealed. */
async function underSameKey(opened: readonly Opened[], header: EntryHeader, typed: TypedPin, released: Released, now: number): Promise<Prepared> {
  const raw = await entryKeyByPin(header, typed.at.accountId, typed.pin);
  const next = withAuthenticator(header, wrapEntryKey(raw, typed.at.accountId, released, released.prfSecret, now));
  const values = await sealedUnder(opened, new EntryKey(raw, next, 0), (one) => (one.read.kind === 'locked' ? withKeyWraps(one.raw, next.keyWraps) : undefined));
  return { values, dropped: [] };
}

/** A new key for every value, held by the PIN — and by this one authenticator, when one is added. */
async function underNewKey(opened: readonly Opened[], typed: TypedPin, released: Released | undefined, now: number): Promise<Prepared> {
  const { key, header } = await newEntryKey(typed.at.accountId, typed.pin, now);
  const next = released === undefined ? header : withAuthenticator(header, wrapEntryKey(key, typed.at.accountId, released, released.prfSecret, now));
  return { values: await sealedUnder(opened, new EntryKey(key, next, 0), () => undefined), dropped: namesOf(opened, released?.credentialId) };
}

/** Every value in its new stored form; the key is zeroed when the last one is made, however that ends. */
async function sealedUnder(opened: readonly Opened[], key: EntryKey, asIs: (one: Opened) => StoredSecret | undefined): Promise<Prepared['values']> {
  const made = await Promise.allSettled(opened.map(async (one) => [one.slot, asIs(one) ?? stored(await lockWithEntryKey(one.value, key, one.woven))] as const));
  key.forget();
  return made.map((one) => {
    if (one.status === 'rejected') {
      throw one.reason;
    }
    return one.value;
  });
}

/** The authenticators any live value still carried, by label, without the one being added. */
function namesOf(opened: readonly Opened[], added: string | undefined): readonly string[] {
  const items = headersOf(opened).flatMap(authenticatorsOf);
  const names = new Map(items.filter((item) => item.id !== added).map((item) => [item.id, item.label ?? item.id] as const));
  return [...names.values()];
}
