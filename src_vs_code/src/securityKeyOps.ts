import {
  KeyWrap,
  LoginKeyBinding,
  isKeyWrap,
  recoveryWrap,
  removeWrap,
  upsertWrap,
  webauthnWraps,
  wrapWithPrf,
  wrapWithRecoveryCode,
} from './keyWrap';
import { readVaultWraps, resignEnvelopeWraps } from './cryptoUtils';
import { rekeyUnderPin } from './vaultRekey';
import { isBoundVault } from './devLoginKeyOps';
import type { VaultKey } from './vaultKeys';
import { StoredAccount } from './types';

/**
 * The re-wrap / re-key arithmetic behind Add/Remove Security Key (audit 2026-08-25, A1).
 *
 * <p>Extracted from the two `activate()` handlers, which now only hold the conversation
 * (transport lookup, WebAuthn ceremony, prompts, toasts) — everything that DECIDES what the
 * next envelope contains lives here, free of `vscode`, so the four regimes are unit tests:
 * add-to-wrapped (one more slot around the same master), add-to-legacy (upgrade to a fresh
 * master under PIN + key), remove-last-key (full re-key under the PIN, so the removed key —
 * and every stale backup holding its wrap — stops opening future versions), and
 * remove-one-of-many (drop the slot and re-sign; copies already made stay openable until a
 * re-key, and the caller says so out loud).</p>
 *
 * <p>The recovery-code slot ({@link envelopeWithRecoveryCode}) rides the same two regimes as
 * adding a key, and for the same reasons — which is why the legacy-upgrade half is one
 * function both call rather than two that drift.</p>
 */

/** What a WebAuthn registration ceremony produced, as the wrap needs it. */
export interface RegisteredPrf {
  credentialId: string;
  prfSalt: string;
  secret: Buffer;
}

/** Why an envelope could not be produced; the caller turns these into its own messages. */
export type SecurityKeyRefusal =
  | 'pin-required'
  | 'not-wrapped'
  /**
   * The vault is sealed to the organisation's login key and this operation would have written a
   * wrap that is not.
   *
   * <p>Two shapes reach here. A printed recovery code is refused outright for a developer: it opens
   * the file with no PIN and no server, which is the door the binding exists to close. And any wrap
   * this build cannot bind — because the login key is not in hand — is refused rather than written
   * unbound, since an unbound wrap on a bound vault is a way in that ignores the whole feature.</p>
   */
  | 'server-bound';

export interface NextEnvelope {
  content: string;
  /** True when the payload was re-encrypted under a FRESH master key. */
  rekeyed: boolean;
  /**
   * A registered recovery code did not survive the rotation — see `RekeyResult`. Always
   * false where nothing was rotated, so a caller may report it unconditionally.
   */
  recoveryCodeRetired: boolean;
}

/**
 * `unknown` rather than the union, because the removal paths answer
 * `string | SecurityKeyRefusal` — a refusal IS a string, so a narrower signature would
 * force every one of those callers to cast before asking the question this exists to answer.
 */
export function isSecurityKeyRefusal(value: unknown): value is SecurityKeyRefusal {
  return value === 'pin-required' || value === 'not-wrapped' || value === 'server-bound';
}

export interface EnvelopeArgs {
  /** The vault file as read from the transport. */
  raw: string;
  /** The unlocked key that proved we may rewrite this vault. */
  key: VaultKey;
  account: StoredAccount;
  /** The account's stored sync PIN, when there is one. */
  storedPin: string | undefined;
  now: number;
  /** Plaintext shares riding the envelope on the folder transport; undefined on the server. */
  pendingShares: unknown[] | undefined;
  /** `vaultKeys.decrypt` — needed only when the payload must be re-encrypted. */
  decrypt: (raw: string, key: VaultKey) => Promise<unknown>;
  /**
   * The organisation's login key, when this vault belongs to a corporate developer and this window
   * currently holds it. Absent on every personal deployment, and on a corporate one that could not
   * reach its server — which is why the operations below refuse instead of assuming.
   */
  binding?: LoginKeyBinding;
}

/**
 * The next envelope after ADDING one security-key wrap.
 *
 * <p>A wrapped vault gains a slot around the SAME master key and is re-signed; a legacy
 * (v1) key forces the upgrade path — new master, payload re-encrypted, PIN wrap plus the
 * new key wrap — and that path needs the PIN, because without it the vault would open by
 * security key alone and a lost key would lock the vault forever.</p>
 */
export async function envelopeWithAddedKey(
  args: EnvelopeArgs,
  prf: RegisteredPrf,
  label: string,
): Promise<NextEnvelope | SecurityKeyRefusal> {
  return envelopeWithAddedWrap(args, (master, now, binding) =>
    wrapWithPrf(master, prf.credentialId, prf.prfSalt, prf.secret, label.trim(), now, undefined, binding),
  );
}

/**
 * The next envelope after setting (or REPLACING) the printed recovery code's slot.
 *
 * <p>Same two regimes as adding a key, deliberately: a wrapped vault gains one more opener
 * around the same master, and a legacy vault takes the upgrade — which needs the PIN, so a
 * vault can never end up openable by a piece of paper alone. The slot's id is constant, so
 * `upsertWrap` replaces it and a regenerated code retires its predecessor without any
 * separate revocation step.</p>
 */
export async function envelopeWithRecoveryCode(
  args: EnvelopeArgs,
  secret: Buffer,
): Promise<NextEnvelope | SecurityKeyRefusal> {
  // Never bindable: the code is paper, and paper cannot carry a server key. On a bound vault this
  // refuses, which is the epic's decision — a printed code is the same door by another name.
  return envelopeWithAddedWrap(args, (master, now) => wrapWithRecoveryCode(master, secret, now), false);
}

/**
 * Add one wrap of any kind: around the existing master when the vault is already wrapped,
 * or through the v1 upgrade when it is not.
 *
 * <p>One function rather than one per kind, because the halves are identical apart from the
 * wrap being built — and the legacy branch is the half where a divergence would be a silent
 * lockout rather than a compile error.</p>
 */
async function envelopeWithAddedWrap(
  args: EnvelopeArgs,
  build: (master: Buffer, now: number, binding: LoginKeyBinding | undefined) => KeyWrap,
  /** Whether the wrap this call adds can be bound at all — a printed code never can. */
  bindable = true,
): Promise<NextEnvelope | SecurityKeyRefusal> {
  const { raw, key, account, storedPin, now } = args;
  if (key.version === 2) {
    return addAroundTheSameMaster({ ...args, key }, build, bindable);
  }
  // Upgrade v1 → wrapped: new master key, payload re-encrypted, two wraps. A v1 file holds
  // no wraps at all, so this rotation has nothing it could fail to carry.
  if (storedPin === undefined) {
    return 'pin-required';
  }
  const rotated = await rekeyUnderPin({
    payload: await args.decrypt(raw, key),
    account,
    pin: storedPin,
    now,
    pendingShares: args.pendingShares,
    previousWraps: [],
    binding: args.binding,
    extraWraps: (master, at) => [build(master, at, bindable ? args.binding : undefined)],
  });
  return { content: rotated.content, rekeyed: true, recoveryCodeRetired: rotated.recoveryCodeRetired };
}

/**
 * The wrapped-vault branch: one more wrap around the SAME master key.
 *
 * <p>A bound vault may only gain wraps that are bound too. A security key registered without the
 * login key would open the file offline for anybody holding it — the exact door this feature closes
 * — and a printed recovery code cannot be bound at all, so a developer does not get one.</p>
 */
function addAroundTheSameMaster(
  args: EnvelopeArgs & { key: { version: 2; masterKey: Buffer } },
  build: (master: Buffer, now: number, binding: LoginKeyBinding | undefined) => KeyWrap,
  bindable: boolean,
): NextEnvelope | SecurityKeyRefusal {
  const { raw, key, now } = args;
  const existing = readVaultWraps(raw).filter(isKeyWrap);
  const binding = bindable ? args.binding : undefined;
  if (isBoundVault(existing) && binding === undefined) {
    return 'server-bound';
  }
  const wraps = upsertWrap(existing, build(key.masterKey, now, binding));
  return {
    content: resignEnvelopeWraps(raw, wraps, key.masterKey),
    rekeyed: false,
    recoveryCodeRetired: false,
  };
}

/** The wraps currently on a vault file, typed. */
/**
 * Re-register a key under the current RP ID (security-tail item 1): the new wrap goes IN and
 * the legacy wrap of the credential that just unlocked comes OUT, in one envelope — so there is
 * no written state with neither, and the PIN wrap is never touched. A v1 vault has no wraps to
 * migrate; `envelopeWithAddedKey` is the upgrade path there.
 */
export function envelopeWithMigratedKey(
  args: EnvelopeArgs,
  legacyCredentialId: string,
  prf: RegisteredPrf,
  label: string | undefined,
): NextEnvelope | SecurityKeyRefusal {
  const { raw, key, now } = args;
  if (key.version !== 2) {
    return 'not-wrapped';
  }
  const existing = vaultKeyWraps(raw);
  if (isBoundVault(existing) && args.binding === undefined) {
    return 'server-bound';
  }
  const added = upsertWrap(
    existing,
    wrapWithPrf(key.masterKey, prf.credentialId, prf.prfSalt, prf.secret, label, now, undefined, args.binding),
  );
  const wraps = removeWrap(added, 'webauthn', legacyCredentialId);
  return { content: resignEnvelopeWraps(raw, wraps, key.masterKey), rekeyed: false, recoveryCodeRetired: false };
}

export function vaultKeyWraps(raw: string): KeyWrap[] {
  return readVaultWraps(raw).filter(isKeyWrap);
}

/** Whether this vault currently has a printed recovery code registered. */
export function hasRecoveryCode(raw: string): boolean {
  return recoveryWrap(vaultKeyWraps(raw)) !== undefined;
}

/**
 * The next envelope after REMOVING the recovery-code slot.
 *
 * <p>No re-key branch, and that is a decision rather than an omission: re-keying needs every
 * remaining opener present to be re-wrapped, and the security keys are not. So a printed code
 * removed here stops opening FUTURE versions of the vault while a copy already on disk stays
 * openable by it — exactly what removing one of several security keys does, and the caller
 * says so in the same words.</p>
 */
export function envelopeWithoutRecoveryCode(
  raw: string,
  key: VaultKey,
): string | SecurityKeyRefusal {
  if (key.version !== 2) {
    return 'not-wrapped';
  }
  return resignEnvelopeWraps(raw, removeWrap(vaultKeyWraps(raw), 'recovery', 'recovery'), key.masterKey);
}

/**
 * Whether removing this wrap will re-key the whole vault (last security key gone, PIN
 * present) — the caller words its unlock prompt and failure message by this.
 */
export function removalWouldRekey(
  wraps: readonly KeyWrap[],
  wrapId: string,
  storedPin: string | undefined,
): boolean {
  return webauthnWraps(removeWrap(wraps, 'webauthn', wrapId)).length === 0 && storedPin !== undefined;
}

/**
 * The next envelope after REMOVING one security-key wrap.
 *
 * <p>Last key + a stored PIN → full re-key: fresh master, payload re-encrypted, single PIN
 * wrap — the removed key (and any stale backup still holding its wrap) can no longer decrypt
 * future versions. Otherwise the slot is dropped and the envelope re-signed around the SAME
 * master — which requires the unlocked key to be a wrapped one.</p>
 */
export async function envelopeWithRemovedKey(
  args: EnvelopeArgs,
  wrapId: string,
): Promise<NextEnvelope | SecurityKeyRefusal> {
  const { raw, key, account, storedPin, now } = args;
  // One parse, one removal, one verdict — the same one `removalWouldRekey` answers for the
  // caller's wording, so the message and the branch can never disagree about what happened.
  const existing = vaultKeyWraps(raw);
  const remaining = removeWrap(existing, 'webauthn', wrapId);

  if (webauthnWraps(remaining).length === 0 && storedPin !== undefined) {
    // A rotation carries the PIN and nothing else: the removed key must not survive it, and a
    // registered recovery code CANNOT survive it — re-wrapping the fresh master under that code
    // would need the code, which is on paper and nowhere else. `previousWraps` is what makes
    // the loss reportable instead of silent.
    const rotated = await rekeyUnderPin({
      payload: await args.decrypt(raw, key),
      account,
      pin: storedPin,
      now,
      pendingShares: args.pendingShares,
      previousWraps: existing,
      binding: args.binding,
    });
    return {
      content: rotated.content,
      rekeyed: true,
      recoveryCodeRetired: rotated.recoveryCodeRetired,
    };
  }

  // Other keys remain (re-keying would need each of them present to re-wrap): drop this
  // wrap and re-sign. Copies already made stay openable by the removed key until a re-key.
  if (key.version !== 2) {
    return 'not-wrapped';
  }
  return {
    content: resignEnvelopeWraps(raw, remaining, key.masterKey),
    rekeyed: false,
    recoveryCodeRetired: false,
  };
}
