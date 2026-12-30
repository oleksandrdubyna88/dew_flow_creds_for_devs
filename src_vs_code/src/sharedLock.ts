import { describeError } from './describeError';
import { LockState } from './lockState';
import { OPEN_RECORD_KEY, OpenRecord, RECORD_LAG_MS, formatRecord, parseRecord, recentEnough, stricterMinutes } from './lockRecord';

/**
 * One lock for every VS Code window of this computer (#464).
 *
 * <p><b>The stamp decides.</b> A window remembers the stamp it was opened under and is open only while that stamp is on disk. A lock
 * changes the stamp with one synchronous write, and every window reads the stamp before it says that it is open. So a lock never waits
 * for a message, and a window that slept through it is locked the moment it is asked.</p>
 *
 * <p><b>The record opens.</b> An unlock that a person proved stores one record (`lockRecord.ts`) naming the stamp it saw BEFORE the
 * person was asked. The other windows open when they read a record that names the stamp on disk and was used recently. If the stamp
 * changed while the person was asked, the lock wins: see {@link Ticket}.</p>
 *
 * <p>Some unlocks prove nothing about who is there (a chosen backup file, no vault at all, a PIN kept on this computer). They open this
 * window alone and store no record. A use of the vaults REFRESHES a record and never makes one, or such a window would open the others.</p>
 *
 * <p>Pure of `vscode`: the stamp, the storage and the clock are ports.</p>
 */
export interface SharedLockPorts {
  readonly stamp: {
    /** The mark of the stamp on disk, `undefined` when there is none. Throws when it cannot be read: never "none". */
    read(): string | undefined;
    /** Change the stamp. Throws when no way of changing it worked. */
    publish(): void;
  };
  readonly secrets: {
    get(key: string): Thenable<string | undefined>;
    store(key: string, value: string): Thenable<void>;
    delete(key: string): Thenable<void>;
  };
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
  readonly idleMinutes: () => number;
}

/** Who locked: a person or a rule in this window, another window, or nobody known because the stamp cannot be read. */
export interface LockOrigin {
  readonly by: 'here' | 'elsewhere' | 'unreadable';
}

export interface SharedLockEvents {
  /** The window is locked now; wipe what it holds and tell the listeners. */
  closed(origin: LockOrigin): void;
  /** The window was locked and is open now. */
  opened(followed: boolean): void;
  /** The lock could not be told: the other windows may still be open. */
  othersNotLocked(reason: string): void;
  /** The unlock could not be told: the other windows stay locked. */
  othersNotOpened(reason: string): void;
  /** The stamp cannot be read, so this window locked. */
  unreadable(reason: string): void;
}

/**
 * Taken before an unlock waits for anything: the stamp it saw, and how many locks this window had seen. An unlock counts only if both
 * are the same at its end. `stamp` is `undefined` when no stamp could be read or written: such a window opens alone.
 */
export interface Ticket {
  readonly stamp: string | undefined;
  readonly locks: number;
}

/** The unlock lost against a lock that came while it ran. Nothing was cached, saved or stored. */
export class LockArrivedError extends Error {
  constructor() {
    super('The vaults were locked while you were unlocking. Unlock again.');
    this.name = 'LockArrivedError';
  }
}

const STORAGE_TIMEOUT_MS = 5_000;
/** A record that looks too old is read once more after this: a computer that just woke up may not have the newest one yet. */
const SECOND_LOOK_MS = 2_000;

type Mark = { readonly stamp: string | undefined } | { readonly failed: string };

export class SharedLock {
  /** The stamp this window was opened under. */
  private under: string | undefined;
  /** The window is open under the record, not alone: only then does it refresh it, pass a key on, and lock when the record goes. */
  private shared = false;
  /** The newest last use the record told, while the window is open under it. */
  private recordUse: number | undefined;
  private storedAt = 0;
  private locks = 0;
  /** A stamp this window locked and could not change: its record must not open the window again. */
  private refused: string | undefined;

  constructor(
    private readonly state: LockState,
    private readonly ports: SharedLockPorts,
    private readonly events: SharedLockEvents,
  ) {
    // Until the record is read nothing says that the vaults are open.
    state.lock();
  }

  /** Whether the window is locked, asked of the disk and not of memory. */
  isLocked(): boolean {
    this.look();
    return this.state.isLocked();
  }

  /** The stamp under which this window shares the open vaults, or `undefined` when it is locked or open alone. */
  sharedUnder(): string | undefined {
    return !this.isLocked() && this.shared ? this.under : undefined;
  }

  // ---------- lock ----------

  /** Lock every window. This one is locked whatever happens to the stamp. False when the others could not be told. */
  lock(): boolean {
    const before = this.stampNow() ?? this.under;
    this.shut();
    const failed = this.published();
    this.events.closed({ by: 'here' });
    this.unsaid(before, failed);
    return failed === undefined;
  }

  /** The stamp could not be changed, so nothing told the other windows: the record goes, and it opens this window no more. */
  private unsaid(stamp: string | undefined, failed: string | undefined): void {
    if (failed !== undefined) {
      this.refused = stamp;
      void this.quietly(() => this.ports.secrets.delete(OPEN_RECORD_KEY));
      this.events.othersNotLocked(failed);
    }
  }

  private published(): string | undefined {
    try {
      this.ports.stamp.publish();
      return undefined;
    } catch (error) {
      return describeError(error);
    }
  }

  private shut(): void {
    this.locks += 1;
    this.under = undefined;
    this.shared = false;
    this.recordUse = undefined;
    this.state.lock();
  }

  private lockedBy(by: LockOrigin['by']): void {
    this.shut();
    this.events.closed({ by });
  }

  /** Compare the stamp on disk with the one this window was opened under. */
  look(): void {
    if (this.state.isLocked()) {
      return;
    }
    const found = this.mark();
    if ('failed' in found) {
      this.cannotRead(found.failed);
    } else if (found.stamp !== this.under) {
      this.lockedBy('elsewhere');
    }
  }

  /** A window opened without any stamp stays open until one can be read; every other window locks. */
  private cannotRead(reason: string): void {
    if (this.under !== undefined) {
      this.lockedBy('unreadable');
      this.events.unreadable(reason);
    }
  }

  /** The stamp now, after one more try when the first read fails. */
  private mark(): Mark {
    const first = this.markOnce();
    return 'failed' in first ? this.markOnce() : first;
  }

  private markOnce(): Mark {
    try {
      return { stamp: this.ports.stamp.read() };
    } catch (error) {
      return { failed: describeError(error) };
    }
  }

  private stampNow(): string | undefined {
    const found = this.mark();
    return 'stamp' in found ? found.stamp : undefined;
  }

  // ---------- unlock ----------

  /** `canAsk`: a person can be asked. Only then a missing stamp is written: a background cycle changes nothing. */
  ticket(canAsk: boolean): Ticket {
    this.look();
    if (!this.state.isLocked()) {
      return { stamp: this.under, locks: this.locks };
    }
    return { stamp: canAsk ? this.stampForUnlock() : this.stampNow(), locks: this.locks };
  }

  private stampForUnlock(): string | undefined {
    const found = this.stampNow();
    if (found !== undefined) {
      return found;
    }
    this.published();
    return this.stampNow();
  }

  /** Whether no lock came since the ticket was taken. */
  stands(ticket: Ticket): boolean {
    return ticket.locks === this.locks && this.stampNow() === ticket.stamp;
  }

  /** Throws when a lock came after the ticket was taken. Called before a key is cached, a PIN saved or a record stored. */
  requireStanding(ticket: Ticket): void {
    if (!this.stands(ticket)) {
      throw new LockArrivedError();
    }
  }

  /** `proven`: a person's PIN, key or code opened the account's own vault. Only that opens the other windows. */
  opened(ticket: Ticket, proven: boolean): void {
    this.requireStanding(ticket);
    const was = this.state.isLocked();
    this.under = ticket.stamp;
    this.refused = undefined;
    this.state.noteUnlocked(this.ports.now());
    if (was) {
      this.events.opened(false);
    }
    if (proven) {
      void this.tell(ticket.stamp);
    }
  }

  /** Store the record that opens the other windows, unless this window is open under one already. Without a stamp there is nothing to name. */
  private async tell(stamp: string | undefined): Promise<void> {
    if (stamp === undefined) {
      this.events.othersNotOpened('the lock stamp can be neither read nor written');
      return;
    }
    if (this.shared) {
      this.used(); // the others are open already; this unlock is a use all of them count
      return;
    }
    try {
      const usedAt = this.ports.now();
      const record = { stamp, usedAt, minutes: this.ports.idleMinutes() };
      await this.inTime(this.ports.secrets.store(OPEN_RECORD_KEY, formatRecord(record)));
      this.join(record);
    } catch (error) {
      this.events.othersNotOpened(describeError(error));
    }
  }

  /** This window, open under the stamp the record names, is open under the record from now on. */
  private join(record: OpenRecord): void {
    this.look();
    if (!this.state.isLocked() && this.under === record.stamp) {
      this.shared = true;
      this.storedAt = Math.max(this.storedAt, record.usedAt);
      this.recordUse = Math.max(this.recordUse ?? 0, record.usedAt);
    }
  }

  // ---------- the record ----------

  /** A window starts: it opens only under a record that holds. One that is too old is voided, so that no later window follows it. */
  async start(): Promise<void> {
    if (!(await this.tooOld())) {
      return;
    }
    await this.ports.wait(SECOND_LOOK_MS);
    if (await this.tooOld()) {
      this.unsaid(this.stampNow(), this.published());
    }
  }

  /** Follow the record if it holds. True when this window stays locked because the record that names the stamp on disk is too old. */
  private async tooOld(): Promise<boolean> {
    const record = await this.recordOnDisk();
    return this.state.isLocked() && record !== undefined && !this.followed(record);
  }

  /** The record changed: stored by another window, by this one, or taken away. */
  async recordChanged(): Promise<void> {
    const raw = await this.read();
    this.look();
    if (raw === 'unread') {
      return;
    }
    const record = parseRecord(raw);
    if (record !== undefined) {
      this.heard(record);
    } else if (this.shared) {
      this.lockedBy('elsewhere'); // the record this window was open under is gone
    }
  }

  private heard(record: OpenRecord): void {
    if (this.state.isLocked()) {
      this.followed(record);
    } else {
      this.join(record);
    }
  }

  /** Open this locked window if the record holds. */
  private followed(record: OpenRecord): boolean {
    if (!this.holds(record)) {
      return false;
    }
    this.under = record.stamp;
    this.state.noteUnlocked(record.usedAt);
    this.join(record);
    if (!this.state.isLocked()) {
      this.events.opened(true); // not when a lock came between the two looks at the stamp
    }
    return true;
  }

  private holds(record: OpenRecord): boolean {
    const minutes = stricterMinutes(record.minutes, this.ports.idleMinutes());
    return record.stamp === this.stampNow() && record.stamp !== this.refused && recentEnough(record.usedAt, this.ports.now(), minutes);
  }

  /** The record, when it names the stamp on disk; its age is not judged here. */
  private async recordOnDisk(): Promise<OpenRecord | undefined> {
    const raw = await this.read();
    const record = raw === 'unread' ? undefined : parseRecord(raw);
    return record !== undefined && record.stamp === this.stampNow() ? record : undefined;
  }

  /** `unread` when the storage failed or was too slow: that says nothing, and so neither opens nor locks. */
  private async read(): Promise<string | undefined> {
    try {
      return await this.inTime(this.ports.secrets.get(OPEN_RECORD_KEY));
    } catch {
      return 'unread';
    }
  }

  // ---------- use and idle ----------

  /** A person used the vaults. The caller has asked {@link due} first: a use that comes when the lock is due does not count. */
  used(): void {
    this.look();
    if (this.state.isLocked()) {
      return;
    }
    const now = this.ports.now();
    this.state.noteUserActivity(now);
    if (this.shared && now - this.storedAt >= RECORD_LAG_MS) {
      const [before, under] = [this.storedAt, this.under];
      this.storedAt = now; // one refresh at a time
      void this.quietly(() => this.refresh(now, under).catch(() => void (this.storedAt = before)));
    }
  }

  /**
   * What is left: a record another window removed in the last 0.2 s can be put back by a refresh that has not heard of it. A record is
   * removed only by a lock that could not change the stamp, and that lock told its person that the other windows may still be open.
   */
  private async refresh(usedAt: number, under: string | undefined): Promise<void> {
    await this.recordChanged(); // a lock, or a record that is gone, is noticed before anything is stored
    const record = parseRecord(await this.ports.secrets.get(OPEN_RECORD_KEY));
    // Only over the record this window was open under at that use: a use never makes a record, and says nothing about a later unlock.
    if (record !== undefined && record.stamp === under && under === this.sharedUnder()) {
      await this.ports.secrets.store(OPEN_RECORD_KEY, formatRecord({ stamp: record.stamp, usedAt: Math.max(usedAt, record.usedAt), minutes: this.ports.idleMinutes() }));
    }
  }

  /** Whether the idle lock is due, as far as this window has heard. */
  due(nowMs: number, idleMinutes: number): boolean {
    return this.state.dueForAutoLock(nowMs, idleMinutes) && !this.usedElsewhere(nowMs, idleMinutes);
  }

  private usedElsewhere(nowMs: number, idleMinutes: number): boolean {
    return this.recordUse !== undefined && recentEnough(this.recordUse, nowMs, idleMinutes);
  }

  /** The same, asked of the storage: a window that just woke up must not lock windows that are in use. */
  async surelyDue(idleMinutes: number): Promise<boolean> {
    if (this.isLocked() || !this.due(this.ports.now(), idleMinutes)) {
      return false;
    }
    await this.ports.wait(SECOND_LOOK_MS);
    await this.recordChanged();
    return !this.isLocked() && this.due(this.ports.now(), idleMinutes);
  }

  // ---------- small ----------

  private inTime<T>(work: Thenable<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the secret storage of VS Code did not answer in 5 seconds')), STORAGE_TIMEOUT_MS);
    });
    return Promise.race([Promise.resolve(work), late]).finally(() => clearTimeout(timer));
  }

  private async quietly(work: () => Thenable<void>): Promise<void> {
    try {
      await work();
    } catch {
      // the record stays as it was: the next use tries again, and the stamp decides without it
    }
  }
}
