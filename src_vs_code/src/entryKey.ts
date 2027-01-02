import * as crypto from 'node:crypto';
import { KeyWrap, isKeyWrap, newMasterKey, unwrapWithPinAsync, wrapWithPinAsync } from './keyWrap';

/**
 * The ONE key of an entry that a fingerprint or a security key may open (#290).
 *
 * <p>An entry with only a PIN gives each sealed value a random key of its own, wrapped by the PIN
 * (`secretEnvelope.lockSecret`). An entry with an authenticator has one key for all its values, and each
 * value carries that key's whole {@link EntryHeader}: wrapped by the PIN, which is mandatory, and once per
 * authenticator. So every value still opens with the PIN alone, also in a released version that has never
 * heard of authenticators: it reads the PIN wrap and the sealed value and ignores the rest.</p>
 *
 * <p>The PIN is in no field, and nothing here keeps it. Pure of `vscode`.</p>
 */

/** What every sealed value of the entry carries beside its own ciphertext. */
export interface EntryHeader {
  /** The entry key under the entry's PIN. The same `wrap` means the same entry key. */
  readonly wrap: KeyWrap;
  /**
   * The entry key once per authenticator. `unknown`, because a later version may write an item this one does
   * not understand: such an item is carried as it is, never used and never a reason to call a value damaged.
   */
  readonly keyWraps?: readonly unknown[];
}

/** An authenticator, as the ceremony names it. */
export interface Authenticator {
  readonly credentialId: string;
  readonly label?: string;
  readonly rpId: string;
  /** Windows Hello: works on the one computer it was made on, so another one does not offer it. Absent: a security key. */
  readonly attachment?: typeof PLATFORM;
}

export const PLATFORM = 'platform';

/** An entry has at most this many authenticators that count. A stored header is not trusted to be short. */
export const MOST_AUTHENTICATORS = 32;

/** A WebAuthn credential id is at most 1023 bytes, 1364 characters in base64url. Nothing else is handed to the browser page. */
const CREDENTIAL_ID = /^[A-Za-z0-9_-]{1,1364}$/;

export function isCredentialId(value: unknown): value is string {
  return typeof value === 'string' && CREDENTIAL_ID.test(value) && isWholeBase64url(value);
}

/** The text of some bytes, and not one that only looks like it: the page cannot decode every such text, and would stop there. */
function isWholeBase64url(text: string): boolean {
  return Buffer.from(text, 'base64url').toString('base64url') === text;
}

/** One authenticator's item in a header. */
export interface AuthenticatorItem extends KeyWrap {
  readonly attachment?: typeof PLATFORM;
  /** The mark of the entry it was made for ({@link itemMark}), which whoever holds the entry key can check without a touch. */
  readonly entry?: string;
}

/** The entry an item belongs to. */
export interface EntryOf {
  readonly accountId: string;
  readonly entityId: string;
}

const CONTEXT = 'creds-for-devs/entry-key/v1';
const PRF_CONTEXT = 'creds-for-devs/entry-unlock/v1';
const KIND = 'webauthn';
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * What an authenticator is asked to release a secret for: one value per account, so one touch can add a whole
 * folder. Always computed here and never read from a stored value — a value somebody changed could otherwise ask
 * the authenticator for the VAULT's secret, whose input is a random salt.
 */
export function entryPrfInput(accountId: string): Buffer {
  return crypto.createHash('sha256').update(`${PRF_CONTEXT}\u0000${accountId}`).digest();
}

/** What a released secret has at least; WebAuthn PRF gives exactly this much. */
const PRF_SECRET_BYTES = 32;

/** The key an authenticator's released secret wraps with — bound to this use and to the account. An empty or cut secret would be one that can be guessed. */
function wrappingKey(prfSecret: Buffer, salt: Buffer, accountId: string): Buffer {
  if (prfSecret.length < PRF_SECRET_BYTES) {
    throw new Error('The fingerprint or key did not release a whole secret. Nothing has been changed.');
  }
  return Buffer.from(crypto.hkdfSync('sha256', prfSecret, salt, Buffer.from(`${CONTEXT}\u0000${accountId}`), 32));
}

/**
 * What an item is bound to: its entry, and the PIN wrap it stands next to, by every field that wrap opens with. So a
 * touch for one entry opens nothing of another, whether only the item was put there or that entry's whole values, and
 * nothing beside a PIN wrap that was replaced. A JSON array, so no two of them have the same text.
 */
function boundTo({ accountId, entityId }: EntryOf, pinWrap: KeyWrap): Buffer {
  const { salt, iv, tag, data, kdfN = null, kdfR = null, kdfP = null } = pinWrap;
  return Buffer.from(JSON.stringify([CONTEXT, accountId, entityId, salt, iv, tag, data, kdfN, kdfR, kdfP]));
}

/** An item as it is stored, all but its mark. */
type Unmarked = Omit<AuthenticatorItem, 'entry'>;

/**
 * An item's mark under the entry's own key: only who has the key can make it. It covers the entry, the PIN wrap beside the
 * item and every field of the item, known to this version or not, so one that came from another entry, and one that was changed, are both noticed.
 */
function itemMark(key: Buffer, pinWrap: KeyWrap, of: EntryOf, item: Unmarked): Buffer {
  const said = Object.entries(item).filter(([name, value]) => name !== 'entry' && value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
  return crypto.createHmac('sha256', key).update(boundTo(of, pinWrap)).update(JSON.stringify(said)).digest();
}

/** Whether this is the entry's own key: the header has an authenticator, and each one is as it was when it was added to this very entry. */
export function isOwnKey(key: Buffer, header: EntryHeader, of: EntryOf): boolean {
  const items = storedAuthenticators(header);
  return items.length > 0 && items.every((item) => isAuthenticatorItem(item) && isMark(item.entry, itemMark(key, header.wrap, of, item)));
}

function isMark(given: unknown, mark: Buffer): boolean {
  const bytes = Buffer.from(typeof given === 'string' ? given : '', 'base64');
  return bytes.length === mark.length && crypto.timingSafeEqual(bytes, mark);
}

/**
 * The entry key wrapped for one authenticator of this one entry, to stand beside `pinWrap`. Sync, backup, restore and the
 * trash keep an entry's id, and no other road carries sealed values to a new one, except an id that is renamed because it
 * could break a path (`idQuarantine`): such an entry opens with its PIN.
 */
export function wrapEntryKey(key: Buffer, pinWrap: KeyWrap, of: EntryOf, authenticator: Authenticator, prfSecret: Buffer, now: number): AuthenticatorItem {
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const wrapping = wrappingKey(prfSecret, salt, of.accountId);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrapping, iv, { authTagLength: TAG_BYTES });
  wrapping.fill(0); // the cipher has its own copy of it now
  cipher.setAAD(boundTo(of, pinWrap));
  const data = Buffer.concat([cipher.update(key), cipher.final()]);
  const item: Unmarked = {
    kind: KIND,
    id: authenticator.credentialId,
    label: authenticator.label,
    rpId: authenticator.rpId,
    ...(authenticator.attachment === undefined ? {} : { attachment: authenticator.attachment }),
    createdAt: now,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  return { ...item, entry: itemMark(key, pinWrap, of, item).toString('base64') };
}

/** The entry key an authenticator's released secret opens, or nothing — another entry's, a damaged item, another secret, another PIN wrap beside it. */
export function openEntryKeyWrap(item: KeyWrap, pinWrap: KeyWrap, of: EntryOf, prfSecret: Buffer): Buffer | undefined {
  let wrapping: Buffer | undefined;
  let key: Buffer | undefined;
  try {
    wrapping = wrappingKey(prfSecret, Buffer.from(item.salt, 'base64'), of.accountId);
    const decipher = crypto.createDecipheriv('aes-256-gcm', wrapping, Buffer.from(item.iv, 'base64'), { authTagLength: TAG_BYTES });
    decipher.setAAD(boundTo(of, pinWrap));
    decipher.setAuthTag(Buffer.from(item.tag, 'base64')); // a tag of any other length throws
    key = decipher.update(Buffer.from(item.data, 'base64')); // GCM: all of it, and `final` only checks the tag — so no second copy
    decipher.final();
    return key;
  } catch {
    key?.fill(0);
    return undefined;
  } finally {
    wrapping?.fill(0);
  }
}

/**
 * The authenticators of a header this version can use; an item of an unknown or damaged form is left out. Only the
 * last {@link MOST_AUTHENTICATORS} items are looked at: whoever can write the stored values can make the list as long
 * as they like, and a new item is always added at the end.
 */
export function authenticatorsOf(header: EntryHeader | undefined): readonly AuthenticatorItem[] {
  return (header?.keyWraps ?? []).slice(-MOST_AUTHENTICATORS).filter(isAuthenticatorItem);
}

/** How many items the header carries that this version cannot use: of a later version, damaged, or more than are read. */
export function unusableIn(header: EntryHeader | undefined): number {
  return (header?.keyWraps ?? []).length - authenticatorsOf(header).length;
}

function isAuthenticatorItem(item: unknown): item is AuthenticatorItem {
  return isKeyWrap(item) && item.kind === KIND && isCredentialId(item.id);
}

/** Every item that says it is an authenticator of this kind, a damaged one too. Items of another kind belong to a later version. */
function storedAuthenticators(header: EntryHeader): readonly unknown[] {
  return (header.keyWraps ?? []).filter((item) => (item as { readonly kind?: unknown } | null)?.kind === KIND);
}

/** What stands in a header beside the PIN, by the name a person gave it — a damaged item and one of a later version too, the last {@link MOST_AUTHENTICATORS} of them. */
export function namesIn(header: EntryHeader): readonly { readonly id: string; readonly name: string }[] {
  return (header.keyWraps ?? []).slice(-MOST_AUTHENTICATORS).map((item) => {
    const { id, label } = (item ?? {}) as { readonly id?: unknown; readonly label?: unknown };
    return { id: textOr(id, ''), name: textOr(label, textOr(id, 'one this version cannot read')) };
  });
}

function textOr(value: unknown, otherwise: string): string {
  return typeof value === 'string' && value !== '' ? value : otherwise;
}

/** The header with this authenticator — in place of its own older item, beside every other one, unknown ones too. */
export function withAuthenticator(header: EntryHeader, item: AuthenticatorItem): EntryHeader {
  const others = (header.keyWraps ?? []).filter((other) => !(isKeyWrap(other) && other.kind === KIND && other.id === item.id));
  return { wrap: header.wrap, keyWraps: [...others, item] };
}

const BLOB_FIELDS = ['salt', 'iv', 'tag', 'data'] as const;

/** Whether two PIN wraps are the same bytes, which is how two values are known to share one entry key. */
export function sameWrap(a: KeyWrap, b: KeyWrap): boolean {
  return BLOB_FIELDS.every((field) => a[field] === b[field]);
}

/** Whether two values carry exactly the same header, unknown items included. */
export function sameHeader(a: EntryHeader, b: EntryHeader): boolean {
  return JSON.stringify([a.wrap, a.keyWraps]) === JSON.stringify([b.wrap, b.keyWraps]);
}

/** The entry key was zeroed — the vault locked, a sign-out, a forget — while something still wanted to use it. */
export class EntryKeyForgotten extends Error {
  constructor() {
    super('The entry was locked again before this was finished. Open it and try again.');
    this.name = 'EntryKeyForgotten';
  }
}

/**
 * An entry's key in this window's memory: what stands there INSTEAD of the PIN for an entry with an authenticator.
 *
 * <p>It owns its Buffer and zeroes it in {@link forget}. A use after that THROWS: sealing under the zeroed bytes
 * would make a value that neither the PIN nor an authenticator opens.</p>
 */
export class EntryKey {
  private live = true;

  constructor(
    private readonly key: Buffer,
    private seen: EntryHeader,
    /** The entry's count of protection decisions (`TreeNode.pinEpoch`) when it was opened. */
    readonly decisions: number,
  ) {}

  /** The header as this window last saw it on the entry. A write copies the live one (`entryHeader.ts`). */
  get header(): EntryHeader {
    return this.seen;
  }

  /** The live header, seen again: the same key, perhaps with another authenticator since. Any other header is ignored. */
  saw(header: EntryHeader): void {
    this.seen = this.sealed(header.wrap) ? header : this.seen;
  }

  /** The key as the sealed value's passphrase — the encoding `lockSecret` uses, so released versions open it. */
  text(): string {
    this.mustBeHeld();
    return this.key.toString('base64');
  }

  /** Whether a value that carries `wrap` was sealed under this key — also after the key was forgotten. */
  sealed(wrap: KeyWrap): boolean {
    return sameWrap(this.header.wrap, wrap);
  }

  /** Whether this key still opens a value that carries `wrap`: a forgotten one opens nothing. */
  opens(wrap: KeyWrap): boolean {
    return this.live && this.sealed(wrap);
  }

  /** Throws once the key was forgotten: what was prepared with it before a lock is not to be finished after it. */
  mustBeHeld(): void {
    if (!this.live) {
      throw new EntryKeyForgotten();
    }
  }

  forget(): void {
    this.live = false;
    this.key.fill(0);
  }
}

/** What opens an entry in this window: its PIN, a string as ever — or its key, for an entry with an authenticator. */
export type Opener = string | EntryKey;

/** The entry key behind a header, by the PIN. Throws what the vault's own PIN wrap throws for a wrong one. */
export function entryKeyByPin(header: EntryHeader, accountId: string, pin: string): Promise<Buffer> {
  return unwrapWithPinAsync(header.wrap, accountId, pin);
}

/** A NEW entry key under the PIN. The wrap is opened once before anything is sealed under it, so no value can rest on a bad one. */
export async function newEntryKey(accountId: string, pin: string, now: number): Promise<{ readonly key: Buffer; readonly header: EntryHeader }> {
  const key = newMasterKey();
  return zeroedIfItFails(key, async () => {
    const header: EntryHeader = { wrap: await wrapWithPinAsync(key, accountId, pin, now) };
    const back = await entryKeyByPin(header, accountId, pin);
    const same = back.equals(key);
    back.fill(0);
    if (!same) {
      throw new Error('The new entry key could not be read back; nothing was changed.');
    }
    return { key, header };
  });
}

/** Work that hands `key` on when it succeeds, and leaves no copy behind when it does not. */
export async function zeroedIfItFails<T>(key: Buffer, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    key.fill(0);
    throw error;
  }
}
