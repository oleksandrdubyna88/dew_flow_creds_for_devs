import * as vscode from 'vscode';
import { LockArrivedError, Ticket } from './sharedLock';
import { accountHash } from './keyPassing';
import { Attempt, UnlockOptions, VaultLock } from './vaultLock';
import { isBoundVault } from './devLoginKeyOps';
import {
  BackupError,
  decryptJsonAsync,
  decryptJsonWithMasterKey,
  encryptJsonWrapped,
  readVaultVersion,
  readVaultWraps,
  requireIntactEnvelope,
  verifyEnvelopeMac,
} from './cryptoUtils';
import {
  KeyWrap,
  prfSaltsByCredential,
  recoveryWrap,
  wrapForCredential,
  LoginKeyBinding,
  isKeyWrap,
  unwrapWithPinAsync,
  unwrapWithPrf,
  unwrapWithRecoveryCode,
  wrapPinVaultAsync,
  AssertionStep,
  keyAssertionPlan,
} from './keyWrap';
import {
  RecoveryCodeError,
  describeRecoveryCodeInput,
  isRecoveryCodeError,
  parseRecoveryCode,
} from './recoveryCode';
import { PrfResult, WebAuthnError, authenticateSecurityKey } from './webauthnPrf';
import { isLegacyKeyWrap } from './webauthnRp';
import { pinValidator } from './pinInput';
import { StoredAccount } from './types';
import { unlockPlan } from './unlockPlan';
import { detachVaultKey, wipeVaultKey } from './vaultKeyLifetime';

/**
 * Owns "how do we open this account's vault": the per-account PIN, the
 * registered security keys, and the in-memory master key cache.
 *
 * Unlock order for a v2 vault: cached master key → the PIN wrap (using the
 * PIN saved for this machine) → a security key (native touch prompt). The
 * master key is cached for the window's lifetime so background sync never
 * asks for a touch again; nothing key-derived is ever written to disk.
 */

const LEGACY_PIN_KEY = 'credSshManager.syncPin';

function pinKey(accountId: string): string {
  return `credSshManager.syncPin.${accountId}`;
}

export type VaultKey =
  // v1 is READ-ONLY now: it decrypts a legacy PIN-only file, and carries the PIN so the
  // next write can upgrade it to v3. No v1 envelope is ever written again.
  | { version: 1; passphrase: string; pin: string }
  | { version: 2; masterKey: Buffer; wraps: KeyWrap[] };

// Wiping a key, and handing one out without aliasing the cached Buffer, live in a pure
// vscode-free module so the anti-aliasing rule is a unit test — see vaultKeyLifetime.ts.
const wipe = wipeVaultKey;

/** The credential that answered and the wrap it opens. */
interface KeyAnswer {
  readonly result: PrfResult;
  readonly used: KeyWrap;
}

/** One `get` under one RP ID; a WebAuthn refusal is returned, anything else thrown. */
async function assertUnder(email: string, wraps: readonly KeyWrap[], step: AssertionStep): Promise<KeyAnswer | WebAuthnError> {
  try {
    const result = await authenticateSecurityKey(email, step.salts, step.rpId);
    const used = wrapForCredential(wraps, result.credentialId);
    if (used === undefined) {
      // A leftover registration that never reached the vault. Unwrapping any OTHER
      // wrap with its secret can only fail; say what is wrong instead.
      throw new BackupError(
        'corrupted',
        'The security key answered with a credential this vault does not hold. ' +
          'Remove unused resident credentials from the key (ykman fido credentials list / delete) or re-register it.',
      );
    }
    return { result, used };
  } catch (error) {
    if (error instanceof WebAuthnError) {
      return error;
    }
    throw error;
  }
}

export class VaultKeys extends VaultLock {
  /**
   * Told when a legacy (bare-`localhost`) credential opened a vault, so the host can offer the
   * re-registration — after the caller's own work, never inside it (security-tail item 1).
   */
  onLegacyKeyUsed?: (account: StoredAccount, wrap: KeyWrap) => void;

  private readonly cache = new Map<string, VaultKey>();

  protected wipeKeys(): void {
    this.clearCache();
  }

  /** Accounts whose vault this window has bound to an organisation, or read as bound: the cached wraps may be older, and an old copy lifts nothing. */
  private readonly boundHere = new Set<string>();

  protected passable(account: string): Buffer | undefined {
    for (const [accountId, key] of this.cache) {
      if (accountHash(accountId) === account) {
        return this.boundHere.has(accountId) ? undefined : unboundKey(key);
      }
    }
    return undefined;
  }

  /** The key another window passes on, when it opens this very file and the file's signature says so. */
  private async passedKey(account: StoredAccount, wraps: readonly KeyWrap[], vaultContent: string): Promise<Buffer | undefined> {
    if (isBoundVault(wraps)) {
      return undefined;
    }
    return this.passing.ask(account.accountId, (key) => verifyEnvelopeMac(vaultContent, key) === 'ok');
  }

  /**
   * Where a bound vault's server key comes from — set once at activation for a corporate
   * deployment, never present on a personal one.
   *
   * <p>A settable hook rather than a constructor argument, for the reason `SyncManager` gives about
   * its own resolvers: this is wired after the transports exist, and threading it through the
   * constructor would make every test that builds a `VaultKeys` declare a concept it does not
   * use.</p>
   */
  loginKeys: { resolve: (account: StoredAccount) => Promise<LoginKeyBinding | undefined> } | undefined;

  /** The last standing sentence shown per account, so a refusal is said once rather than per cycle. */
  private readonly saidStanding = new Map<string, string>();

  /**
   * Why this account may not be opened right now — deactivated, or offline past its lease — or empty
   * when it may. Set on a corporate deployment only; absent everywhere else.
   *
   * <p>Asked at the TOP of the unlock, before any secret is read or any prompt is shown. The plan
   * round's finding: refusing only the silent path would have left a person free to type their PIN
   * and carry on, which is not a lease, and would have left an already-open session running.</p>
   */
  standingOf: ((account: StoredAccount) => string) | undefined;

  /**
   * The login key this vault's wraps need, or nothing when they need none.
   *
   * <p>Asked only when a wrap actually says it is bound: a personal vault must not cost a network
   * round trip to open, and an ordinary member's must not either. When a bound vault's key cannot be
   * had, the unwrap itself refuses with `server-key-required` — the pre-decryption guard in
   * `keyWrap.ts` — so a missing server never reaches the person as a wrong PIN.</p>
   */
  async loginKeyFor(
    account: StoredAccount,
    wraps: readonly KeyWrap[],
  ): Promise<LoginKeyBinding | undefined> {
    if (!isBoundVault(wraps)) {
      return undefined;
    }
    // The FINGERPRINT travels with the key, not just the bytes: `requireBinding` compares it against
    // what the wrap was sealed to, so a server whose key has moved on is reported as that rather than
    // as a wrong PIN. Returning bytes alone is what left that comparison without a caller.
    return this.loginKeys?.resolve(account);
  }

  clearCache(accountId?: string): void {
    if (accountId === undefined) {
      for (const key of this.cache.values()) {
        wipe(key);
      }
      this.cache.clear();
    } else {
      const key = this.cache.get(accountId);
      if (key !== undefined) {
        wipe(key);
      }
      this.cache.delete(accountId);
    }
  }

  // ---------- PIN storage ----------

  /** This account's PIN, falling back to the legacy machine-wide one. */
  // eslint-disable-next-line complexity
  async storedPin(account: StoredAccount): Promise<string | undefined> {
    const own = await this.secrets.get(pinKey(account.accountId));
    if (own !== undefined && own.length > 0) {
      return own;
    }
    const legacy = await this.secrets.get(LEGACY_PIN_KEY);
    return legacy !== undefined && legacy.length > 0 ? legacy : undefined;
  }

  async savePin(account: StoredAccount, pin: string): Promise<void> {
    await this.secrets.store(pinKey(account.accountId), pin);
    this.clearCache(account.accountId);
  }

  /** The PIN a person typed during an unlock. A lock or a deactivation that comes while it is stored wins: the PIN goes again. */
  private async savePinUnder(account: StoredAccount, pin: string, ticket: Ticket): Promise<void> {
    await this.secrets.store(pinKey(account.accountId), pin); // not `savePin`, which forgets the key this PIN has just opened
    try {
      this.requireStillAllowed(account, ticket);
    } catch (error) {
      await this.secrets.delete(pinKey(account.accountId));
      throw error;
    }
  }

  /**
   * Ask for the printed recovery code. Never stored anywhere — unlike the PIN, which is
   * kept for this machine, a code that lives on disk is a code that stopped being an
   * offline factor.
   */
  private async promptRecoveryCode(account: StoredAccount): Promise<string | undefined> {
    return vscode.window.showInputBox({
      title: `Unlock ${account.email} with the recovery code`,
      prompt: 'The printed code — RC1-XXXXX-…  Dashes, spaces and case do not matter.',
      ignoreFocusOut: true,
      validateInput: describeRecoveryCodeInput,
    });
  }

  /**
   * Open a vault with the printed recovery code.
   *
   * <p>Deliberately outside `unlock`'s cascade: in the case this exists for, the vault
   * still HAS a PIN wrap and key wraps — their holder simply no longer has the PIN or the
   * key — so no automatic path would ever reach the code. It goes through `remember`, so
   * the caller's follow-up "set a new PIN" finds the master key already cached and needs
   * no second gesture.</p>
   *
   * <p>It asks for the code itself, after the ticket is taken: a lock while the box is open wins, as on every other road (#464).</p>
   */
  async unlockWithRecoveryCode(account: StoredAccount, vaultContent: string): Promise<VaultKey | RecoveryCodeError | 'no-recovery-code' | 'refused' | 'cancelled'> {
    // As every other road: an account the organisation deactivated is not opened by its paper code either. The sentence is shown there.
    if (this.refusedByStanding(account, true)) {
      return 'refused';
    }
    const ticket = this.shared.ticket(true);
    const typed = await this.promptRecoveryCode(account);
    return typed === undefined ? 'cancelled' : this.openWithCode(account, vaultContent, typed, ticket);
  }

  private openWithCode(account: StoredAccount, vaultContent: string, typed: string, ticket: Ticket): VaultKey | RecoveryCodeError | 'no-recovery-code' {
    const parsed = parseRecoveryCode(typed);
    if (isRecoveryCodeError(parsed)) {
      return parsed;
    }
    const wraps = readVaultWraps(vaultContent).filter(isKeyWrap);
    const wrap = recoveryWrap(wraps);
    if (wrap === undefined) {
      return 'no-recovery-code';
    }
    const key = this.remember(account, unwrapWithRecoveryCode(wrap, parsed.secret), wraps, vaultContent, { ticket, keeps: true });
    this.openOrWipe(() => this.forgetOpened(account, key), { ticket, opens: 'all', keeps: true });
    return key;
  }

  /** Ask for the PIN (used when none is stored, or to re-enter it). */
  async promptPin(account: StoredAccount, purpose: string): Promise<string | undefined> {
    return vscode.window.showInputBox({
      title: `${purpose} — ${account.email}`,
      prompt: "This account's vault PIN (same on every machine for this account)",
      password: true,
      ignoreFocusOut: true,
      // An EXISTING PIN typed back: refusals catch typos, but no strength advice —
      // there is nothing the typist can do about it from this box.
      validateInput: pinValidator('entering'),
    });
  }

  // ---------- unlock ----------

  /**
   * The key material for this account's vault. `vaultContent` is the stored
   * vault (undefined when nothing exists yet — then a PIN-only v1 key is
   * produced, and registering a security key later upgrades it to v2).
   * Returns undefined when the vault cannot be opened without more input
   * than `interactive` allows.
   */
  async unlock(
    account: StoredAccount,
    vaultContent: string | undefined,
    options: UnlockOptions,
  ): Promise<VaultKey | undefined> {
    const ticket = this.shared.ticket(options.interactive);
    const attempt: Attempt = { ticket, opens: 'nothing', keeps: options.ownVault === true };
    try {
      const key = await this.unlockInner(account, vaultContent, options, attempt);
      if (key !== undefined) {
        this.noteOpened(() => this.forgetOpened(account, key), options, attempt);
      }
      return key;
    } catch (error) {
      return this.lockWon(error, options.interactive);
    }
  }

  /** The unlock lost at its last step: neither the caller's copy nor the cached key stays. */
  private forgetOpened(account: StoredAccount, key: VaultKey): void {
    wipe(key);
    this.clearCache(account.accountId);
  }

  /**
   * Whether this account's corporate standing forbids opening it — and, when it does, the two things
   * that must happen besides refusing.
   *
   * <p><b>It evicts.</b> Checking at unlock alone would leave a session that was opened while the
   * lease was valid running for as long as the window stayed open: the cached master key answers
   * every later read without passing here again. Clearing it means the next read has to come back
   * through this gate, which is the only way a lease that expires while somebody works actually
   * bites.</p>
   *
   * <p><b>It says so once.</b> Per account and per reason, whether or not a person is watching —
   * a background cycle that silently stops would leave somebody wondering why their vault went quiet,
   * and repeating it every cycle would be its own kind of noise. A person who asks (an interactive unlock,
   * a manual Sync Now) hears it again.</p>
   */
  private refusedByStanding(account: StoredAccount, always: boolean): boolean {
    const standing = this.standingOf?.(account) ?? '';
    if (standing === '') {
      this.saidStanding.delete(account.accountId);
      return false;
    }
    this.clearCache(account.accountId);
    this.sayStandingOnce(account.accountId, standing, always);
    return true;
  }

  /** Per account and per reason: said when it changes, and not again until it does — except to a person who asked (`always`). */
  private sayStandingOnce(accountId: string, standing: string, always: boolean): void {
    if (!always && this.saidStanding.get(accountId) === standing) {
      return;
    }
    this.saidStanding.set(accountId, standing);
    void vscode.window.showWarningMessage(standing);
  }

  /**
   * A person opened the lock where there is nothing to check: no account of the window syncs, so there is no
   * vault, no wrap and no key (`noVaultUnlock.ts` decides when). The same bookkeeping as an interactive unlock,
   * and the same `onDidUnlock`, so a bridge that the lock closed comes back (NV10); no key is made or cached.
   */
  unlockWithNothingToCheck(): void {
    this.shared.opened(this.shared.ticket(true), false); // this window alone: nobody proved anything
  }

  /**
   * Whether this window has no vault at all that a person could be checked against: no account has one, and every sync location could be
   * read (`noVaultUnlock.ts`). Asked while locked. Not wired is no.
   */
  noVaultAnywhere: ((account: StoredAccount) => Promise<boolean>) | undefined;

  private async mayAskPin(account: StoredAccount, vaultContent: string | undefined): Promise<boolean> {
    return vaultContent !== undefined || this.nothingToCheck(account);
  }

  private async nothingToCheck(account: StoredAccount): Promise<boolean> {
    return (await this.noVaultAnywhere?.(account)) === true;
  }

  /**
   * The key of a file that only a PIN opens, or of no file yet, for a LOCKED window (#464). Such a key is made from whatever was typed, so
   * the PIN is tried on the file first; with no file a PIN is asked only where there is nothing to check anywhere.
   */
  private async checkedPinKey(account: StoredAccount, vaultContent: string | undefined, attempt: Attempt): Promise<VaultKey | undefined> {
    if (!(await this.mayAskPin(account, vaultContent))) {
      return undefined;
    }
    const key = pinOnlyKey(account, await this.promptPin(account, 'Unlock vault'));
    return key !== undefined && (await this.fits(account, vaultContent, key, attempt)) ? key : undefined;
  }

  /** Throws for a wrong PIN. With no file it looks again: a vault can appear while the PIN is typed. */
  private async fits(account: StoredAccount, vaultContent: string | undefined, key: VaultKey, attempt: Attempt): Promise<boolean> {
    if (vaultContent === undefined) {
      attempt.opens = 'here';
      return this.nothingToCheck(account);
    }
    await this.decrypt(vaultContent, key);
    attempt.opens = 'all';
    return true;
  }

  // eslint-disable-next-line complexity, max-lines-per-function
  private async unlockInner(
    account: StoredAccount,
    vaultContent: string | undefined,
    options: UnlockOptions,
    attempt: Attempt,
  ): Promise<VaultKey | undefined> {
    const { ticket } = attempt;
    // The corporate standing comes first: an account an administrator deactivated, or one whose
    // offline lease has run out, is not opened by ANY route — including a person typing their PIN.
    // Nothing is deleted, and one successful sync restores it; the sentence says so.
    if (this.refusedByStanding(account, options.interactive)) {
      return undefined;
    }

    // While locked, only a caller that can ASK is allowed through. Background sync
    // cannot ask, so it is refused rather than quietly reopening what the user just shut.
    if (!options.interactive && !this.lockState.allowsSilentUnlock()) {
      return undefined;
    }

    const version = vaultContent === undefined ? 1 : safeVersion(vaultContent);

    if (version === 1) {
      // A v1 vault has no security-key wrap to touch, so presence means typing the PIN.
      return this.lockState.requiresPresence()
        ? this.checkedPinKey(account, vaultContent, attempt)
        : pinOnlyKey(account, await this.resolvePin(account, options.interactive, ticket));
    }

    // Unlocking a LOCKED vault has to cost a gesture. Everything below that opens it
    // from a secret already on this machine — the cache, the stored PIN — is skipped
    // while the lock stands, or Lock protects nothing on the unattended machine it is
    // for. See LockState.requiresPresence().
    const needsGesture = this.lockState.requiresPresence();

    const cached = this.cache.get(account.accountId);
    if (cached?.version === 2 && !needsGesture && (options.ownVault === true || isSealedUnder(cached.masterKey, vaultContent))) {
      // The cache is a key, not a verdict about the FILE — and the file can change under it. One
      // legitimate unlock, then a tamper at the sync location, and every later caller would have
      // been handed the cached key for a file nobody re-checked. `syncManager` re-checks on its own
      // cycle; nothing else did. Raised by the review gate, and it is the same order defect as the
      // original finding, one level up.
      if (vaultContent !== undefined) {
        requireIntactEnvelope(vaultContent, cached.masterKey);
        this.noteBoundFile(account, readVaultWraps(vaultContent).filter(isKeyWrap));
      }
      // A detached copy: a caller holding this across awaits must not have its bytes
      // zeroed by an auto-lock tick wiping the cache mid-operation. See detachVaultKey.
      return detachVaultKey(cached);
    }
    const wraps = readVaultWraps(vaultContent!).filter(isKeyWrap);
    if (wraps.length === 0) {
      throw new BackupError('corrupted', 'This vault has no unlock wraps.');
    }

    const pinWrap = wraps.find((w) => w.kind === 'pin');
    const salts = prfSaltsByCredential(wraps);
    const storedPin = pinWrap !== undefined ? await this.resolvePin(account, false, ticket) : undefined;

    // Another window of this computer may hold the key of a vault that no saved PIN opens: one touch, not one per window (#464).
    if (!needsGesture && storedPin === undefined) {
      const passed = await this.passedKey(account, wraps, vaultContent!);
      if (passed !== undefined) {
        return this.remember(account, passed, wraps, vaultContent!, attempt); // which zeroes it when a lock came
      }
      this.shared.requireStanding(ticket);
    }

    // The cascade broke three times while it lived inline here; the decision is
    // unlockPlan now, tested on its own — including the one question the old cascade
    // never asked: both ways in and a person present means the PERSON picks.
    const plan = unlockPlan({
      interactive: options.interactive,
      needsGesture,
      hasStoredPin: storedPin !== undefined,
      hasPinWrap: pinWrap !== undefined,
      hasKeyWrap: Object.keys(salts).length > 0,
      hasRecoveryWrap: recoveryWrap(wraps) !== undefined,
    });

    if (plan.kind === 'recoveryCodeAvailable') {
      // Nothing ordinary is left, but the paper exists. Naming the command beats a bare
      // refusal — and it stays a message rather than a prompt, so the code is only ever
      // typed on the path that also offers to set a new PIN afterwards.
      void vscode.window.showWarningMessage(
        `${account.email} has no PIN or security key registered — only its printed recovery code. ` +
          'Run "CredsForDevs: Unlock Vault (Recovery Code)…" to open it.',
      );
      return undefined;
    }

    if (plan.kind === 'refuse') {
      return undefined;
    }

    if (plan.kind === 'silentPin') {
      try {
        const master = await unwrapWithPinAsync(
          pinWrap!,
          account.accountId,
          storedPin!,
          await this.loginKeyFor(account, wraps),
        );
        return this.remember(account, master, wraps, vaultContent!, attempt);
      } catch (error) {
        if (error instanceof LockArrivedError) {
          throw error; // not a wrong PIN: a lock came, and nothing is asked again
        }
        // A TAMPERED file is not a wrong PIN, and this catch is where the two would be confused:
        // the stored PIN opened the wrap perfectly well, and what failed afterwards was the
        // envelope's own signature. Swallowing it here would send a background cycle on as though
        // the vault were merely locked, which is the silence the audit's finding #2 is about.
        if (error instanceof BackupError && error.kind === 'tampered') {
          throw error;
        }
        // The stored PIN does not fit this vault. A person present falls through to a
        // gesture; a background caller has nothing else and stops here.
        if (!options.interactive) {
          return undefined;
        }
      }
    }

    // Only the ways that actually exist in THIS vault are offered — a picker with a
    // dead option is how the wrong-PIN fallthrough would advertise a key the vault
    // does not hold.
    const offered: Array<{ label: string; detail: string; way: 'key' | 'pin' }> = [];
    if (Object.keys(salts).length > 0) {
      offered.push({
        label: '$(key) Touch the security key',
        detail: 'Uses the key registered on this vault.',
        way: 'key',
      });
    }
    if (pinWrap !== undefined) {
      offered.push({
        label: '$(lock) Enter the PIN',
        detail: 'The vault PIN — the same on every machine for this account.',
        way: 'pin',
      });
    }
    if (offered.length === 0) {
      return undefined;
    }
    let way = offered[0].way;
    if (offered.length > 1) {
      const picked = await vscode.window.showQuickPick(offered, {
        title: `Unlock ${account.email} — how?`,
        ignoreFocusOut: true,
      });
      if (picked === undefined) {
        return undefined;
      }
      way = picked.way;
    }

    if (way === 'key') {
      const { result, used } = await this.assertKey(account, wraps);
      const master = unwrapWithPrf(used, result.secret, await this.loginKeyFor(account, wraps));
      const vaultKey = this.remember(account, master, wraps, vaultContent!, attempt);
      attempt.opens = 'all';
      if (isLegacyKeyWrap(used)) {
        // Opened by a credential bound to the bare `localhost` (pre-0.81). Said, not done: the
        // re-registration rewrites the envelope, and this unlock's caller may be about to as well.
        this.onLegacyKeyUsed?.(account, used);
      }
      return vaultKey;
    }

    const pin = await this.promptPin(account, 'Unlock vault');
    if (pin !== undefined && pinWrap !== undefined) {
      const master = await unwrapWithPinAsync(
        pinWrap,
        account.accountId,
        pin,
        await this.loginKeyFor(account, wraps),
      );
      // The key is verified BEFORE the PIN is persisted: a refusal must leave nothing behind, and
      // `savePin` writes to SecretStorage. Raised by the review gate against the first version,
      // which saved first and threw second.
      const verified = this.remember(account, master, wraps, vaultContent!, attempt);
      attempt.opens = 'all';
      if (attempt.keeps) {
        await this.savePinUnder(account, pin, ticket).catch((error: unknown) => {
          this.forgetOpened(account, verified);
          throw error;
        });
      }
      return verified;
    }
    return undefined;
  }

  /**
   * Decrypt a stored vault with a previously obtained key.
   *
   * <p>Async for the v1 leg only: a legacy PIN-only file still needs a full scrypt to open,
   * and that used to run on the extension-host thread. A v3 key is HKDF — sub-millisecond —
   * and stays synchronous underneath.</p>
   */
  decrypt(vaultContent: string, key: VaultKey): Promise<unknown> {
    return key.version === 1
      ? decryptJsonAsync(vaultContent, key.passphrase)
      : Promise.resolve(decryptJsonWithMasterKey(vaultContent, key.masterKey));
  }

  /**
   * Write a vault payload — always as v3.
   *
   * <p>A v2 key writes wrapped with its existing master. A <b>v1</b> key is upgraded on the
   * spot: a PIN-only vault becomes wrapped/HKDF (`wrapPinVault`), so scrypt runs once at the
   * next unlock instead of on every read and write, and a brand-new PIN-only vault is v3 from
   * its very first write. The new master is cached for the account, so this session's later
   * unlocks take the fast path; the next unlock from disk reads it back out of the pin-wrap.</p>
   */
  async encrypt(
    payload: unknown,
    key: VaultKey,
    account: StoredAccount,
    shares: unknown[] | undefined,
    /**
     * The wrap list to write, when the caller has changed it — corporate-escrow enrolment is
     * the one that does. Omitted means "whatever the key already carries", which is every
     * other caller.
     *
     * <p>Passed rather than mutated: `detachVaultKey` hands out a copy whose `wraps` array is
     * SHARED with the cached key, so editing it in place would rewrite the cache from under
     * whoever else is holding it.</p>
     */
    wraps?: readonly KeyWrap[],
  ): Promise<string> {
    if (key.version === 2) {
      this.noteBinding(account, wraps);
      return encryptJsonWrapped(payload, key.masterKey, wrapsToWrite(key, wraps), account, shares);
    }
    const cached = this.cache.get(account.accountId);
    if (cached?.version === 2) {
      // Already upgraded this session — reuse that master rather than mint a second one.
      return encryptJsonWrapped(payload, cached.masterKey, cached.wraps, account, shares);
    }
    const ticket = this.shared.ticket(false);
    // The one scrypt a v1→v3 upgrade costs, off the thread the editor types on.
    const init = await wrapPinVaultAsync(payload, account.accountId, key.pin, Date.now(), account, shares);
    this.keepUpgraded(account, { version: 2, masterKey: init.masterKey, wraps: init.wraps }, ticket);
    return init.content;
  }

  /** The signed file this window has just read is bound: its key is passed on no more. */
  private noteBoundFile(account: StoredAccount, wraps: readonly KeyWrap[]): void {
    if (isBoundVault(wraps)) {
      this.boundHere.add(account.accountId);
    }
  }

  /** What this write says about the vault: bound to an organisation from now on, or free of it. A write that names no wraps changes nothing. */
  private noteBinding(account: StoredAccount, wraps: readonly KeyWrap[] | undefined): void {
    if (wraps !== undefined) {
      this.boundHere[isBoundVault(wraps) ? 'add' : 'delete'](account.accountId);
    }
  }

  /** The file is written either way; its new key stays here only in an open window, and only if no lock came meanwhile. */
  private keepUpgraded(account: StoredAccount, key: VaultKey, ticket: Ticket): void {
    if (!this.isLocked() && this.shared.stands(ticket)) {
      this.cache.set(account.accountId, key);
    } else {
      wipe(key);
    }
  }

  /**
   * Which credential answered — asked per RP ID, the current one first and the legacy one only
   * as a fallback (`keyAssertionPlan`). A refusal the person did not cause (wrong RP for the key
   * in hand, no matching credential) moves on to the next step; a cancel or a timeout ends it.
   */
  private async assertKey(account: StoredAccount, wraps: KeyWrap[]): Promise<KeyAnswer> {
    let refusal: Error = new BackupError('corrupted', 'This vault has no security-key wrap to ask.');
    for (const step of keyAssertionPlan(wraps)) {
      const answer = await assertUnder(account.email, wraps, step);
      if (!(answer instanceof WebAuthnError)) {
        return answer;
      }
      refusal = answer;
      if (answer.final) {
        break;
      }
    }
    throw refusal;
  }

  /**
   * Adopt an unwrapped key and the wrap list it came with — but only if the file they came from
   * still carries a signature that matches.
   *
   * <p>The verification lives HERE rather than at the four call sites for the reason the audit
   * found it: the check existed (`syncManager` ran it) and ran AFTER the cache was written, so a
   * tampered wrap list was trusted by the time it was detected, and the next save re-signed it into
   * a legitimate-looking file. One choke point, and a fifth unlock route cannot forget it.</p>
   *
   * <p>`vaultContent` is REQUIRED, and the review gate is why: an optional parameter is a gate a
   * future unlock route can walk past by simply not passing it, which is the same "a measure applied
   * at SOME of its sites" defect this change exists to remove. Every route that adopts a wrap list
   * read it from a file, so every route has the file.</p>
   */
  private remember(
    account: StoredAccount,
    masterKey: Buffer,
    wraps: KeyWrap[],
    vaultContent: string,
    { ticket, keeps }: Pick<Attempt, 'ticket' | 'keeps'>,
  ): VaultKey {
    try {
      this.requireStillAllowed(account, ticket);
      // Throws BackupError('tampered'). Before the cache, deliberately — see above.
      requireIntactEnvelope(vaultContent, masterKey);
    } catch (error) {
      masterKey.fill(0);
      throw error;
    }
    const key: VaultKey = { version: 2, masterKey, wraps };
    if (!keeps) {
      return key;
    }
    this.noteBoundFile(account, wraps);
    this.cache.set(account.accountId, key);
    // Cache the original; hand back a detached copy, so a later lock() wiping the cached
    // Buffer cannot zero the key a caller is still using. See detachVaultKey.
    return detachVaultKey(key);
  }

  /** A lock that came while the vault was being opened wins (#464), and so does the organisation's word that came meanwhile. */
  private requireStillAllowed(account: StoredAccount, ticket: Ticket): void {
    this.shared.requireStanding(ticket);
    if (this.refusedByStanding(account, false)) {
      throw new LockArrivedError();
    }
  }

  private async resolvePin(
    account: StoredAccount,
    interactive: boolean,
    ticket: Ticket,
  ): Promise<string | undefined> {
    const stored = await this.storedPin(account);
    if (stored !== undefined) {
      return stored;
    }
    if (!interactive) {
      return undefined;
    }
    const entered = await this.promptPin(account, 'Vault PIN');
    if (entered === undefined) {
      return undefined;
    }
    this.shared.requireStanding(ticket); // a lock while the box was open: the PIN is not saved
    await this.savePinUnder(account, entered, ticket);
    return entered;
  }
}

/**
 * Whether this key is the one of a file that somebody chose (#632). Such a file may be from before the vault's key was changed: then it
 * is opened by its own PIN or key and checked with its own master, and the key of today's vault says nothing about it.
 */
function isSealedUnder(masterKey: Buffer, vaultContent: string | undefined): boolean {
  return vaultContent === undefined || verifyEnvelopeMac(vaultContent, masterKey) === 'ok';
}

/** The key of a vault that only a PIN opens. */
function pinOnlyKey(account: StoredAccount, pin: string | undefined): VaultKey | undefined {
  return pin === undefined ? undefined : { version: 1, passphrase: account.accountId + pin, pin };
}

/** A copy of a vault key that may be passed to another window: never the key of a vault bound to an organisation's server (#464). */
function unboundKey(key: VaultKey): Buffer | undefined {
  return key.version === 2 && !isBoundVault(key.wraps) ? Buffer.from(key.masterKey) : undefined;
}

/** The caller's wrap list when it supplied one, the key's own otherwise. */
function wrapsToWrite(
  key: { wraps: KeyWrap[] },
  supplied: readonly KeyWrap[] | undefined,
): readonly KeyWrap[] {
  return supplied === undefined ? key.wraps : supplied;
}

function safeVersion(vaultContent: string): number {
  try {
    return readVaultVersion(vaultContent);
  } catch {
    return 1;
  }
}
