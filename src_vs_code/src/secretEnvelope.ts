import { SealedBlob, openBlobAsync, sealBlobAsync } from './cryptoUtils';
import { EntryHeader, EntryKey } from './entryKey';
import { KeyWrap, isKeyWrap, newMasterKey, unwrapWithPinAsync, wrapWithPinAsync } from './keyWrap';
import { StoredSecret, carried, stored } from './storedSecret';

/**
 * A secret that describes itself — the value, and the facts about how it is protected, written in
 * ONE operation.
 *
 * <h3>Why a self-describing payload and not a flag beside it</h3>
 *
 * <p>A password is stored as a bare string under its own SecretStorage key. The obvious place for
 * "this one is woven" or "this one needs a PIN" is the tree node — where \`folderType\` and
 * \`mcpCreatedByAgent\` already live, and where it would sync for free. It is also the one place it
 * must not go: the keychain and \`globalState\` cannot be one transaction, so a mark kept beside a
 * value can exist without it, or the reverse. For an ordinary field that is a cosmetic glitch. For a
 * WOVEN or PIN-WRAPPED value it is unreadable data — the payment record carries \`shuffledFields\`
 * inside itself for exactly this reason (parent plan §3d rule 1), and the same argument gives the
 * same answer here.</p>
 *
 * <h3>The layout, and the review finding that fixed it</h3>
 *
 * <p>The first draft of this said "the value plus the marks that describe it", which can be
 * implemented literally: the plaintext stored beside \`pinWrapped: true\`. That reads as protection
 * and is none — anything that can reach the keychain reads the secret without the PIN. So the
 * layout is specified rather than described:</p>
 *
 * <ul>
 *   <li>a fresh random DATA KEY seals the value (AES-256-GCM, authenticated);</li>
 *   <li>the data key is wrapped under the PIN (scrypt, via the vault's own pin-wrap);</li>
 *   <li>the envelope holds the ciphertext and the wrapped key, and the plaintext NOWHERE.</li>
 * </ul>
 *
 * <p>Both halves are the vault's existing primitives — \`sealBlob\` and \`wrapWithPin\`, the same pair
 * the master key itself is protected by. This introduces no new cryptography, which is the only
 * defensible way to add a second place secrets are wrapped.</p>
 *
 * <h3>Reading is total, and never prompts</h3>
 *
 * <p>A string that does not parse as an envelope IS a legacy plaintext secret. That is the whole
 * migration: no pass over existing vaults, no flag day, and a build that is rolled back reads
 * everything it wrote before. And a locked secret is answered with a typed LOCKED result rather
 * than a prompt — \`storageManager\` is called by background sync, by the tree renderer and by
 * headless tooling, none of which can show a modal, and a decoder that asked for a PIN there would
 * hang them or hand them envelope JSON where they expected a password. (Review finding, accepted.)</p>
 *
 * <p>Pure apart from the crypto: no \`vscode\`, so every path here is a unit test.</p>
 */

/** What the marks mean, and what a caller can act on. */
export type SecretRead =
  | { readonly kind: 'value'; readonly value: string; readonly woven: boolean }
  | { readonly kind: 'locked'; readonly envelope: SecretEnvelope; readonly woven: boolean }
  | { readonly kind: 'absent' }
  /**
   * One of ours, and broken. NEVER the same answer as "a legacy plaintext secret".
   *
   * <p>Two review findings, one mistake: a truncated keychain write leaves envelope-shaped text
   * that does not parse, and reading that as a plain value hands ciphertext to whatever asked for
   * a password — and lets the next save overwrite the original with it. A caller must be able to
   * tell "this is not mine" from "this is mine and it is damaged", because only the second one
   * means stop.</p>
   */
  | { readonly kind: 'corrupt'; readonly why: string };

export interface SecretLock {
  /** The data key, wrapped under the PIN. */
  readonly wrap: KeyWrap;
  /** The value, sealed under the data key. */
  readonly sealed: SealedBlob;
  /**
   * The same data key once per authenticator, when the entry has one (`entryKey.ts`, #290). Not judged by
   * `wellFormed`: whatever stands here, the value still opens with the PIN.
   */
  readonly keyWraps?: readonly unknown[];
}

export interface SecretEnvelope {
  readonly v: 1;
  /** The value is a woven pair; the method that separates it is in one person's memory. */
  readonly woven?: true;
  /** Present when the value is locked — and then `value` is absent, never both. */
  readonly lock?: SecretLock;
  /** The value in the clear. Absent exactly when `lock` is present. */
  readonly value?: string;
}

const VERSION = 1;

/** Whether this is one of ours. Anything else — including any legacy string — is plaintext. */
export function isSecretEnvelope(value: unknown): value is SecretEnvelope {
  const shape = value as Partial<SecretEnvelope> | null;
  return shape !== null && typeof shape === 'object' && shape.v === VERSION;
}

/**
 * What is stored, read.
 *
 * <p>Total by construction: a string this build never wrote — a password from any earlier version,
 * or something a hand-edited keychain holds — is a plain value, which is what it is.</p>
 */
export function readSecret(stored: StoredSecret | undefined): SecretRead {
  const raw = carried(stored);
  if (raw === undefined) {
    return { kind: 'absent' };
  }
  const envelope = parsed(raw);
  return envelope === undefined ? unparsed(raw) : checked(envelope);
}

/** One of ours: opened when it is whole, refused when it is not. */
function checked(envelope: SecretEnvelope): SecretRead {
  return wellFormed(envelope)
    ? opened(envelope)
    : broken('this secret is one of ours and its envelope is malformed');
}

/**
 * Text that is not an envelope: a damaged write, or somebody's old password.
 *
 * <p>The distinction is the whole point of this function existing. Envelope-SHAPED text that will
 * not parse is an interrupted keychain write, and handing it back as a value gives CIPHERTEXT to
 * whatever asked for a password — and lets the next save overwrite the original with it.</p>
 */
function unparsed(raw: string): SecretRead {
  return looksLikeOurs(raw)
    ? broken('this secret was written as an envelope and is truncated or damaged')
    : { kind: 'value', value: raw, woven: false };
}

/** A refusal a caller can act on, with a sentence it can show. */
function broken(why: string): SecretRead {
  return { kind: 'corrupt', why };
}

/** Text that begins the way this module's own writes begin. Cheap, and only ever used on a miss. */
function looksLikeOurs(raw: string): boolean {
  return /^\s*\{\s*"v"\s*:\s*\d/.test(raw);
}

/**
 * Whether the envelope holds a shape this module could have written.
 *
 * <p>`lock` and `value` are mutually exclusive BY CONSTRUCTION — a locked envelope holds
 * ciphertext and nothing else — so an envelope carrying both is not one of ours however well it
 * parses, and must never be unlocked by falling through to the plaintext it is carrying.</p>
 *
 * <p>The text is somebody's JSON, so `lock` and `sealed` can be `null` whatever the types say: damaged, never a
 * throw — the sync reads every value of an account, and one that threw stopped all of them (#579).</p>
 */
function wellFormed(envelope: SecretEnvelope): boolean {
  const lock = envelope.lock;
  return lock === undefined || (envelope.value === undefined && isLock(lock));
}

function isLock(lock: SecretLock | null): boolean {
  return lock !== null && isKeyWrap(lock.wrap) && isSealed(lock.sealed);
}

/** The four fields `openBlob` needs. A wrap without them is a wrap that cannot be opened. */
const SEALED_FIELDS: readonly (keyof SealedBlob)[] = ['salt', 'iv', 'tag', 'data'];

function isSealed(sealed: SealedBlob | undefined): boolean {
  const blob = sealed as Partial<SealedBlob> | null | undefined;
  return blob !== undefined && blob !== null && SEALED_FIELDS.every((field) => typeof blob[field] === 'string');
}

/** One of ours, read: locked or in the clear, and woven either way or not. */
function opened(envelope: SecretEnvelope): SecretRead {
  const woven = envelope.woven === true;
  return envelope.lock === undefined
    ? { kind: 'value', value: envelope.value ?? '', woven }
    : { kind: 'locked', envelope, woven };
}

/** The envelope this string holds, or nothing at all — a legacy secret parses as nothing. */
function parsed(raw: string): SecretEnvelope | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return isSecretEnvelope(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A secret to store in the clear, marked or not.
 *
 * <p>An unmarked value is written as the BARE STRING rather than an envelope around it. Nothing is
 * gained by wrapping the ordinary case, and everything already written stays byte-identical — which
 * is what makes this change invisible to every vault that does not use it.</p>
 */
export function plainSecret(value: string, woven = false): string {
  return woven ? JSON.stringify({ v: VERSION, woven: true, value } satisfies SecretEnvelope) : value;
}

/**
 * Lock a secret under a PIN.
 *
 * <p>Async because scrypt is: at the shipped cost it holds a thread for about a second, and the
 * extension host is the thread a person is watching.</p>
 */
export async function lockSecret(
  value: string,
  accountId: string,
  pin: string,
  woven = false,
  now: number = Date.now(),
): Promise<string> {
  const dataKey = newMasterKey();
  const lock: SecretLock = {
    wrap: await wrapWithPinAsync(dataKey, accountId, pin, now),
    sealed: await sealBlobAsync(value, dataKey.toString('base64')),
  };
  const envelope: SecretEnvelope = woven ? { v: VERSION, woven: true, lock } : { v: VERSION, lock };
  // The data key does not outlive this function in anything we control. Not a guarantee about the
  // whole process — a Buffer we zero is one copy, and Node made others — but it is the copy we own.
  dataKey.fill(0);
  return JSON.stringify(envelope);
}

/**
 * The value back, given the PIN.
 *
 * <p>Throws what the vault's own wrap layer throws on a wrong PIN, so a caller distinguishes "wrong
 * PIN" from "corrupt" exactly as it does everywhere else in this build.</p>
 */
export async function unlockSecret(
  envelope: SecretEnvelope,
  accountId: string,
  pin: string,
): Promise<string> {
  const lock = envelope.lock;
  if (lock === undefined) {
    return envelope.value ?? '';
  }
  // A locked envelope whose wrap cannot be read is CORRUPT, and saying so is the only safe answer.
  // Falling back to `envelope.value` here — which the first draft did — would hand back a value
  // that was supposed to need a PIN, for any envelope carrying both. (Review finding, accepted.)
  if (!isKeyWrap(lock.wrap)) {
    throw new Error('This secret is locked and its wrap is damaged; it cannot be opened.');
  }
  return unsealed(lock, accountId, pin);
}

/** The two steps in order: the PIN opens the data key, the data key opens the value. */
async function unsealed(lock: SecretLock, accountId: string, pin: string): Promise<string> {
  const dataKey = await unwrapWithPinAsync(lock.wrap, accountId, pin);
  try {
    const value = await openBlobAsync(lock.sealed, dataKey.toString('base64'));
    return typeof value === 'string' ? value : '';
  } finally {
    dataKey.fill(0); // a damaged value leaves no key behind either
  }
}

/** The lock of a value that `readSecret` calls locked; nothing for every other answer. */
export function lockOf(read: SecretRead): SecretLock | undefined {
  return read.kind === 'locked' ? read.envelope.lock : undefined;
}

/** The header a locked value carries — its PIN wrap, and its authenticators when it has any. */
export function headerOf(lock: SecretLock): EntryHeader {
  return Array.isArray(lock.keyWraps) && lock.keyWraps.length > 0 ? { wrap: lock.wrap, keyWraps: lock.keyWraps } : { wrap: lock.wrap };
}

/** Lock a value under an entry's key, with the header the key is held under (#290). Opens with the entry's PIN too. */
export async function lockWithEntryKey(value: string, key: EntryKey, woven = false): Promise<string> {
  const passphrase = key.text(); // taken before the slow part: a key forgotten meanwhile must not seal under zeroes
  const lock: SecretLock = { wrap: key.header.wrap, sealed: await sealBlobAsync(value, passphrase), ...authenticatorsPart(key.header.keyWraps) };
  return JSON.stringify(woven ? { v: VERSION, woven: true, lock } : { v: VERSION, lock });
}

/** The value back, given the entry's key — or nothing for a value under any other key. */
export async function unlockWithEntryKey(envelope: SecretEnvelope, key: EntryKey): Promise<string | undefined> {
  const lock = envelope.lock;
  if (lock === undefined || !key.opens(lock.wrap)) {
    return undefined;
  }
  const value = await openBlobAsync(lock.sealed, key.text());
  key.mustBeHeld(); // locked again while it opened: what was asked for before the lock is not handed out after it
  return typeof value === 'string' ? value : '';
}

/**
 * The same stored value with other authenticators, or with none. Only `keyWraps` changes: the PIN wrap and the
 * ciphertext it opens stay together, so this can never make a value that its PIN does not open. Anything that is
 * not a whole locked value is given back as it is.
 */
export function withKeyWraps(raw: StoredSecret, keyWraps: readonly unknown[] | undefined): StoredSecret {
  const read = readSecret(raw);
  const lock = lockOf(read);
  if (lock === undefined || (lock.keyWraps === undefined && keyWraps === undefined)) {
    return raw;
  }
  return stored(JSON.stringify({ v: VERSION, ...wovenPart(read), lock: { wrap: lock.wrap, sealed: lock.sealed, ...authenticatorsPart(keyWraps) } }));
}

function wovenPart(read: SecretRead): Pick<SecretEnvelope, 'woven'> {
  return 'woven' in read && read.woven ? { woven: true } : {};
}

function authenticatorsPart(keyWraps: readonly unknown[] | undefined): Pick<SecretLock, 'keyWraps'> {
  return keyWraps === undefined || keyWraps.length === 0 ? {} : { keyWraps };
}

/** Whether what is stored needs a PIN before anything can be done with it. */
export function isLockedSecret(raw: StoredSecret | undefined): boolean {
  return readSecret(raw).kind === 'locked';
}

/**
 * Whether TEXT — a value an opener already handed out, not a stored form — is still a sealed envelope.
 * The defence-in-depth check of a sink that writes text where no envelope may go (`sshExecAuth`: an
 * askpass password, a key file), whatever opener a future caller passes. The same parse `readSecret`
 * makes: only `locked` is sealed — plain text, a woven-plain envelope and a damaged one are not.
 */
export function isSealedText(text: string): boolean {
  return readSecret(stored(text)).kind === 'locked';
}

/** Whether what is stored is one of ours and damaged — a state a caller must not write over. */
export function isCorruptSecret(raw: StoredSecret | undefined): boolean {
  return readSecret(raw).kind === 'corrupt';
}

/**
 * Whether a slot holds nothing at all — absent, or the empty string, which every keychain write already
 * treats as nothing (`putSecret` deletes on empty). Asked of a stored form without reading it as text.
 */
export function isEmptySecret(raw: StoredSecret | undefined): boolean {
  const text = carried(raw);
  // `typeof`, not `=== undefined`: a kept field read back from a damaged or older history record can be
  // `null` (`readHistory` checks the list's shape, not each field) — nothing, not a crash (PR #178).
  return typeof text !== 'string' || text.length === 0;
}

/** Whether what is stored is a woven pair — true whether or not it is also locked. */
export function isWovenSecret(raw: StoredSecret | undefined): boolean {
  const read = readSecret(raw);
  return (read.kind === 'value' || read.kind === 'locked') && read.woven;
}
