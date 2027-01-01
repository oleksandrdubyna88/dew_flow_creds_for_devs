import { describeError } from './describeError';
import { fileNameOf, isGrant, keysOfFile } from './sharedStateKeys';
import { StateFile, StateFs, parseStateFile, stateFilePath } from './stateFile';

/**
 * The state every window of the profile shares, in files (#582). It has the shape of `vscode.Memento` and takes its place. `vscode`-free.
 *
 * <p><b>Why not `globalState`.</b> That is ONE stored value for the whole extension, and each window holds a copy of it: a window that has
 * not heard of another's write puts back its old copy of EVERY key with any write of its own. Measured on Windows, 99 of 100 such pairs
 * lost the first write, and a write is heard 0.2 to 0.6 s late. Here a window can change only the file it means to change, and another
 * window's write is seen at the next read.</p>
 *
 * <p><b>Reading</b> is synchronous. A file is looked at once in a turn of the event loop and read again only when it changed; until then
 * the SAME object is handed out, which the node cache and `ForeignTreeWrites` compare by. <b>Writing</b> takes the lease that the storage
 * manager's writes take, reads the file itself again, and replaces it as a whole.</p>
 *
 * <p><b>A file that cannot be used is never "empty".</b> One that is missing, damaged or stays unreadable is answered with what this window
 * last read of it, else with the copy in `globalState`, and the person is told. A deleted value is a file without the key, never a missing
 * file. What the person allowed (`isGrant`) never comes from the copy.</p>
 */
export interface SharedStateDeps {
  readonly dir: string;
  readonly io: StateFs;
  /** The lease of the storage manager: nested work of its holder runs at once (`leasedQueue.ts`). */
  readonly writes: { run<T>(work: () => Promise<T>): Promise<T> };
  /** The copy in `globalState`. */
  readonly copy: (key: string) => unknown;
  /** Told once for each file that could not be used. */
  readonly fault: (problem: string) => void;
  /** Calls back when this turn of the event loop is over. */
  readonly afterTurn?: (then: () => void) => void;
  readonly pause?: (ms: number) => Promise<void>;
}

type Values = Readonly<Record<string, unknown>>;

/** What this window holds of a file: what it says, and the stamp it had. No stamp: the values did not come from the file. */
interface Held {
  readonly stamp: string | undefined;
  readonly values: Values;
}

/** The pauses between the looks at a file that Windows refuses for a moment, before a write gives up. */
const READ_PAUSES_MS = [25, 50, 100, 200, 400] as const;

export class SharedState {
  private readonly held = new Map<string, Held>();
  private readonly looked = new Set<string>();
  private readonly told = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: SharedStateDeps) {}

  get<T>(key: string): T | undefined;
  get<T>(key: string, fallback: T): T;
  get<T>(key: string, fallback?: T): T | undefined {
    const { values } = this.look(fileNameOf(key));
    return Object.hasOwn(values, key) && values[key] !== undefined ? (values[key] as T) : fallback;
  }

  /** Every key that has a value in a file. */
  keys(): readonly string[] {
    return this.names().flatMap((name) => Object.keys(this.look(name).values));
  }

  update(key: string, value: unknown): Promise<void> {
    return this.change(key, () => value);
  }

  /** Read, change, write: `of` gets the value as it is in the file now, whatever any window wrote before. `undefined` deletes the key. */
  change<T>(key: string, of: (now: T | undefined) => T | undefined): Promise<void> {
    return this.changeFile(fileNameOf(key), (values) => ({ ...values, [key]: of(values[key] as T | undefined) }));
  }

  /** The same for every key of one file, in one write. */
  changeFile(name: string, of: (now: Values) => Values): Promise<void> {
    return this.deps.writes.run(async () => {
      const was = await this.fresh(name);
      const values = settled(of(was.values), was.values);
      const file = stateFilePath(this.deps.dir, name);
      await this.deps.io.write(file, JSON.stringify({ v: 1, name, values } satisfies StateFile));
      this.held.set(name, { stamp: this.deps.io.stampOf(file), values });
      this.told.delete(name);
      this.listeners.forEach((listener) => listener());
    });
  }

  /** Whether a file of this name was ever written: a key without one has not been moved out of `globalState` yet. */
  hasFile(name: string): boolean {
    return this.deps.io.stampOf(stateFilePath(this.deps.dir, name)) !== undefined;
  }

  /** Told after each write of this window. */
  onDidWrite(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** What was looked at in this turn counts no more: called when the lease is taken, because another window wrote until then. */
  lookAgain(): void {
    this.looked.clear();
  }

  private names(): readonly string[] {
    return this.deps.io.list(this.deps.dir).flatMap((file) => {
      try {
        return parseStateFile(this.deps.io.read(file))?.name ?? [];
      } catch {
        return []; // it is asked for by its key, and told there
      }
    });
  }

  private look(name: string): Held {
    const held = this.held.get(name);
    if (held !== undefined && this.looked.has(name)) {
      return held;
    }
    this.noteLook(name);
    try {
      return this.read(name);
    } catch (error) {
      return this.standIn(name, describeError(error));
    }
  }

  private noteLook(name: string): void {
    if (this.looked.size === 0) {
      (this.deps.afterTurn ?? setImmediate)(() => this.looked.clear());
    }
    this.looked.add(name);
  }

  /** The file, from memory while it is the one that was read. Throws when it is there and cannot be read for now. */
  private read(name: string): Held {
    const file = stateFilePath(this.deps.dir, name);
    const stamp = this.deps.io.stampOf(file);
    const held = this.held.get(name);
    if (held !== undefined && [held.stamp, undefined].includes(stamp)) {
      return held;
    }
    return stamp === undefined ? this.keep(name, { stamp, values: this.copied(name) }) : this.load(name, file, stamp);
  }

  private load(name: string, file: string, stamp: string): Held {
    const content = parseStateFile(this.deps.io.read(file), name);
    return content === undefined ? this.standIn(name, 'its content is damaged') : this.keep(name, { stamp, values: content.values });
  }

  private keep(name: string, held: Held): Held {
    this.held.set(name, held);
    return held;
  }

  /** What is answered for a file that cannot be used: what this window last read of it, else the copy. Said once. */
  private standIn(name: string, why: string): Held {
    if (!this.told.has(name)) {
      this.told.add(name);
      this.deps.fault(`${name}: ${why}`);
    }
    return this.held.get(name) ?? this.keep(name, { stamp: undefined, values: this.copied(name) });
  }

  private copied(name: string): Values {
    const known = keysOfFile(name).filter((key) => !isGrant(key)).map((key) => [key, this.deps.copy(key)] as const);
    return Object.fromEntries(known.filter(([, value]) => value !== undefined));
  }

  /** The file itself, for a write. Windows may refuse a look for a moment; when it goes on refusing, nothing is written over it. */
  private async fresh(name: string): Promise<Held> {
    const pause = this.deps.pause ?? ((ms: number) => new Promise<void>((go) => setTimeout(go, ms)));
    for (const ms of READ_PAUSES_MS) {
      try {
        return this.read(name);
      } catch {
        await pause(ms);
      }
    }
    return this.read(name);
  }
}

/** The values as a file gives them back: a changed one is copied through JSON, an unchanged one stays the object it was, and none is `undefined`. */
function settled(next: Values, was: Values): Values {
  const kept = Object.entries(next).filter(([, value]) => value !== undefined);
  return Object.fromEntries(kept.map(([key, value]) => [key, value === was[key] ? value : (JSON.parse(JSON.stringify(value)) as unknown)]));
}
