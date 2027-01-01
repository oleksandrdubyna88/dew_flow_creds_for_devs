import * as crypto from 'node:crypto';
import { SharedState } from './sharedState';
import { ACCOUNTS_KEY, COPIES_KEY, COPY_MADE_KEY, accountOfTreeKey, fileNameOf, isCopied, isGrant, keysOfFile } from './sharedStateKeys';
import { foldValue } from './sharedStateFold';
import { nodesKey } from './stateKeys';
import { StoredAccount, isStoredAccount } from './types';

/**
 * The copy of the shared state in `globalState`, and what an older version wrote there (#582). `vscode`-free.
 *
 * <p>VS Code deletes the extension's folder at an uninstall and keeps `globalState`, and a version before 1.38.0 reads only there. So the
 * files are copied there a moment after a change and when the window closes. The copy is never the truth for a window of this version.</p>
 *
 * <p>An older window beside this one writes only there. Every value that was copied is remembered by its digest, so a value with an unknown
 * digest was written by an older window: it is folded into the files before the next copy is made.</p>
 */
export interface PlainMemento {
  keys(): readonly string[];
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface CopyDeps {
  readonly state: SharedState;
  readonly memento: PlainMemento;
  readonly writes: { run<T>(work: () => Promise<T>): Promise<T> };
  /** An account's tree as an older window left it: folded in by the storage manager, which holds the key of the sealed tree. */
  readonly foldTree: (accountId: string, old: Readonly<Record<string, unknown>>) => Promise<void>;
  /** An account that an older window removed, with its secrets: no longer listed here, so no sync pushes it without them. Its tree stays. */
  readonly unlist: (accountId: string) => Promise<void>;
  readonly failed: (error: unknown) => void;
}

/** What each key's last copies were, newest last: a digest, or {@link NONE} for a key that was cleared. */
type Copies = Readonly<Record<string, readonly string[]>>;

const NONE = '-';
/**
 * An older window can put back an earlier copy. It hears of each new one within a second, and they are made 3 s apart, so it is only ever a
 * few behind. That a key was not there yet is remembered for good: taken for a deletion, it would cost an account.
 */
const REMEMBERED = 20;
const COPY_AFTER_MS = 3_000;
const LOOK_EVERY_MS = 5_000;

export class StateCopy {
  /** The objects the last look saw: VS Code hands out the same object until somebody writes the key. */
  private readonly seen = new Map<string, unknown>();
  private due: NodeJS.Timeout | undefined;
  private looking: NodeJS.Timeout | undefined;
  private unhear: () => void = () => undefined;
  /** The passes, one after another; never rejects. */
  private passes: Promise<void> = Promise.resolve();

  constructor(private readonly deps: CopyDeps) {}

  /**
   * Every key of `globalState` that has no file yet gets one; nothing is removed there. Killed in the middle, the next start does the rest.
   * Answers whether this was the first time on this computer. What the person allowed moves over that first time only, never out of a copy.
   */
  async migrate(): Promise<boolean> {
    const first = this.deps.memento.get(COPY_MADE_KEY) === undefined && !this.deps.state.hasFile(COPIES_KEY);
    const names = new Set(this.keysThere().filter((key) => first || !isGrant(key)).map(fileNameOf));
    await this.deps.writes.run(async () => {
      const missing = [...names].filter((one) => !this.deps.state.hasFile(one));
      for (const name of missing) {
        await this.deps.state.changeFile(name, () => Object.fromEntries(keysOfFile(name).map((key) => [key, this.deps.memento.get(key)])));
      }
      await this.remember(missing.flatMap(keysOfFile), (key) => [this.deps.memento.get(key)]); // last: until then the next start is a first one too
    });
    return first && names.size > 0;
  }

  /** Copies from now on: a moment after each write of this window, and when another window's state arrived. */
  start(): void {
    this.unhear = this.deps.state.onDidWrite((name) => (keysOfFile(name).some(isCopied) ? this.copySoon() : undefined));
    this.looking = setInterval(() => void (this.moved() ? this.now() : undefined), LOOK_EVERY_MS);
    this.looking.unref?.();
  }

  /** The last copy of a closing window, when one is due; one that is being made is waited for. */
  stop(): Promise<void> {
    clearInterval(this.looking);
    this.unhear();
    return this.due === undefined ? this.passes : this.now();
  }

  /** Folds in what an older window wrote, then copies. A failure is told and tried again at the next change. */
  now(): Promise<void> {
    clearTimeout(this.due);
    this.due = undefined;
    this.passes = this.passes.then(() => this.pass());
    return this.passes;
  }

  private async pass(): Promise<void> {
    this.noteSeen();
    try {
      await this.deps.writes.run(async () => {
        await this.foldIn();
        await this.copy();
      });
    } catch (error) {
      this.deps.failed(error);
    }
  }

  private copySoon(): void {
    this.due ??= setTimeout(() => void this.now(), COPY_AFTER_MS);
    this.due.unref?.();
  }

  private moved(): boolean {
    const keys = this.keysThere();
    return keys.length !== this.seen.size || keys.some((key) => this.seen.get(key) !== this.deps.memento.get(key));
  }

  private noteSeen(): void {
    this.seen.clear();
    this.keysThere().forEach((key) => this.seen.set(key, this.deps.memento.get(key)));
  }

  private keysThere(): readonly string[] {
    return this.deps.memento.keys().filter((key) => key !== COPY_MADE_KEY);
  }

  /** Every key whose value in `globalState` was not copied there by a window of this version. */
  private async foldIn(): Promise<void> {
    const foreign = [...new Set([...this.keysThere(), ...Object.keys(this.copies())])].filter((key) => isCopied(key) && this.isForeign(key));
    for (const key of foreign.filter((one) => one !== ACCOUNTS_KEY && accountOfTreeKey(one) === undefined)) {
      const unchanged = (this.copies()[key]?.at(-1) ?? NONE) === digestOf(this.deps.state.get(key));
      await this.deps.state.change(key, (now) => foldValue(key, now, this.deps.memento.get(key), unchanged));
    }
    await this.foldAccounts(foreign);
    await this.remember(foreign, (key) => [this.deps.memento.get(key)]);
  }

  /** An account that is new there is added; one that was removed here stays removed; one that was removed there is no longer listed. */
  private async foldAccounts(foreign: readonly string[]): Promise<void> {
    const here = accountsOf(this.deps.state.get(ACCOUNTS_KEY));
    const added = accountsOf(this.deps.memento.get(ACCOUNTS_KEY)).filter((one) => !here.some((known) => known.accountId === one.accountId) && this.copies()[nodesKey(one.accountId)] === undefined);
    if (added.length > 0) {
      await this.deps.state.update(ACCOUNTS_KEY, [...here, ...added]);
    }
    for (const accountId of [...here, ...added].map((one) => one.accountId).filter((id) => foreign.some((key) => accountOfTreeKey(key) === id))) {
      const old = Object.fromEntries(keysOfFile(fileNameOf(nodesKey(accountId))).map((key) => [key, this.deps.memento.get(key)]));
      await (old[nodesKey(accountId)] === undefined ? this.deps.unlist(accountId) : this.deps.foldTree(accountId, old));
    }
  }

  private isForeign(key: string): boolean {
    const there = digestOf(this.deps.memento.get(key));
    return there !== digestOf(this.deps.state.get(key)) && this.copies()[key]?.includes(there) !== true;
  }

  /**
   * ALL keys that differ are set in one turn of the event loop: VS Code gathers the updates of a turn and sends the whole value once, so a
   * complete state leaves the window, never an old tree beside a new value. The digests are stored first: a copy that is cut short is
   * then still known as one of ours. What it replaces is stored too: an older window that did not hear of a new key puts back a state
   * without it, and that is no deletion.
   */
  private async copy(): Promise<void> {
    const keys = [...new Set([...this.deps.state.keys(), ...this.keysThere()])].filter((key) => isCopied(key));
    const behind = keys.filter((key) => digestOf(this.deps.state.get(key)) !== digestOf(this.deps.memento.get(key)));
    await this.remember(behind, (key) => [this.deps.memento.get(key), this.deps.state.get(key)]);
    const sent = behind.map((key) => this.deps.memento.update(key, this.deps.state.get(key)));
    await Promise.all([...sent, this.deps.memento.get(COPY_MADE_KEY) === undefined ? this.deps.memento.update(COPY_MADE_KEY, 1) : undefined]);
    this.noteSeen();
  }

  private copies(): Copies {
    return this.deps.state.get<Copies>(COPIES_KEY, {});
  }

  private async remember(keys: readonly string[], valuesOf: (key: string) => readonly unknown[]): Promise<void> {
    if (keys.length > 0) {
      await this.deps.state.change<Copies>(COPIES_KEY, (now = {}) => ({ ...now, ...Object.fromEntries(keys.map((key) => [key, longer(now[key] ?? [], valuesOf(key).map(digestOf))])) }));
    }
  }
}

function longer(known: readonly string[], added: readonly string[]): readonly string[] {
  const all = [...known.filter((one) => !added.includes(one)), ...added];
  return [...all.slice(0, -REMEMBERED).filter((one) => one === NONE), ...all.slice(-REMEMBERED)];
}

const accountsOf = (value: unknown): readonly StoredAccount[] => (Array.isArray(value) ? value.filter(isStoredAccount) : []);

/** Both stores hand out the same object until it changes, and a tree is large: its digest is made once. */
const digests = new WeakMap<object, string>();

function digestOf(value: unknown): string {
  if (value === undefined) {
    return NONE;
  }
  return typeof value === 'object' && value !== null ? remembered(value) : hashed(value);
}

function remembered(value: object): string {
  const digest = digests.get(value) ?? hashed(value);
  digests.set(value, digest);
  return digest;
}

function hashed(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('base64');
}
