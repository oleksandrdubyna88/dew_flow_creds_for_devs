import { Authenticator, AuthenticatorItem, EntryHeader, EntryKey, MOST_AUTHENTICATORS, Opener, authenticatorsOf, entryKeyByPin, isOwnKey, namesIn, newEntryKey, openEntryKeyWrap, unusableIn, withAuthenticator, wrapEntryKey, zeroedIfItFails } from './entryKey';
import { EntryAsRead, LiveValue, decisionsOf, entryAsRead, headerAmong, headersOf, ifUnchanged, liveValues, oneHeader, openerNow } from './entryHeader';
import type { SecretSlot } from './entitySlots';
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
export const PART_WITHOUT = 'Part of this entry was saved without the fingerprint or security key. Enter the PIN, then add or remove it again.';

/** Said with the PIN box when the entry carries authenticators and this version can use none of them. */
export const NONE_USABLE = 'This version cannot use the fingerprint or key saved with this entry. Enter the PIN, then add or remove it again.';

/** Why an entry with authenticators asks for its PIN alone. */
export type WhyOnlyPin = typeof PART_WITHOUT | typeof NONE_USABLE;

/** What may open the entry beside its PIN. `why` is said only when a person would otherwise wonder where the fingerprint went. */
export type Offer =
  | { readonly kind: 'authenticators'; readonly authenticators: readonly AuthenticatorItem[] }
  | { readonly kind: 'pin'; readonly why?: WhyOnlyPin };

export async function offered(storage: StorageManager, accountId: string, entityId: string): Promise<Offer> {
  const live = headerAmong(await liveValues(storage, accountId, entityId));
  if (live.kind === 'mixed' && live.enrolled) {
    return { kind: 'pin', why: PART_WITHOUT };
  }
  const header = oneHeader(live);
  const authenticators = authenticatorsOf(header);
  return authenticators.length > 0 ? { kind: 'authenticators', authenticators } : onlyPin(header);
}

function onlyPin(header: EntryHeader | undefined): Offer {
  return unusableIn(header) > 0 ? { kind: 'pin', why: NONE_USABLE } : { kind: 'pin' };
}

/** Whether any live value carries an authenticator, also one this version cannot use or in an entry whose values do not agree: what *Remove* is offered for. */
export async function carriesAuthenticator(storage: StorageManager, accountId: string, entityId: string): Promise<boolean> {
  return headersOf(await liveValues(storage, accountId, entityId)).some((header) => (header.keyWraps ?? []).length > 0);
}

/** The entry's key out of what an authenticator released, for the door (`Ways.choose`, which says a miss with `NOT_ITS_KEY`) — nothing when it is not the entry's any more. */
export async function releasedKey(storage: StorageManager, accountId: string, entityId: string, credentialId: string, prfSecret: Buffer): Promise<EntryKey | undefined> {
  const decisions = decisionsOf(storage, accountId, entityId); // before the values: an older count can only refuse, never allow
  const header = oneHeader(headerAmong(await liveValues(storage, accountId, entityId)));
  const item = authenticatorsOf(header).find((one) => one.id === credentialId);
  if (header === undefined || item === undefined) {
    return undefined;
  }
  const key = openEntryKeyWrap(item, header.wrap, { accountId, entityId }, prfSecret);
  return key === undefined ? undefined : new EntryKey(key, header, decisions);
}

class CheckedPin {
  constructor(
    readonly at: EntryAt,
    readonly pin: string,
    /** The session's lock count when it was typed: a lock or a sign-out during the ceremony ends the command (#446). */
    private readonly since: number,
    /** The entry's count of protection decisions then: a *Remove* in another window during the ceremony ends it too. */
    private readonly decisions: number,
  ) {}

  /** Why the command must not go on, or nothing. */
  ended(storage: StorageManager): Refused | undefined {
    const same = decisionsOf(storage, this.at.accountId, this.at.entityId) === this.decisions;
    return interruptedSince(this.since, this.at) ?? (same ? undefined : decidedElsewhere(this.at));
  }
}

/**
 * A PIN which opened every sealed value of the entry. Only its type leaves this module, so {@link checkTypedPin} is the
 * one place that makes one; the caller hands that the PIN typed for this very command, never one it remembers.
 */
export type TypedPin = CheckedPin;

function interruptedSince(since: number, at: EntryAt): Refused | undefined {
  return pinEpoch() === since ? undefined : { kind: 'interrupted', reason: interruptedReason(at.entryName) };
}

function decidedElsewhere(at: EntryAt): Refused {
  return { kind: 'refused', reason: `The protection of "${at.entryName}" was changed in another window meanwhile. Nothing has been changed here — try again.` };
}

/** Why nothing was done. Every kind has the sentence to say. */
export interface Refused {
  readonly kind: 'wrong' | 'cooling' | 'refused' | 'interrupted';
  readonly reason: string;
}

/** The typed PIN, tried as the guess it is (`since`: `pinEpoch()` from before its box) — and on every sealed value: an entry under two PINs, or with a damaged value, is refused by name. */
export async function checkTypedPin(storage: StorageManager, at: EntryAt, pin: string, since: number): Promise<{ readonly kind: 'checked'; readonly typed: TypedPin } | Refused> {
  const decisions = decisionsOf(storage, at.accountId, at.entityId); // before the values: an older count can only refuse
  const live = await liveValues(storage, at.accountId, at.entityId);
  const refused = interruptedSince(since, at) ?? (await refusedAtOnce(live, at, pin)) ?? (await notOpenedWhole(live, at, pin, since));
  return refused ?? { kind: 'checked', typed: new CheckedPin(at, pin, since, decisions) };
}

/** Every value tried — and the lock asked for again after it, so nobody is sent to a ceremony whose result would be refused. */
async function notOpenedWhole(live: readonly LiveValue[], at: EntryAt, pin: string, since: number): Promise<Refused | undefined> {
  const opened = await openedAll(live, at, pin);
  return 'kind' in opened ? opened : interruptedSince(since, at);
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
  const by = await openerOfAll(live, at, pin);
  const opened = await Promise.all(live.map((one) => openedOne(one, at, by)));
  if (typeof by === 'object') {
    by.forget();
  }
  const closed = live.filter((_one, i) => opened[i] === undefined).map(({ slot }) => slot.label);
  return closed.length === 0
    ? opened.flatMap((one) => (one === undefined ? [] : [one]))
    : { kind: 'refused', reason: `This PIN does not open every value of "${at.entryName}": ${closed.join(', ')} went under another PIN. Nothing has been changed.` };
}

/** Values that share one header are opened by its key, so the PIN goes through scrypt once and not once per value. */
async function openerOfAll(live: readonly LiveValue[], at: EntryAt, pin: string): Promise<Opener> {
  const header = oneHeader(headerAmong(live));
  return header === undefined ? pin : entryKeyByPin(header, at.accountId, pin).then((key) => new EntryKey(key, header, 0), () => pin);
}

async function openedOne(one: LiveValue, at: EntryAt, by: Opener): Promise<Opened | undefined> {
  const value = await textOf(one.read, at, by);
  return value === undefined ? undefined : { ...one, value, woven: 'woven' in one.read && one.read.woven };
}

/** A value in the clear as it is, a sealed one opened; nothing for one that does not open. */
async function textOf(read: SecretRead, at: EntryAt, by: Opener): Promise<string | undefined> {
  if (read.kind === 'value') {
    return read.value;
  }
  return read.kind === 'locked' ? retryGranted(read.envelope, at.accountId, at.entityId, by) : undefined;
}

/** Done; `dropped` names the authenticators the entry had and has no longer, for the person to add again. */
export type HeaderChange = { readonly kind: 'done'; readonly dropped: readonly string[] } | Refused;

/** The new stored values, in slot order, and what they leave out. */
interface Prepared {
  readonly values: readonly (readonly [SecretSlot, StoredSecret])[];
  readonly dropped: readonly string[];
  /** Whether a key that an authenticator could open is given up: a decision about the protection, which ends that key in every window. */
  readonly endsKey: boolean;
}

/** An authenticator and the secret it released for this account. The secret is the caller's to zero. */
export interface Released extends Authenticator {
  readonly prfSecret: Buffer;
}

/**
 * Add one authenticator. An entry whose values all carry one header with its own authenticators keeps its key and gets one
 * more; the same credential replaces its own item. Any other entry gets a NEW key: a key found in only a part of the
 * entry could be the one of an authenticator that was removed, and a key with another entry's authenticator is that entry's.
 */
export async function addAuthenticator(storage: StorageManager, typed: TypedPin, released: Released, now: number = Date.now()): Promise<HeaderChange> {
  const { accountId, entityId } = typed.at;
  const outcome = await changed(storage, typed, (opened) => withOneMore(opened, typed, released, now), async ({ values, endsKey }) => {
    // Stamped as changed, so it syncs — first, or a crash after the last value would leave a change no other computer
    // hears of. A decision about the protection only when the entry had another key that an authenticator opened.
    await storage.updateNodeFields(accountId, entityId, endsKey ? protectionDecision(true) : {});
    await storeEach(storage, typed.at, values); // the password last, as the slot table orders them
  });
  if (outcome.kind === 'done') {
    await openerNow(storage, accountId, entityId); // this window may have had the entry open by its PIN, or by a key it no longer has
  }
  return outcome;
}

/**
 * Take every authenticator away: a NEW key under the PIN alone. It counts as a decision about the entry's protection,
 * written before the first value: a crash right after it has changed nothing yet, and one after the last value cannot
 * leave the old key good for an entry that is emptied later. Then the kept versions lose what an older version may have
 * left in them, and then come the values, the password first, so a crash leaves the least important one behind. Another authenticator cannot be put under the new key without its own touch.
 */
export async function removeAuthenticators(storage: StorageManager, typed: TypedPin, now: number = Date.now()): Promise<HeaderChange> {
  const { accountId, entityId } = typed.at;
  const outcome = await changed(storage, typed, (opened) => underNewKey(opened, typed, undefined, now), async ({ values }) => {
    await storage.updateNodeFields(accountId, entityId, protectionDecision(true));
    await storage.replaceHistory(accountId, entityId, (kept) => kept);
    await storeEach(storage, typed.at, [...values].reverse());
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
  prepare: (opened: readonly Opened[]) => Promise<Prepared | Refused>,
  write: (made: Prepared) => Promise<void>,
): Promise<HeaderChange> {
  for (let turn = 0; turn < TURNS; turn += 1) {
    const before = await entryAsRead(storage, typed.at.accountId, typed.at.entityId);
    const made = await preparedFrom(await fitAndOpened(storage, before, typed), prepare);
    if ('kind' in made) {
      return made;
    }
    const outcome = await writtenOnce(storage, typed, before, made, write);
    if (outcome !== undefined) {
      return outcome;
    }
  }
  return { kind: 'refused', reason: `"${typed.at.entryName}" is being changed in another window. Nothing has been changed here — try again.` };
}

function preparedFrom(opened: readonly Opened[] | Refused, prepare: (opened: readonly Opened[]) => Promise<Prepared | Refused>): Promise<Prepared | Refused> {
  return 'kind' in opened ? Promise.resolve(opened) : prepare(opened);
}

async function fitAndOpened(storage: StorageManager, before: EntryAsRead, typed: TypedPin): Promise<readonly Opened[] | Refused> {
  return typed.ended(storage) ?? unfitFor(before.live, typed.at.entryName) ?? (await openedAll(before.live, typed.at, typed.pin));
}

/** Nothing when the entry is no longer what was read; the refusal when a lock, a sign-out or another window's decision came first. */
async function writtenOnce(storage: StorageManager, typed: TypedPin, before: EntryAsRead, made: Prepared, write: (made: Prepared) => Promise<void>): Promise<HeaderChange | undefined> {
  let ended: Refused | undefined;
  const wrote = await ifUnchanged(storage, typed.at.accountId, typed.at.entityId, before, async () => {
    ended = typed.ended(storage);
    await (ended === undefined ? write(made) : Promise.resolve());
  });
  return wrote ? (ended ?? { kind: 'done', dropped: made.dropped }) : undefined;
}

/**
 * The values, and the entry stamped as changed once more after the last one. A sync reads without the lease, so it can
 * upload the first stamp with values from before the run. The second stamp is newer than that, so the finished entry
 * replaces such an upload everywhere. A run stopped before it left the entry unfinished or unsaid, and is run again.
 */
async function storeEach(storage: StorageManager, at: EntryAt, values: Prepared['values']): Promise<void> {
  for (const [slot, value] of values) {
    await slot.store(storage, at.accountId, at.entityId, value);
  }
  await storage.updateNodeFields(at.accountId, at.entityId, {}); // not a decision about the PIN
}

async function withOneMore(opened: readonly Opened[], typed: TypedPin, released: Released, now: number): Promise<Prepared | Refused> {
  const own = await ownKey(oneHeader(headerAmong(opened)), typed);
  if (own === undefined) {
    return underNewKey(opened, typed, released, now);
  }
  if (isFull(own.header, released.credentialId)) {
    own.raw.fill(0);
    return { kind: 'refused', reason: fullReason(typed.at.entryName) };
  }
  return underSameKey(opened, own, typed, released, now);
}

/** One more would push one that counts today out of what is read (`authenticatorsOf`). The same credential takes its own place. */
function isFull(header: EntryHeader, credentialId: string): boolean {
  const others = authenticatorsOf(header).filter((one) => one.id !== credentialId);
  return others.length > 0 && authenticatorsOf(withAuthenticator(header, { ...others[0], id: credentialId })).length <= others.length;
}

function fullReason(name: string): string {
  return `"${name}" has as many fingerprints and security keys as an entry can have (${MOST_AUTHENTICATORS}). Remove them first, then add the ones you use.`;
}

interface OwnKey {
  readonly raw: Buffer;
  readonly header: EntryHeader;
}

/** The key under the typed PIN, when there are authenticators this version can read and each was added to this very entry — nothing, and no copy left, otherwise. */
async function ownKey(header: EntryHeader | undefined, typed: TypedPin): Promise<OwnKey | undefined> {
  if (header === undefined || authenticatorsOf(header).length === 0) {
    return undefined;
  }
  const raw = await entryKeyByPin(header, typed.at.accountId, typed.pin);
  if (isOwnKey(raw, header, typed.at)) {
    return { raw, header };
  }
  raw.fill(0);
  return undefined;
}

/** The entry's key stays: the sealed values change nothing but their list of authenticators. A value found in the clear is sealed. */
async function underSameKey(opened: readonly Opened[], { raw, header }: OwnKey, typed: TypedPin, released: Released, now: number): Promise<Prepared> {
  const next = await zeroedIfItFails(raw, () => withAuthenticator(header, wrapEntryKey(raw, header.wrap, typed.at, released, released.prfSecret, now)));
  const values = await sealedUnder(opened, new EntryKey(raw, next, 0), (one) => (one.read.kind === 'locked' ? withKeyWraps(one.raw, next.keyWraps) : undefined));
  return { values, dropped: [], endsKey: false };
}

/** A new key for every value, held by the PIN — and by this one authenticator, when one is added. */
async function underNewKey(opened: readonly Opened[], typed: TypedPin, released: Released | undefined, now: number): Promise<Prepared> {
  const { key, header } = await newEntryKey(typed.at.accountId, typed.pin, now);
  const next = await zeroedIfItFails(key, () => (released === undefined ? header : withAuthenticator(header, wrapEntryKey(key, header.wrap, typed.at, released, released.prfSecret, now))));
  return { values: await sealedUnder(opened, new EntryKey(key, next, 0), () => undefined), dropped: namesOf(opened, released?.credentialId), endsKey: headersOf(opened).some((had) => had.keyWraps !== undefined) };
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

/** What any live value still carried beside the PIN, by label, without the one being added. Each held the old key, so none can be kept under a new one. */
function namesOf(opened: readonly Opened[], added: string | undefined): readonly string[] {
  const items = headersOf(opened).flatMap(namesIn).filter(({ id }) => id !== added);
  return [...new Map(items.map(({ id, name }) => [id, name] as const)).values()];
}
