import * as vscode from 'vscode';
import { KeyPassing } from './keyPassing';
import { OPEN_RECORD_KEY } from './lockRecord';
import { LockState } from './lockState';
import { LockArrivedError, LockOrigin, SharedLock, SharedLockPorts, Ticket } from './sharedLock';

/**
 * The half of `VaultKeys` that is about being locked or open, and not about how a vault is opened (#464).
 *
 * <p>It joins three things to VS Code: whether the vaults are open, one answer for every window of this computer (`sharedLock.ts`); the
 * passing of a key between windows (`keyPassing.ts`); and the two events the rest of the extension follows. `VaultKeys` extends it and
 * says what it holds.</p>
 */

/** What a person is told about the lock that all windows share; the wiring turns each into words. */
export type LockNews = 'others-not-locked' | 'others-not-opened' | 'unreadable' | 'opened-alone' | 'lock-arrived';

/** Where the lock lives that every VS Code window of this computer shares (#464). */
export interface VaultLockPlace extends Pick<SharedLockPorts, 'stamp' | 'idleMinutes'> {
  readonly wait: (ms: number) => Promise<void>;
  readonly tell: (news: LockNews, reason: string) => void;
}

export interface UnlockOptions {
  readonly interactive: boolean;
  /**
   * The content is the account's OWN vault, read from its sync location. Only then does a PIN or a key that opens it open the other
   * VS Code windows too. A file the person chose proves nothing about this account, so the default is no.
   */
  readonly ownVault?: boolean;
}

/**
 * One unlock under way: the ticket it took before it asked anybody, and what it may open. `all`: a person's PIN, key or code opened the
 * account's own vault. `here`: there is no vault anywhere that anybody could be checked against. `nothing`: the caller gets its key, and
 * a locked window stays locked.
 */
export interface Attempt {
  readonly ticket: Ticket;
  opens: 'nothing' | 'here' | 'all';
  /** Whether this window may keep the key and save the PIN: never those of a file somebody chose, which may be older than the vault of today (#632). */
  readonly keeps: boolean;
}

/** Which unlock opened the window: this window's person, or another window's unlock that this one followed. */
export interface UnlockOrigin {
  readonly followed: boolean;
}

export abstract class VaultLock {
  /**
   * Fires, once, after every lock — whichever road reached `lock()` (the *Lock Vaults* command, the idle
   * timer, a corporate deactivation). A multicast event on purpose, never a settable callback like
   * `loginKeys`: a second subsystem assigning one later would silently replace the SSH agent's handler
   * and leave signing windows open after a lock (#197, E2.1).
   */
  private readonly locked = new vscode.EventEmitter<LockOrigin>();

  readonly onDidLock: vscode.Event<LockOrigin> = this.locked.event;

  private readonly unlocked = new vscode.EventEmitter<UnlockOrigin>();

  /** Fired when a locked vault opens again: a Remote Bridge that Lock ended connects again (change 11.1, S2). Not fired for an open that was not locked. */
  readonly onDidUnlock: vscode.Event<UnlockOrigin> = this.unlocked.event;

  /** Locked-ness and the idle clock. Kept out of this class so its rules are testable
   *  without a `vscode` runtime — see lockState.ts. */
  protected readonly lockState = new LockState();

  /** Whether the vaults are open is one answer for every window of this computer (#464): this object gives it. */
  protected readonly shared: SharedLock;
  protected readonly passing: KeyPassing;

  constructor(
    protected readonly secrets: vscode.SecretStorage,
    private readonly place: VaultLockPlace,
  ) {
    const { stamp, idleMinutes, wait, tell } = place;
    this.shared = new SharedLock(this.lockState, { stamp, idleMinutes, wait, secrets, now: Date.now }, {
      closed: (origin) => this.closed(origin),
      opened: (followed) => this.unlocked.fire({ followed }),
      othersNotLocked: (reason) => tell('others-not-locked', reason),
      othersNotOpened: (reason) => tell('others-not-opened', reason),
      unreadable: (reason) => tell('unreadable', reason),
    });
    this.passing = new KeyPassing({ secrets, now: Date.now, under: () => this.shared.sharedUnder(), holds: (account) => this.passable(account) });
  }

  /** This window starts locked, and opens when the record of the open vaults holds. Resolves when that is known. */
  start(): Promise<void> {
    void this.passing.sweep().catch(() => undefined);
    return this.shared.start();
  }

  /** Another window (or this one) stored or removed something of the shared lock. */
  lockShareChanged(key: string): Promise<void> {
    return key === OPEN_RECORD_KEY ? this.shared.recordChanged() : this.passing.changed(key);
  }

  /** The keys this window holds go, and their bytes are zeroed. */
  protected abstract wipeKeys(): void;

  /** A copy of the key held for the account with this hash; never the key of a vault bound to an organisation's server. */
  protected abstract passable(account: string): Buffer | undefined;

  /**
   * Lock the vaults: forget the cached keys AND refuse the stored PIN until somebody
   * unlocks deliberately.
   *
   * <p>The second half is the part that was missing. Clearing the cache alone left the
   * Sync PIN sitting in the OS keychain, and the next automatic sync — five minutes
   * later by default — opened the vault again without asking anyone.</p>
   */
  lock(): boolean {
    return this.shared.lock(); // every window of this computer (#464); `closed` below is what happens in this one
  }

  /** This window is locked, by itself or because another one locked: what it holds goes, then the listeners hear it. */
  private closed(origin: LockOrigin): void {
    // Dropping the reference is not forgetting the key: it leaves the bytes in the
    // heap for the collector to move around at its convenience, and a dump taken in
    // between reads them. Locking is supposed to mean the key is gone.
    this.wipeKeys();
    this.passing.cancel();
    // Last, after the vault is already locked: a listener (the SSH agent ends its windows) sees the final state.
    this.locked.fire(origin);
  }

  /** Ends the lock event with the extension: a lock after this still locks, and tells nobody. */
  dispose(): void {
    this.passing.cancel();
    this.locked.dispose();
    this.unlocked.dispose();
  }

  /** Asked of the disk every time: a lock another window made is seen here, before anything is used. */
  isLocked(): boolean {
    return this.shared.isLocked();
  }

  /** Whether the idle window has elapsed, as far as this window has heard. The caller owns the timer; this owns the rule. */
  dueForAutoLock(nowMs: number, idleMinutes: number): boolean {
    return this.shared.due(nowMs, idleMinutes);
  }

  /** The same, after a second look at when the other windows were last used. Only this answer may lock them. */
  surelyDueForAutoLock(idleMinutes: number): Promise<boolean> {
    return this.shared.surelyDue(idleMinutes);
  }

  /** Set by the wiring: a use came when the idle lock was already due. Locks, and answers whether it did. */
  onLateUse: (() => Promise<boolean>) | undefined;

  // ---------- an unlock's end ----------

  /** What an unlock that threw answers: nothing, when a lock came meanwhile and won. A person reads why; a background cycle just stops. */
  protected lockWon(error: unknown, interactive: boolean): undefined {
    if (!(error instanceof LockArrivedError)) {
      throw error;
    }
    if (interactive) {
      this.place.tell('lock-arrived', '');
    }
    return undefined;
  }

  /**
   * Only a caller that CAN prompt is the user being present. A background cycle opening the vault must not postpone
   * auto-lock — that is what made the setting inert as soon as auto-sync was switched on.
   */
  protected noteOpened(wipe: () => void, options: UnlockOptions, attempt: Attempt): void {
    if (options.interactive) {
      // A file somebody chose says nothing about who is there, whatever opened it.
      this.openOrWipe(wipe, options.ownVault === true ? attempt : { ...attempt, opens: 'nothing' });
    } else {
      this.standOrWipe(wipe, attempt.ticket);
      this.lockState.noteBackgroundUnlock(Date.now());
    }
  }

  /** A background cycle gets no key either when a lock came while it waited for one. */
  private standOrWipe(wipe: () => void, ticket: Ticket): void {
    if (!this.shared.stands(ticket)) {
      wipe();
      throw new LockArrivedError();
    }
  }

  protected openOrWipe(wipe: () => void, attempt: Attempt): void {
    try {
      this.settle(attempt);
    } catch (error) {
      wipe();
      throw error;
    }
  }

  private settle({ ticket, opens }: Attempt): void {
    if (opens === 'all') {
      this.shared.opened(ticket, true);
    } else if (!this.isLocked()) {
      this.noteUserActivity(); // the vault was open: this is a use of it, not an unlock
    } else if (opens === 'here') {
      this.shared.opened(ticket, false);
      this.place.tell('opened-alone', '');
    } else {
      this.shared.requireStanding(ticket); // nothing was proved, so the window stays locked; a lock that came meanwhile wins here too
    }
  }

  // ---------- use ----------

  /**
   * The user touched a stored secret. Postpones auto-lock; does not unlock anything. A use that comes when the lock is already due does
   * not count: the vaults lock, instead of waking up after a night because somebody clicked.
   */
  noteUserActivity(): void {
    if (this.shared.due(Date.now(), this.place.idleMinutes())) {
      void this.lateUse();
    } else {
      this.shared.used();
    }
  }

  /** The second look may say that the other windows are in use: then the lock is not due, and this use counts after all. */
  private async lateUse(): Promise<void> {
    if ((await this.onLateUse?.()) !== true) {
      this.shared.used();
    }
  }
}
