import * as crypto from 'node:crypto';
import { PLATFORM, entryPrfInput, isCredentialId } from './entryKey';
import { whenAllForgotten } from './pinSession';
import { Ceremony, CeremonyWords, PrfResult, WebAuthnError, runCeremony } from './webauthnPrf';
import { CURRENT_RP_ID } from './webauthnRp';

/**
 * The browser ceremony for the authenticators of PIN-protected ENTRIES (#290), over the vault's loopback page.
 *
 * <p>Three things keep it apart from the vault's own. The credentials have a user handle of their own: a key holds one
 * credential per site and handle, so under the vault's handle a registration would replace the credential that opens the
 * vault. The PRF input is computed from the account (`entryPrfInput`) and never read from a stored value, so no entry can
 * make the authenticator release the vault's secret. And the site is always `CURRENT_RP_ID`, whatever a stored item says.</p>
 */

/** *This computer (Windows Hello)*, or a security key that is plugged in or held to the reader. */
export type AuthenticatorKind = typeof PLATFORM | 'cross-platform';

export interface EntryCeremony {
  readonly accountId: string;
  /** Whose credential it is, for the browser's own list of them. */
  readonly email: string;
  readonly kind: AuthenticatorKind;
  /** What the touch does, in one sentence, on the browser page. */
  readonly what: string;
}

/** Make a new credential. `exclude`: the ones this account has already; the authenticator that holds one refuses (`AlreadyRegistered`). */
export function registerForEntries(ceremony: EntryCeremony, exclude: readonly string[]): Promise<PrfResult> {
  return checked(untilLock({ ...common(ceremony), op: 'register', prfSalt: prfInput(ceremony), saltsByCredential: {}, exclude: exclude.filter(isCredentialId) }), isCredentialId);
}

/** Ask for one of these credentials. */
export function askForEntries(ceremony: EntryCeremony, credentialIds: readonly string[]): Promise<PrfResult> {
  const asked = credentialIds.filter(isCredentialId);
  const saltsByCredential = Object.fromEntries(asked.map((id) => [id, prfInput(ceremony)]));
  return checked(untilLock({ ...common(ceremony), op: 'authenticate', prfSalt: '', saltsByCredential, exclude: [] }), (id) => asked.includes(id));
}

const LOCKED = 'The vaults were locked, or an account was removed, so this step ended. Nothing has been changed. Start again from VS Code.';

/** A lock or a sign-out ends the browser step at once: its answer would be refused, so nobody is asked for a touch. */
async function untilLock(ceremony: Ceremony): Promise<PrfResult> {
  const lock = new AbortController();
  const listening = whenAllForgotten(() => lock.abort(new WebAuthnError(LOCKED, true)));
  try {
    return await runCeremony(ceremony, lock.signal);
  } finally {
    listening.dispose();
  }
}

/** Work with a released secret, which is zeroed when the work is over, however that ends. The one way a caller may touch it. */
export async function withReleased<T>(released: PrfResult, use: (released: PrfResult) => Promise<T>): Promise<T> {
  try {
    return await use(released);
  } finally {
    released.secret.fill(0);
  }
}

function common(ceremony: EntryCeremony): Pick<Ceremony, 'userLabel' | 'userHandle' | 'rpId' | 'attachment' | 'hints' | 'words'> {
  return {
    userLabel: `${ceremony.email} — protected entries`,
    userHandle: entryUserHandle(ceremony.accountId),
    rpId: CURRENT_RP_ID,
    attachment: ceremony.kind,
    hints: [ceremony.kind === PLATFORM ? 'client-device' : 'security-key'],
    words: wordsOf(ceremony),
  };
}

function entryUserHandle(accountId: string): Buffer {
  return crypto.createHash('sha256').update(`creds-for-devs/entry-user:${accountId}`).digest();
}

function prfInput({ accountId }: EntryCeremony): string {
  return entryPrfInput(accountId).toString('base64');
}

/** The answer comes from a page in a browser: an id that is none, or that was not asked for, is no answer. */
async function checked(running: Promise<PrfResult>, wanted: (id: string) => boolean): Promise<PrfResult> {
  const result = await running;
  if (!isCredentialId(result.credentialId) || !wanted(result.credentialId)) {
    result.secret.fill(0);
    throw new WebAuthnError('The browser answered for another key. Nothing has been changed.');
  }
  return result;
}

function wordsOf({ kind, what }: EntryCeremony): CeremonyWords {
  const { page, progress, registers, noPrf } = KIND_WORDS[kind];
  return {
    page,
    progress,
    first: `${what} First touch of two: it registers ${registers}.`,
    second: `${what} Second touch of two: it makes the key for your entries.`,
    touch: what,
    noPrf,
    explain: (error, name) => (error === noPrf ? noPrf : refusal(error, name)),
    timedOut: 'Nobody answered in the browser for 2 minutes.',
    cancelled: 'The browser step was cancelled.',
  };
}

const KIND_WORDS: Readonly<Record<AuthenticatorKind, { readonly page: string; readonly progress: string; readonly registers: string; readonly noPrf: string }>> = {
  [PLATFORM]: {
    page: 'CredsForDevs — Windows Hello',
    progress: 'Answer Windows Hello in the browser…',
    registers: 'this computer',
    noPrf: 'Windows Hello did not give a key to this browser. It needs Chrome or Edge and an up-to-date Windows. Nothing has been changed.',
  },
  'cross-platform': {
    page: 'CredsForDevs — security key',
    progress: 'Touch your security key in the browser…',
    registers: 'the key',
    noPrf: 'This security key did not give a key back. It needs Chrome or Edge, and a FIDO2 key with hmac-secret (YubiKey 5 and newer). Nothing has been changed.',
  },
};

/** A browser reports a cancel, a timeout and an unknown credential with one name, on purpose. So the sentence names all three. */
function refusal(error: string, name: string | undefined): string {
  return name === 'NotAllowedError'
    ? 'The browser step was cancelled, ran out of time, or this key is not known there any more. The browser does not say which.'
    : `The browser answered: ${error}`;
}
