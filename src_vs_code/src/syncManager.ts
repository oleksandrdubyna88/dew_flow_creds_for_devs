import { describeError } from './describeError';
import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { BackupError } from './cryptoUtils';
import { StorageManager } from './storageManager';
import { UnlockOffer, reportLockedVaults } from './lockedVaultPrompt';
import { sharesFromEnvelope } from './shareFormat';
import { emptySnapshot, mergeProfiles, ProfileSnapshot } from './syncMerge';
import { keepProtectionLosers, tellProtectionLosers } from './syncProtectionNotice';
import { ConvergedMark, isIdleCycle, markAfterCycle } from './syncIdle';
import { CycleResult, PushLog, PushNotes, PushTrigger, SyncClock, cycleSummary, notePush, systemClock } from './syncSummary';
import {
  encryptJsonWrapped,
  macStatusBlocksSync,
  readVaultWraps,
  verifyEnvelopeMac,
} from './cryptoUtils';
import {
  KeyWrap,
  isKeyWrap,
  webauthnWraps,
  upsertWrap,
  wrapWithPinAsync,
  wrapPinVaultAsync,
} from './keyWrap';



import {
  EscrowAction,
  EscrowEnrolment,
  applyEscrowAction,
  describeEscrowAction,
  escrowAction,
} from './orgEscrowOps';
import { BindingContext, bindingWrapsFor } from './syncBinding';
import { refuseToUnbind } from './vaultRekey';
import { TransportFactory } from './transportFactory';
import { VaultKey, VaultKeys } from './vaultKeys';
import { pinValidator } from './pinInput';
import { VaultTransport } from './vaultTransport';
import { StoredAccount } from './types';
import { isBackupBundle } from './backupBundleType';

const CONFIG_SECTION = 'credSshManager';
const AUTO_SYNC_SETTING = 'autoSync';
const INTERVAL_SETTING = 'autoSyncIntervalMinutes';
const DEBOUNCE_MS = 5_000;
/** The timers, the startup pull and a queued rerun — as the last-push sentence says it. */
const BACKGROUND: PushTrigger = 'background';

/** One notice per account per distinct escrow change — not one per sync cycle. */
function escrowNoticeKey(
  account: StoredAccount,
  action: EscrowAction,
  enrolment: EscrowEnrolment | undefined,
): string {
  const generation = enrolment === undefined ? '' : enrolment.orgPublicKeyFingerprint;
  return `escrow:${account.accountId}:${action.kind}:${generation}`;
}

/** What a failed cycle says, in one place, so the toast and the log can never differ. */
function syncFailureText(account: StoredAccount, error: unknown): string {
  const wrongPin = error instanceof BackupError && error.kind === 'wrong-password';
  return wrongPin
    ? `Sync for ${account.email}: the NAS file does not decrypt with this machine's PIN — run "CredsForDevs: Set Sync PIN" with the same PIN as the other machine.`
    : `Sync for ${account.email} failed: ${describeError(error)}`;
}


/**
 * Automatic cross-machine sync over the NAS: the encrypted per-profile
 * vault_*.enc files are the transport. Cycle (per profile):
 * read the NAS file → two-way merge with local state (see syncMerge.ts) →
 * apply locally when local lost updates → rewrite the NAS file when it did.
 * Runs debounced after every change, on startup, and on an interval.
 * The master PIN is entered once per machine and cached in SecretStorage.
 */
export class SyncManager implements vscode.Disposable {
  private interval: ReturnType<typeof setInterval> | undefined;
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private rerunWanted = false;
  private readonly warnedAccounts = new Set<string>();
  /** Locked vaults found by the cycle currently running, reported together when it ends. */
  private lockedThisCycle: StoredAccount[] = [];

  /**
   * The last remote envelope we decrypted, per account, keyed by a hash of its exact
   * bytes. Identical ciphertext means identical plaintext, so an idle cycle whose remote
   * file has not changed reuses this instead of decrypting again — which for a PIN-only
   * (v1) vault is a full scrypt (~1s) on the extension-host thread, run on every timer
   * tick. Keyed on the content, never on the account alone: any real change misses and
   * decrypts. Dropped after we push, so a stale plaintext can never be served.
   */
  private readonly decryptedByHash = new Map<string, { rawHash: string; snapshot: ProfileSnapshot }>();

  /**
   * Per account, what the last cycle that found local and remote identical saw as its two
   * inputs — so the next cycle can skip the snapshot (seven keychain reads per entity) and the
   * merge when neither input has moved. See `syncIdle.ts`.
   */
  private readonly converged = new Map<string, ConvergedMark>();

  /**
   * Accounts whose vault envelope was seen to carry a security-key wrap.
   *
   * Recorded opportunistically during a cycle rather than probed on demand: the wraps
   * live inside the envelope, so finding out costs a network read, and the readiness
   * indicator must not make one every time the tree repaints. Absent therefore means
   * "not seen yet", never "none" — which is why a missing entry is reported as
   * not-configured only in combination with a missing PIN.
   */
  private readonly securityKeyAccounts = new Set<string>();

  /**
   * How a cycle finds out what this account's server wants sealed to its recovery key.
   *
   * <p>A settable field rather than a constructor argument: corporate recovery is wired up in
   * `activate()` after the transports exist, and threading it through the constructor would
   * make every test that builds a SyncManager declare a concept it does not use. Undefined —
   * the default — means the cycle behaves exactly as it did before this feature.</p>
   */
  resolveEscrow: ((account: StoredAccount) => Promise<EscrowEnrolment | undefined>) | undefined;

  /** Who the officers are, for the sentence shown when a vault enrols. */
  escrowOfficers: readonly string[] = [];

  /** Settles when this window has found out whether the vaults are open in the other windows (#464); set once at activation. */
  lockKnown: Promise<unknown> | undefined;

  /**
   * How a cycle finds out whether this account's vault should be sealed to the server's login key,
   * and with which key. A settable field for the reason `resolveEscrow` is one.
   *
   * <p>Undefined — the default, and every personal deployment — means the cycle behaves exactly as
   * it did before the corporate control plane existed.</p>
   */
  resolveBinding: ((account: StoredAccount) => Promise<BindingContext | undefined>) | undefined;
  /** The clock the last-push record and its sentence read; a test sets one. */
  clock: SyncClock = systemClock;
  private readonly pushNotes = new PushNotes(); // this window's own record bookkeeping (see `notePush`)
  private readonly configListener: vscode.Disposable;

  constructor(
    private readonly storage: StorageManager,
    private readonly keys: VaultKeys,
    private readonly transports: TransportFactory,
    private readonly onApplied: () => void,
    private readonly onCycleEnd?: () => void,
    /** Called with the accountId after each account's cycle SUCCEEDS — feeds the stale-sync reminder. */
    private readonly onAccountSynced?: (accountId: string) => void,
    /**
     * The diagnostic channel (audit A6). Optional so a test can build a manager without one,
     * and last in the list so adding it cannot renumber an existing caller's arguments.
     *
     * <p>A sync failure was a toast and nothing else: gone in seconds, and a bug report about
     * "sync stopped working" arrived with nothing to read. The toast still interrupts; this is
     * what survives long enough to be sent.</p>
     */
    private readonly log?: { info(source: string, message: string): void; error(source: string, message: string): void },
    /** Where each account's last push is remembered, so a manual Sync with nothing to do can say when it was (#160). */
    private readonly pushLog?: PushLog,
  ) {
    this.configListener = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(CONFIG_SECTION)) {
        this.restart();
      }
    });
    this.restart();
  }

  dispose(): void {
    this.configListener.dispose();
    this.stopTimers();
  }

  /** Whether this account's vault was seen to carry a security-key wrap. */
  hasSecurityKey(accountId: string): boolean {
    return this.securityKeyAccounts.has(accountId);
  }

  /** Debounced trigger, called after every local mutation. */
  notifyChange(): void {
    if (!this.isEnabled()) {
      return;
    }
    if (this.debounce !== undefined) {
      clearTimeout(this.debounce);
    }
    this.debounce = setTimeout(() => void this.syncAll(BACKGROUND), DEBOUNCE_MS);
  }

  /** Manual "Sync Now" — verbose; optionally limited to one account. */
  syncNow(onlyAccountId?: string): Promise<void> {
    return this.syncAll('manual', onlyAccountId);
  }

  /**
   * One account's cycle with its failure REPORTED rather than warned about — `syncNow` swallows one
   * into a toast, right for a background cycle and wrong for a caller that has to know. Epic 3 acks a
   * folder removal only once the tombstone has reached the server: an ack after a silently failed
   * push loses that deletion on every other machine of that person, permanently.
   */
  async pushAccount(account: StoredAccount): Promise<void> {
    const transport = this.transports.forAccount(account);
    if (transport === undefined) {
      throw new Error(`No sync location is configured for ${account.email}.`);
    }
    const result = await this.syncProfile(account, transport, false);
    await this.note(account.accountId, result.pushed, { while: 'removing a project folder' });
  }

  /**
   * Quiet, awaitable pull+merge for one account (no toasts). Used right after a
   * new account is added, so a returning user's remote data lands before we
   * decide whether to seed default folders.
   */
  pullAccount(accountId: string): Promise<void> {
    return this.syncAll({ while: 'adding an account' }, accountId);
  }

  /** Set the sync PIN for ONE account (asks which one when not given). */
  // eslint-disable-next-line complexity
  async setPin(account?: StoredAccount): Promise<void> {
    let target = account;
    if (target === undefined) {
      const accounts = this.storage.getAccounts();
      if (accounts.length === 0) {
        void vscode.window.showInformationMessage('Add an account profile first.');
        return;
      }
      if (accounts.length === 1) {
        target = accounts[0];
      } else {
        const picked = await vscode.window.showQuickPick(
          accounts.map((a) => ({ label: a.email, description: a.provider, account: a })),
          { title: 'Set sync PIN for which account?' },
        );
        if (picked === undefined) {
          return;
        }
        target = picked.account;
      }
    }
    const pin = await vscode.window.showInputBox({
      title: `Sync PIN for ${target.email}`,
      prompt:
        'Encrypts this account\'s NAS vault. Must be the SAME on every machine for this account.',
      password: true,
      ignoreFocusOut: true,
      validateInput: pinValidator('choosing'),
    });
    if (pin === undefined) {
      return;
    }
    // Re-wrap the existing vault under the NEW pin so the OLD pin can no
    // longer decrypt it (even on a stale offline copy). Requires unlocking
    // with the current credentials first.
    const rekeyed = await this.rekeyToNewPin(target, pin);
    if (rekeyed === 'cancelled') {
      return;
    }
    await this.keys.savePin(target, pin);
    this.warnedAccounts.delete(target.accountId);
    void vscode.window.showInformationMessage(
      rekeyed === 'rekeyed'
        ? `Sync PIN changed for ${target.email} — the old PIN no longer opens the vault.`
        : `Sync PIN saved for ${target.email}.`,
    );
    if (this.isEnabled()) {
      void this.syncAll({ while: 'changing the Sync PIN' });
    }
  }

  /**
   * Re-encrypt/re-wrap this account's stored vault under `newPin`.
   * Returns 'rekeyed' when a vault was re-secured, 'none' when there is
   * nothing stored yet (first-time set), or 'cancelled' if the current
   * credentials could not be supplied.
   */
  // eslint-disable-next-line complexity
  private async rekeyToNewPin(
    account: StoredAccount,
    newPin: string,
  ): Promise<'rekeyed' | 'none' | 'cancelled'> {
    const transport = this.transports.forAccount(account);
    if (transport === undefined) {
      return 'none';
    }
    let raw: string | undefined;
    try {
      raw = await transport.readVault(account);
    } catch {
      return 'none'; // location unreachable — nothing to re-key here
    }
    if (raw === undefined) {
      return 'none';
    }
    const key = await this.keys.unlock(account, raw, { interactive: true, ownVault: true });
    if (key === undefined) {
      void vscode.window.showErrorMessage(
        'Could not unlock the vault with the current PIN/key — PIN not changed.',
      );
      return 'cancelled';
    }
    const payload = await this.keys.decrypt(raw, key);
    const shares = transport.embedsShares ? sharesFromEnvelope(raw) : undefined;
    let content: string;
    if (key.version === 2) {
      // Same master key, new PIN wrap; other (security-key) wraps untouched.
      const existing = readVaultWraps(raw).filter(isKeyWrap);
      // The THIRD rewrite path, and the one the security review found unguarded. `vaultRekey` and
      // `securityKeyOps` both refuse to rebuild a bound wrap without the key it is bound to; this one
      // rebuilds the PIN wrap directly, so without the same guard a developer changing their sync PIN
      // wrote a vault that opens with the file and the PIN alone — after which withholding the login
      // key, which is the only revocation this design has, revokes nothing for that copy.
      const binding = (await this.askBinding(account))?.loginKey;
      refuseToUnbind({ previousWraps: existing, binding });
      const wraps = upsertWrap(
        existing,
        await wrapWithPinAsync(key.masterKey, account.accountId, newPin, Date.now(), binding),
      );
      content = encryptJsonWrapped(payload, key.masterKey, wraps, account, shares);
    } else {
      // v1: a PIN change is also the moment to leave v1 behind — write v3 with the new
      // PIN's wrap instead of another scrypt-per-op envelope.
      content = (await wrapPinVaultAsync(payload, account.accountId, newPin, Date.now(), account, shares)).content;
    }
    await transport.writeVault(account, content, []);
    await this.note(account.accountId, true, { while: 'changing the Sync PIN' });
    this.keys.clearCache(account.accountId);
    return 'rekeyed';
  }

  // ---------- internals ----------

  private isEnabled(): boolean {
    return vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>(AUTO_SYNC_SETTING, false);
  }

  private restart(): void {
    this.stopTimers();
    if (!this.isEnabled()) {
      return;
    }
    const minutes = Math.max(
      1,
      vscode.workspace.getConfiguration(CONFIG_SECTION).get<number>(INTERVAL_SETTING, 5),
    );
    this.interval = setInterval(() => void this.syncAll(BACKGROUND), minutes * 60_000);
    // Initial pull on startup / enable, once this window knows whether the vaults are open (#464): before that it would report a lock.
    void Promise.resolve().then(() => this.lockKnown).then(() => this.syncAll(BACKGROUND));
  }

  private note(accountId: string, pushed: boolean, trigger: PushTrigger): Promise<void> {
    const { storage, clock, pushLog: log } = this;
    const report = (m: string): void => this.log?.error('sync', m);
    return notePush(accountId, pushed, trigger, { log, clock, report, notes: this.pushNotes, queue: (work) => storage.writes.run(work), listed: () => storage.getAccount(accountId) !== undefined });
  }

  private stopTimers(): void {
    if (this.interval !== undefined) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
    if (this.debounce !== undefined) {
      clearTimeout(this.debounce);
      this.debounce = undefined;
    }
  }

  private async syncAll(trigger: PushTrigger, onlyAccountId?: string): Promise<void> {
    // Never run two cycles concurrently; remember to run again if triggered.
    if (this.running) {
      this.rerunWanted = true;
      return;
    }
    this.running = true;
    try {
      await this.syncAllOnce(trigger, onlyAccountId);
    } finally {
      this.running = false;
      if (this.rerunWanted) {
        this.rerunWanted = false;
        void this.syncAll(BACKGROUND);
      }
    }
  }

  // eslint-disable-next-line complexity
  private async syncAllOnce(trigger: PushTrigger, onlyAccountId?: string): Promise<void> {
    const verbose = trigger === 'manual';
    this.storage.catchUpWithOtherWindows(); // first, before a locked vault ends a cycle: other windows' tree writes reach the subscribers (#439)
    const accounts = this.storage.getAccounts().filter((a) => onlyAccountId === undefined || a.accountId === onlyAccountId);
    if (accounts.length === 0) {
      if (verbose) {
        void vscode.window.showInformationMessage('Nothing to sync — no account profiles.');
      }
      return;
    }

    const tally = { applied: 0, pushed: 0, failed: 0 };
    // A cycle that threw mid-loop must not carry its findings into the next one.
    this.lockedThisCycle = [];
    for (const account of accounts) {
      // Per-account transport: NAS folder or vault server.
      const transport = this.transports.forAccount(account);
      if (transport === undefined) {
        if (verbose) {
          void vscode.window.showErrorMessage(
            `No sync location configured for ${account.email} — set credSshManager.nasBackupPath or a per-account mapping.`,
          );
        }
        tally.failed += 1;
        continue;
      }
      try {
        const result = await this.syncProfile(account, transport, verbose);
        tally.applied += result.applied ? 1 : 0;
        tally.pushed += result.pushed ? 1 : 0;
        tally.failed += result.stopped === true ? 1 : 0;
        await this.note(account.accountId, result.pushed, trigger);
        this.warnedAccounts.delete(account.accountId);
        this.onAccountSynced?.(account.accountId);
      } catch (error) {
        tally.failed += 1;
        // A file whose signature says it was altered gets the tamper sentence and the paused
        // cycle, not a generic failure toast: `unlock` now refuses BEFORE it caches anything
        // (audit finding #2), so this arrives as a throw rather than as the post-hoc check below.
        if (error instanceof BackupError && error.kind === 'tampered') {
          this.warnTampered(account, verbose);
        } else {
          this.warnOnce(account, error, verbose);
        }
      }
    }
    this.reportLocked();
    if (tally.applied > 0) {
      this.onApplied();
    }
    this.onCycleEnd?.();
    const text = verbose ? cycleSummary({ ...tally, accounts, pushLog: this.pushLog, unrecorded: this.pushNotes.unrecorded, clock: this.clock }) : undefined;
    if (text !== undefined) {
      void vscode.window.showInformationMessage(text);
    }
  }

  // eslint-disable-next-line complexity, max-lines-per-function
  private async syncProfile(
    account: StoredAccount,
    transport: VaultTransport,
    interactive: boolean,
  ): Promise<CycleResult> {
    let remote: ProfileSnapshot = emptySnapshot();
    let remoteExists = false;
    // On the folder transport shares live PLAINTEXT in the envelope —
    // carry them through every rewrite. The server keeps its own inbox.
    let pendingShares: unknown[] = [];
    const raw = await transport.readVault(account);
    if (raw !== undefined) {
      // The envelope is already here; noting what it carries costs nothing, and makes
      // the readiness indicator answerable without a read of its own.
      const seen = webauthnWraps(readVaultWraps(raw).filter(isKeyWrap));
      if (seen.length > 0) {
        this.securityKeyAccounts.add(account.accountId);
      } else {
        this.securityKeyAccounts.delete(account.accountId);
      }
    }
    // PIN, cached master key, or a security-key touch — VaultKeys decides.
    const key = await this.keys.unlock(account, raw, { interactive, ownVault: true });
    if (key === undefined) {
      this.noteLocked(account, interactive);
      return { applied: false, pushed: false, stopped: true };
    }
    // Detect tampering of the envelope's signed fields (account / unlock wraps / the
    // sealed blob) on this — the owner's — file. Only meaningful for v2+ (signed).
    if (raw !== undefined && key.version === 2) {
      const mac = verifyEnvelopeMac(raw, key.masterKey);
      if (macStatusBlocksSync(mac)) {
        this.warnTampered(account, interactive);
        // Fail closed. Decrypting, merging and re-encrypting would write a fresh valid MAC
        // over the altered file — healing a detected tamper into a legitimate-looking one.
        // Refuse the whole cycle and leave the evidence for a person to judge.
        return { applied: false, pushed: false, stopped: true };
      }
      // Clean again — let a future recurrence warn instead of being silently deduped.
      this.warnedAccounts.delete(`mac:${account.accountId}`);
    }
    let rawHash: string | undefined;
    try {
      if (raw === undefined) {
        throw new Error('no vault stored yet');
      }
      if (transport.embedsShares) {
        pendingShares = sharesFromEnvelope(raw);
      }
      rawHash = crypto.createHash('sha256').update(raw).digest('base64');
      const cached = this.decryptedByHash.get(account.accountId);
      if (cached !== undefined && cached.rawHash === rawHash) {
        // Byte-identical to what we last decrypted — skip the scrypt, reuse the plaintext.
        remote = cached.snapshot;
      } else {
        const payload = await this.keys.decrypt(raw, key);
        if (!isBackupBundle(payload)) {
          throw new BackupError('corrupted', 'Stored vault content does not match the schema.');
        }
        remote = {
          nodes: payload.nodes,
          passwords: payload.passwords,
          privateKeys: payload.privateKeys ?? {},
          vpnConfigs: payload.vpnConfigs ?? {},
          dbConnections: payload.dbConnections ?? {},
          notes: payload.notes ?? {},
          configs: payload.configs ?? {},
          // Forgotten when `fields` was added in 0.82, and the omission is not cosmetic. What is
          // read here is the whole of what the merge knows about the remote: a missing slot reads
          // as "the remote has none", so the merge drops the far side's logins and URLs, the
          // fingerprint never matches, and EVERY cycle pushes — which is how it was noticed.
          fields: payload.fields,
          // And forgotten again when `payment` was added, in exactly the way the comment above
          // predicted — caught only because `syncManager.test.ts` derives its slot list from
          // `emptySnapshot()` at run time instead of listing the slots by hand. That test is the
          // reason this line exists; four hand-maintained lists now have to agree about a secret
          // kind, and this is the fourth.
          payments: payload.payments,
          // And forgotten a THIRD time, when `seconds` was added — caught by that same derived test
          // before it could ship, which is the entire reason the two comments above exist. The count
          // they keep is now five hand-maintained lists that have to agree about one secret kind:
          // SECRET_KINDS, ProfileSnapshot, the merge, the backup bundle, and this reader. The three
          // optional kinds are NOT coalesced to `{}`: an absent map is a build that could not hold the
          // kind, and the merge must not read it as an empty one (`syncMerge.copySecret`).
          seconds: payload.seconds,
          attachments: payload.attachments ?? {},
          images: payload.images ?? {},
          totps: payload.totps ?? {},
          tombstones: payload.tombstones ?? {},
          horizon: payload.horizon ?? {},
        };
        this.decryptedByHash.set(account.accountId, { rawHash, snapshot: remote });
      }
      remoteExists = true;
    } catch (error) {
      if (error instanceof BackupError) {
        throw error; // wrong PIN / corrupted file — surface, don't overwrite
      }
      // Nothing stored yet: first sync for this profile at this location.
    }

    // A legacy PIN-only (v1) file we just decrypted is rewritten even with nothing to sync,
    // so it migrates to v3 promptly — `encrypt` produces v3 for a v1 key. This is only
    // reached after a SUCCESSFUL decrypt (a wrong PIN threw above), so it can never overwrite
    // an unreadable file with local-only data.
    const migrateV1 = raw !== undefined && key.version === 1;

    // The token is read BEFORE the snapshot, on purpose: a write that lands while the snapshot
    // is being read leaves a mark with the older token, and the next cycle sees the difference.
    // Read after, the same write could be marked as synced without ever having been merged.
    const token = this.storage.changeToken(account.accountId);
    if (!migrateV1 && isIdleCycle(this.converged.get(account.accountId), token, rawHash)) {
      // Nothing moved on either side since the cycle that last found them identical: the
      // snapshot would cost seven keychain reads per entity to rebuild what that cycle proved.
      return { applied: false, pushed: false };
    }

    const local = await this.storage.getSnapshot(account.accountId);

    // FAIL CLOSED when the local tree could not be read.
    //
    // A sealed metadata slot that will not open yields an EMPTY node list while the tombstone
    // and horizon slots — which are not sealed — survive intact. Merging that is not a no-op:
    // the phantom-rollback guard drops every remote node as "already deleted and collected"
    // (syncMerge: no local node, no local tombstone, covered by the local horizon), so the
    // merge result is empty, `remoteChanged` is true, and the next line would push the emptied
    // vault over the good one — then the pushed horizon would empty every other machine on its
    // own next cycle. A keychain reset would destroy the vault everywhere.
    //
    // So an unreadable local tree stops the cycle before the merge. The remote is left exactly
    // as it is, which is also the copy the data can be restored from.
    if (this.storage.metadataFault !== undefined) {
      this.warnMetadataFault(account, interactive); // a manual run shows the cause again, like `warnOnce`
      return { applied: false, pushed: false, stopped: true };
    }

    const { merged, localChanged, remoteChanged } = mergeProfiles(local, remote, Date.now());
    // A protection conflict's losing local copy is recorded BEFORE the merge replaces it (§5.9).
    const losers = await keepProtectionLosers(this.storage, account.accountId, local, remote, merged);
    if (localChanged) {
      await this.storage.applySnapshot(account.accountId, merged);
    }
    tellProtectionLosers(this.storage, account.accountId, losers);
    // Corporate escrow rides the ordinary write: enrolling is a wrap change, and a wrap change
    // is a reason to write even when nothing else moved.
    const escrow = await this.escrowFor(account, key);
    // The developer binding rides the same write, on whatever wraps escrow settled: the two decide
    // different slots of one list, and running them in sequence is what keeps either from writing a
    // list the other has not seen.
    const bound = await this.bindingFor(account, key, escrow.wraps);
    const willWrite =
      remoteChanged || !remoteExists || migrateV1 || escrow.action.kind !== 'unchanged' || bound !== undefined;
    if (willWrite) {
      const content = await this.keys.encrypt(
        { ...merged, exportedAt: Date.now() },
        key,
        account,
        transport.embedsShares ? pendingShares : undefined,
        bound ?? escrow.wraps,
      );
      await transport.writeVault(account, content, []);
      // We just replaced the remote; its next read will not match the cached hash anyway,
      // and caching what we wrote would duplicate the encrypt. Drop it so the next cycle
      // re-decrypts once and re-caches — the idle-cycle case is what this optimizes.
      this.decryptedByHash.delete(account.accountId);
    }
    const mark = markAfterCycle(localChanged, willWrite, token, rawHash);
    if (mark === undefined) {
      this.converged.delete(account.accountId);
    } else {
      this.converged.set(account.accountId, mark);
    }
    return { applied: localChanged, pushed: willWrite };
  }

  /**
   * Resolve corporate escrow for this cycle: what should happen to the wrap, and the wrap
   * list the write should carry.
   *
   * <p>Only for a v2 key. A legacy vault's write mints a fresh master of its own
   * (`wrapPinVaultAsync`), so a wrap list built against the old one would seal nothing —
   * enrolment simply happens on the cycle after the upgrade, which is the next one.</p>
   *
   * <p>A resolver that throws is not allowed to stop a sync. Corporate recovery being
   * unreachable is a reason to leave the wraps alone, never a reason for somebody's own
   * secrets to stop syncing.</p>
   */
  private async escrowFor(
    account: StoredAccount,
    key: VaultKey,
  ): Promise<{ action: EscrowAction; wraps: readonly KeyWrap[] | undefined }> {
    if (key.version !== 2 || this.resolveEscrow === undefined) {
      return { action: { kind: 'unchanged' }, wraps: undefined };
    }
    const enrolment = await this.askEscrow(account);
    const action = escrowAction(key.wraps, enrolment);
    if (action.kind === 'unchanged') {
      return { action, wraps: undefined };
    }
    this.announceEscrow(account, action, enrolment);
    return {
      action,
      wraps: applyEscrowAction(key.wraps, action, key.masterKey, enrolment, Date.now()),
    };
  }

  /**
   * The wrap list this write should carry for a corporate developer, or nothing when the binding is
   * already right — the sync half of `devLoginKeyOps`.
   *
   * <p><b>Only a v2 key, and only when a resolver is wired.</b> A legacy vault's write mints a fresh
   * master of its own, so a wrap list built against the old one would seal nothing; it binds on the
   * cycle after the upgrade, exactly as escrow does.</p>
   *
   * <p><b>A `refuse` does not stop the write, and that is deliberate.</b> An ordinary sync write
   * CARRIES the existing wraps rather than rebuilding them, so a bound vault written by a client
   * with no key stays bound — nothing is downgraded by proceeding. What must refuse are the paths
   * that REBUILD a wrap (a PIN change, a security key added), and they do it themselves. Here the
   * honest response is to leave the list alone and say so once.</p>
   */
  private async bindingFor(
    account: StoredAccount,
    key: VaultKey,
    escrowed: readonly KeyWrap[] | undefined,
  ): Promise<KeyWrap[] | undefined> {
    if (key.version !== 2 || this.resolveBinding === undefined) {
      return undefined;
    }
    return bindingWrapsFor({
      wraps: escrowed ?? key.wraps,
      masterKey: key.masterKey,
      account,
      context: await this.askBinding(account),
      now: Date.now(),
      log: (message) => this.log?.info('sync', message),
      announce: (message) => this.sayOnce(message),
    });
  }

  private async askBinding(account: StoredAccount): Promise<BindingContext | undefined> {
    try {
      return await this.resolveBinding?.(account);
    } catch (error) {
      this.log?.info('sync', `login key unreadable for ${account.email}: ${describeError(error)}`);
      return undefined;
    }
  }

  private async askEscrow(account: StoredAccount): Promise<EscrowEnrolment | undefined> {
    try {
      return await this.resolveEscrow?.(account);
    } catch (error) {
      this.log?.info('sync', `corporate recovery unreadable for ${account.email}: ${describeError(error)}`);
      return undefined;
    }
  }

  /** Say it once per account per change, not once per sync cycle. */
  /** One sentence per account per change, on the same gate the escrow notice uses. */
  private sayOnce(message: string): void {
    if (this.warnedAccounts.has(message)) {
      return;
    }
    this.warnedAccounts.add(message);
    void vscode.window.showInformationMessage(message);
  }

  private announceEscrow(
    account: StoredAccount,
    action: EscrowAction,
    enrolment: EscrowEnrolment | undefined,
  ): void {
    const said = escrowNoticeKey(account, action, enrolment);
    const message = describeEscrowAction(action, this.escrowOfficers);
    if (this.warnedAccounts.has(said)) {
      return;
    }
    this.warnedAccounts.add(said);
    void vscode.window.showInformationMessage(`${account.email}: ${message}`);
  }

  private warnTampered(account: StoredAccount, always: boolean): void { // `always`: a manual run repeats the cause
    if (!always && this.warnedAccounts.has(`mac:${account.accountId}`)) {
      return;
    }
    this.warnedAccounts.add(`mac:${account.accountId}`);
    void vscode.window.showWarningMessage(
      `The vault of ${account.email} failed its integrity check — its stored file (account, unlock keys, or the encrypted blob) was modified at the sync location. Auto-sync for this account is PAUSED so the change is not merged or re-signed; your local data is safe and still encrypted. Restore the file from a trusted copy and review its security keys.`,
    );
  }

  /**
   * Say, once, that sync is paused because the local vault cache cannot be read.
   *
   * <p>Once per account per session: this repeats every cycle by nature, and a modal every five
   * minutes is how people learn to dismiss modals.</p>
   */
  private warnMetadataFault(account: StoredAccount, always: boolean): void {
    if (!always && this.warnedAccounts.has(`meta:${account.accountId}`)) {
      return;
    }
    this.warnedAccounts.add(`meta:${account.accountId}`);
    void vscode.window.showWarningMessage(
      `Sync is paused for ${account.email}: this machine cannot read its local copy of the vault. ` +
        `${this.storage.metadataFault ?? ''} Nothing was written to the sync location — the copy there is intact ` +
        'and is what this machine will restore from once it can be read again.',
    );
  }

  /** Note that this vault is locked; the cycle reports all of them in ONE message at its end (three popups stacked and hid each other's buttons). `always`: a manual run reports it again. */
  private noteLocked(account: StoredAccount, always: boolean): void {
    if (!always && this.warnedAccounts.has(`locked:${account.accountId}`)) {
      return;
    }
    this.warnedAccounts.add(`locked:${account.accountId}`);
    this.lockedThisCycle.push(account);
  }

  /** One message for everything this cycle found locked. The offer itself is its own module. */
  private reportLocked(): void {
    const locked = this.lockedThisCycle;
    this.lockedThisCycle = [];
    reportLockedVaults(locked, this.unlockOffer());
  }

  /**
   * The two things the offer cannot know: how to read this machine's stored PIN, and how to
   * change it. Built per call so nothing here outlives a disposed manager.
   */
  private unlockOffer(): UnlockOffer {
    return {
      storedPin: (account) => this.keys.storedPin(account),
      setPin: (account) => this.setPin(account),
      log: (message) => this.log?.error('sync', message),
    };
  }

  /** `always`: a manual Sync Now shows the failure even when background sync already did — the person asked. */
  private warnOnce(account: StoredAccount, error: unknown, always: boolean): void {
    const message = syncFailureText(account, error);
    // Logged on EVERY failure, deduped only for the toast. The dedupe exists so a five-minute
    // timer does not nag; a log that skipped the recurrences would hide the one fact a reader
    // wants — whether this failed once or has been failing all afternoon.
    this.log?.error('sync', message);
    if (!always && this.warnedAccounts.has(account.accountId)) {
      return;
    }
    this.warnedAccounts.add(account.accountId);
    void vscode.window.showWarningMessage(message);
  }
}
