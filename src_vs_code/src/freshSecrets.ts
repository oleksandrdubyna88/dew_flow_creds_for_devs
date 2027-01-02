import * as crypto from 'node:crypto';
import type * as vscode from 'vscode';
import { RunAgain } from './leasedQueue';
import { isLockShareKey } from './lockRecord';
import { RecordFiles } from './recordFiles';
import { SecretRecord, SecretRecords, digestOfSecret, isReplaced, isSameRecord, recordOf, secretRecordsIn, settledOn } from './secretRecord';
import { ownerPart } from './secretKeys';
import { Here, heardByAll, openWindows, windowListIn, withHeard, withWindow } from './windowNumbers';

/**
 * The keychain, without the values another window has just replaced (#582). It has the shape of `vscode.SecretStorage` and takes its place.
 *
 * <p><b>Why.</b> VS Code tells a window of another window's `store` 0.2 to 0.6 s later. Until then the window reads the OLD value, and a
 * sync in it would push that value as the newest. So whoever changes a value writes a record of it first (`secretRecord.ts`), in a file
 * that every window sees at once; a window that reads a value the record calls replaced waits until it has heard.</p>
 *
 * <p><b>Nobody waits while holding the lease.</b> A read in a turn of it that meets an old value ends the turn (`RunAgain`); the queue waits
 * outside and runs the turn again. Otherwise one late value would stop the saves of every window. So no turn may catch the error of a
 * keychain read and go on.</p>
 *
 * <p><b>A value that never comes</b> is never shown as the current one: after 10 s the read throws `SecretNotYet`. Only a window that
 * started after the writer was gone takes what it reads: nothing else can come any more.</p>
 *
 * <p><b>The records are short-lived</b>, one file for each entry that was changed a moment ago: `tidy` removes it once every open window
 * has heard.</p>
 *
 * <p>The items of the shared lock (`lockRecord.ts`) pass through as they are: they are messages, with an order of their own.</p>
 */
export interface FreshSecretsDeps {
  readonly raw: vscode.SecretStorage;
  readonly files: RecordFiles;
  readonly writes: { run<T>(work: () => Promise<T>): Promise<T>; inside(): boolean };
  readonly here: Here;
  /** What the person knows the value by: the name of its entry. */
  readonly nameOf: (key: string) => string;
  readonly now?: () => number;
  readonly pause?: (ms: number) => Promise<void>;
}

/** Another window changed the value and this one did not get it. The message is for the person. */
export class SecretNotYet extends Error {
  constructor(name: string, readonly writerGone: boolean) {
    super(
      writerGone
        ? `Another window closed while it stored a value of ${name}. Reload this window to see what was stored.`
        : `Another window is still storing a value of ${name}. Try again in a moment. If this stays, save the value again.`,
    );
    this.name = 'SecretNotYet';
  }
}

const HEARD_BY_MS = 10_000;
const LOOK_MS = 100;
const AGAIN_MS = 1_000;
/** The two files that are no entry's records. */
const WINDOWS = 'windows';
const DEVICE = 'device';
const DEVICE_KEY_BYTES = 32;

interface Look {
  readonly value: string | undefined;
  readonly record: SecretRecord | undefined;
  /** The record again, when it says that the value was replaced. */
  readonly old: SecretRecord | undefined;
}

export class FreshSecrets {
  /** Empty until `start` has found it: until then this is the keychain as it is. */
  private device: Buffer = Buffer.alloc(0);
  /** Where the device key is, once `start` was asked for. */
  private slot: string | undefined;
  private starting: Promise<void> | undefined;
  private me = 0;
  /** The windows that were open when this one started. */
  private besides: ReadonlySet<number> = new Set();
  private startedAt = 0;
  /** Since when a value is waited for, and by which record. */
  private readonly late = new Map<string, { readonly record: SecretRecord; readonly since: number }>();

  constructor(private readonly deps: FreshSecretsDeps) {}

  get onDidChange(): vscode.SecretStorage['onDidChange'] {
    return this.deps.raw.onDidChange;
  }

  /** Only a newer VS Code has it. */
  get keys(): (() => Thenable<string[]>) | undefined {
    const raw = this.deps.raw as { keys?: () => Thenable<string[]> };
    return raw.keys?.bind(raw);
  }

  /**
   * Before anything else: this window's number, and the device key under `slot`, which the digests are made with. The key is made once:
   * a file names it before it is stored, so a window that starts at the same moment waits for it and makes no second one.
   */
  start(slot: string): Promise<void> {
    this.slot = slot;
    this.starting ??= this.begin(slot).finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async begin(slot: string): Promise<void> {
    this.startedAt = this.now();
    await this.deps.writes.run(() => this.takeNumber());
    this.device = await this.agreedKey(slot);
  }

  /** A start that failed, on a disk that was full for a moment, is made again by the next one who asks. Not in a turn of the lease: it may wait. */
  private async startAgain(): Promise<void> {
    const slot = this.device.length === 0 ? this.slot : undefined;
    if (slot !== undefined && this.mayStartNow()) {
      await this.start(slot).catch(() => undefined);
    }
  }

  private mayStartNow(): boolean {
    const isDue = this.starting !== undefined || this.now() - this.startedAt >= AGAIN_MS;
    return isDue && !this.deps.writes.inside();
  }

  private async takeNumber(): Promise<void> {
    const list = withWindow(windowListIn(await this.deps.files.get(WINDOWS)), this.deps.here);
    this.me = list.last;
    this.besides = new Set(list.open.map((window) => window.n));
    await this.deps.files.put(WINDOWS, list);
  }

  private async agreedKey(slot: string): Promise<Buffer> {
    for (;;) {
      const { key, isAwaited } = await this.keyUnder(slot);
      if (key !== undefined) {
        return key;
      }
      await (isAwaited ? this.pause(LOOK_MS) : this.deps.writes.run(() => this.nameKey(slot)));
    }
  }

  /** The key the file names, or whether it may still come. */
  private async keyUnder(slot: string): Promise<{ readonly key?: Buffer; readonly isAwaited: boolean }> {
    const named = await this.deps.files.get(DEVICE);
    const there = deviceKeyIn(await this.deps.raw.get(slot));
    return there !== undefined && named === nameOfKey(there) ? { key: there, isAwaited: false } : { isAwaited: this.mayStillCome(named) };
  }

  private mayStillCome(named: unknown): boolean {
    return named !== undefined && this.now() - this.startedAt < HEARD_BY_MS;
  }

  /** Names the key that is there, else a new one: none was made yet, or the keychain was lost. Unless another window has just done it. */
  private async nameKey(slot: string): Promise<void> {
    if (!(await this.keyUnder(slot)).isAwaited) {
      const there = deviceKeyIn(await this.deps.raw.get(slot));
      const key = there ?? crypto.randomBytes(DEVICE_KEY_BYTES);
      await this.deps.files.put(DEVICE, nameOfKey(key));
      await (there === undefined ? this.storeKey(slot, key) : undefined);
    }
  }

  private async storeKey(slot: string, key: Buffer): Promise<void> {
    try {
      await this.deps.raw.store(slot, key.toString('base64'));
    } catch (error) {
      await this.deps.files.remove(DEVICE).catch(() => undefined); // nobody waits for a key that was not stored
      throw error;
    }
  }

  async get(key: string): Promise<string | undefined> {
    await this.startAgain();
    if (this.isPassed(key)) {
      return this.deps.raw.get(key);
    }
    const look = await this.look(key);
    return look.old === undefined ? look.value : this.waitFor(key);
  }

  private waitFor(key: string): Promise<string | undefined> {
    if (this.deps.writes.inside()) {
      throw new RunAgain(async () => void (await this.heard(key)));
    }
    return this.heard(key);
  }

  private isPassed(key: string): boolean {
    return isLockShareKey(key) || this.device.length === 0;
  }

  store(key: string, value: string): Promise<void> {
    return this.change(key, value, () => this.deps.raw.store(key, value));
  }

  delete(key: string): Promise<void> {
    return this.change(key, undefined, () => this.deps.raw.delete(key));
  }

  /** The record, then the value, in one turn of the lease. */
  private async change(key: string, value: string | undefined, write: () => Thenable<void>): Promise<void> {
    await this.startAgain();
    await (this.isPassed(key) ? write() : this.deps.writes.run(() => this.recorded(key, value, write)));
  }

  private async recorded(key: string, value: string | undefined, write: () => Thenable<void>): Promise<void> {
    const look = await this.look(key);
    const { record } = look;
    const digest = digestOfSecret(this.device, key, look.value);
    const next = digestOfSecret(this.device, key, value);
    if (digest === next && look.old === undefined) {
      await write(); // as far as this window knows it changes nothing; a window of an older version may have stored something since
      return;
    }
    await this.putRecord(key, recordOf(record, digest, next, this.me, this.now()));
    await this.orPutBack(key, record, write);
  }

  private async orPutBack(key: string, record: SecretRecord | undefined, write: () => Thenable<void>): Promise<void> {
    try {
      await write();
    } catch (error) {
      await this.putRecord(key, record).catch(() => undefined); // the error that counts is the keychain's
      throw error;
    }
  }

  /** The value first: a record that is written meanwhile then speaks of it, and never the other way round. */
  private async look(key: string): Promise<Look> {
    const value = await this.deps.raw.get(key);
    const record = (await this.records(ownerPart(key)))[key];
    return { value, record, old: this.isOld(record, key, value) ? record : undefined };
  }

  /** Most values have no record: their digest is not made. */
  private isOld(record: SecretRecord | undefined, key: string, value: string | undefined): boolean {
    return record !== undefined && isReplaced(record, digestOfSecret(this.device, key, value));
  }

  private async records(file: string): Promise<SecretRecords> {
    return secretRecordsIn(await this.deps.files.get(file));
  }

  private async putRecord(key: string, record: SecretRecord | undefined): Promise<void> {
    const file = ownerPart(key);
    const { [key]: _, ...others } = await this.records(file);
    const all = record === undefined ? others : { ...others, [key]: record };
    await (Object.keys(all).length === 0 ? this.deps.files.remove(file) : this.deps.files.put(file, all));
  }

  /** The value, once this window has heard of it. */
  private async heard(key: string): Promise<string | undefined> {
    let look = await this.look(key);
    while (look.old !== undefined) {
      const isOver = this.now() - this.missedSince(key, look.old) >= HEARD_BY_MS;
      await (isOver ? this.takeAsItIs(key, look, look.old) : this.pause(LOOK_MS));
      look = await this.look(key); // also after it was taken: another window may have stored a new one meanwhile
    }
    return look.value;
  }

  /** Since it was missed; or since this window started, when its writer was gone by then. */
  private missedSince(key: string, record: SecretRecord): number {
    const known = this.late.get(key);
    if (this.wasGoneBefore(record)) {
      return this.startedAt;
    }
    if (known !== undefined && isSameRecord(record, known.record)) {
      return known.since;
    }
    this.late.set(key, { record, since: this.now() });
    return this.now();
  }

  /** Nothing else can come when the writer was gone before this window started. Otherwise this window may simply be late, and refuses. */
  private async takeAsItIs(key: string, { value }: Look, record: SecretRecord): Promise<void> {
    if (!this.wasGoneBefore(record)) {
      throw new SecretNotYet(this.deps.nameOf(key), !(await this.isOpen(record.by)));
    }
    await this.deps.writes.run(async () => {
      const isSame = isSameRecord(record, (await this.records(ownerPart(key)))[key]);
      await (isSame ? this.putRecord(key, settledOn(record, digestOfSecret(this.device, key, value), this.me, this.now())) : undefined);
    });
  }

  /**
   * Notes up to when this window has heard, and removes the files that no open window needs any more. Called every few seconds. A window
   * that has just started waits with its word: what it read at its start may itself be late.
   */
  async tidy(): Promise<void> {
    const before = this.now() - 1; // a change of this very moment may not be in the list of files
    const isSettled = this.device.length > 0 && this.now() - this.startedAt >= HEARD_BY_MS;
    const files = isSettled ? (await this.deps.files.names()).filter((name) => name !== WINDOWS && name !== DEVICE) : [];
    if (files.length > 0) {
      await this.noteHeard(Math.min(before, await this.heardUntil(files)));
      await this.removeOld(files);
    }
  }

  /** The last change, or the one before the first that has not arrived. One value after the other: a sync may have changed thousands. */
  private async heardUntil(files: readonly string[]): Promise<number> {
    let last = 0;
    let missed = Infinity;
    for (const file of files) {
      for (const [key, { at }] of Object.entries(await this.records(file))) {
        last = Math.max(last, at);
        missed = (await this.isMissed(key)) ? Math.min(missed, at) : missed;
      }
    }
    return Math.min(last, missed - 1);
  }

  /** A change that will not come, because its writer was gone when this window started, is settled here for the windows that wait for it. */
  private async isMissed(key: string): Promise<boolean> {
    const look = await this.look(key);
    if (look.old !== undefined && this.wasGoneBefore(look.old)) {
      await this.takeAsItIs(key, look, look.old);
    }
    return look.old !== undefined;
  }

  private async noteHeard(heard: number): Promise<void> {
    const noted = windowListIn(await this.deps.files.get(WINDOWS)).open.find(({ n }) => n === this.me)?.heard;
    if (noted !== heard) {
      await this.deps.writes.run(async () => this.deps.files.put(WINDOWS, withHeard(windowListIn(await this.deps.files.get(WINDOWS)), this.me, heard)));
    }
  }

  /** What is old stays old, unless its entry is changed again: so each is looked at once more in the turn that removes it. */
  private async removeOld(files: readonly string[]): Promise<void> {
    const old = await this.oldOnes(files);
    if (old.length > 0) {
      await this.deps.writes.run(async () => {
        for (const file of await this.oldOnes(old)) {
          await this.deps.files.remove(file);
        }
      });
    }
  }

  private async oldOnes(files: readonly string[]): Promise<readonly string[]> {
    const heard = heardByAll(windowListIn(await this.deps.files.get(WINDOWS)), this.deps.here);
    const old: string[] = [];
    for (const file of files) {
      const isOld = Object.values(await this.records(file)).every(({ at }) => at <= heard);
      old.push(...(isOld ? [file] : []));
    }
    return old;
  }

  private wasGoneBefore(record: SecretRecord): boolean {
    return record.by < this.me && !this.besides.has(record.by);
  }

  private async isOpen(n: number): Promise<boolean> {
    return openWindows(windowListIn(await this.deps.files.get(WINDOWS)), this.deps.here).some((window) => window.n === n);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private pause(ms: number): Promise<void> {
    return this.deps.pause?.(ms) ?? new Promise((resolve) => setTimeout(resolve, ms));
  }
}

const nameOfKey = (key: Buffer): string => crypto.createHash('sha256').update('credSshManager.deviceKeyName').update(key).digest('hex');

function deviceKeyIn(stored: string | undefined): Buffer | undefined {
  const key = stored === undefined ? undefined : Buffer.from(stored, 'base64');
  return key?.length === DEVICE_KEY_BYTES ? key : undefined;
}
