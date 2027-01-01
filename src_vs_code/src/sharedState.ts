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
 * <p><b>A file that cannot be used is never "empty".</b> One that is gone, damaged or stays unreadable is answered with what this window
 * last read of it, else with the copy in `globalState`, and the person is told. What the person allowed (`isGrant`) is the exception: it
 * counts as not given. A deleted value is a file without the key, never a missing file.</p>
 *
 * <p><b>A read inside a turn of the lease</b> may be written back, so it is never answered with an old value: while Windows refuses the
 * file it is tried again, and when that goes on it throws, and nothing is written.</p>
 */
export interface SharedStateDeps {
  readonly dir: string;
  readonly io: StateFs;
  /** The lease of the storage manager: nested work of its holder runs at once (`leasedQueue.ts`). */
  readonly writes: { run<T>(work: () => Promise<T>): Promise<T>; inside(): boolean };
  /** The copy in `globalState`. */
  readonly copy: (key: string) => unknown;
  /** Told once for each file that could not be used. */
  readonly fault: (name: string, problem: string) => void;
}

type Values = Readonly<Record<string, unknown>>;

/** What this window holds of a file: what it says, and the stamp it had. No stamp: the values did not come from the file. */
interface Held {
  readonly stamp: string | undefined;
  readonly values: Values;
}

/** The pauses between the looks at a file that Windows refuses for a moment (a virus scanner has it open), before a write gives up. */
const READ_PAUSES_MS = [10, 20, 40, 80, 160] as const;
/** For how long a file may refuse plain reads before the person is told. */
const TELL_AFTER_MS = 2_000;

export class SharedState {
  private readonly held = new Map<string, Held>();
  private readonly looked = new Set<string>();
  private readonly told = new Set<string>();
  /** Since when a file could not be read. */
  private readonly refused = new Map<string, number>();
  /** Which name a file is for: its own name is a hash of it, so this never changes. */
  private readonly nameOf = new Map<string, string>();
  private readonly listeners = new Set<(name: string) => void>();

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
      const was = this.insist(name);
      const values = settled(of(was.values), was.values);
      await (was.stamp !== undefined && isSame(values, was.values) ? undefined : this.write(name, values));
    });
  }

  private async write(name: string, values: Values): Promise<void> {
    const file = stateFilePath(this.deps.dir, name);
    await this.deps.io.write(file, JSON.stringify({ v: 1, name, values } satisfies StateFile));
    this.keep(name, { stamp: this.deps.io.stampOf(file), values });
    this.listeners.forEach((listener) => listener(name));
  }

  /** Whether a file of this name was ever written: a key without one has not been moved out of `globalState` yet. */
  hasFile(name: string): boolean {
    return this.deps.io.stampOf(stateFilePath(this.deps.dir, name)) !== undefined;
  }

  /** Told the name of the file after each write of this window. */
  onDidWrite(listener: (name: string) => void): () => void {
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
        return this.nameOf.get(file) ?? this.named(file);
      } catch {
        return []; // it is asked for by its key, and told there
      }
    });
  }

  private named(file: string): string | readonly string[] {
    const name = parseStateFile(this.deps.io.read(file))?.name;
    if (name === undefined) {
      return [];
    }
    this.nameOf.set(file, name);
    return name;
  }

  private look(name: string): Held {
    const held = this.held.get(name);
    if (held !== undefined && this.looked.has(name)) {
      return held;
    }
    this.noteLook(name);
    return this.deps.writes.inside() ? this.insist(name) : this.glance(name);
  }

  private noteLook(name: string): void {
    if (this.looked.size === 0) {
      setImmediate(() => this.looked.clear());
    }
    this.looked.add(name);
  }

  /** A plain read: when the file cannot be read for now, what is known of it. */
  private glance(name: string): Held {
    try {
      return this.read(name);
    } catch (error) {
      this.looked.delete(name);
      const since = this.refused.get(name) ?? Date.now();
      this.refused.set(name, since);
      return Date.now() - since < TELL_AFTER_MS ? this.lastKnown(name) : this.standIn(name, describeError(error));
    }
  }

  /** A read whose value may be written back. It blocks this window for a moment, up to 0.3 s, and then throws. */
  private insist(name: string): Held {
    for (const ms of READ_PAUSES_MS) {
      try {
        return this.read(name);
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      }
    }
    return this.read(name);
  }

  /** The file, from memory while it is the one that was read. Throws when it is there and cannot be read for now. */
  private read(name: string): Held {
    const file = stateFilePath(this.deps.dir, name);
    const stamp = this.deps.io.stampOf(file);
    const held = this.held.get(name);
    if (stamp === undefined) {
      return this.absent(name, held);
    }
    return held?.stamp === stamp ? held : this.load(name, file, stamp);
  }

  /** Never written is usual; a file that this window has read and that is not there any more is not. */
  private absent(name: string, held: Held | undefined): Held {
    return held?.stamp === undefined ? this.lastKnown(name) : this.standIn(name, 'it is gone');
  }

  private load(name: string, file: string, stamp: string): Held {
    const content = parseStateFile(this.deps.io.read(file), name);
    return content === undefined ? this.standIn(name, 'its content is damaged') : this.keep(name, { stamp, values: content.values });
  }

  /** The file as it is now. */
  private keep(name: string, held: Held): Held {
    this.held.set(name, held);
    this.told.delete(name);
    this.refused.delete(name);
    return held;
  }

  /** What is known of a file that cannot be used, said once. It has no stamp, so the next write replaces the file. */
  private standIn(name: string, why: string): Held {
    if (!this.told.has(name)) {
      this.told.add(name);
      this.deps.fault(name, why);
    }
    return { ...this.lastKnown(name), stamp: undefined };
  }

  /** What this window last read, else the copy; of what the person allowed, nothing. */
  private lastKnown(name: string): Held {
    if (isGrant(name)) {
      this.held.delete(name);
      return NOTHING;
    }
    return this.held.get(name) ?? this.copied(name);
  }

  /** Held, so that the same object is handed out until there is a file. */
  private copied(name: string): Held {
    const known = keysOfFile(name).map((key) => [key, this.deps.copy(key)] as const);
    const held = { stamp: undefined, values: Object.fromEntries(known.filter(([, value]) => value !== undefined)) };
    this.held.set(name, held);
    return held;
  }
}

const NOTHING: Held = { stamp: undefined, values: {} };

/** The values as a file gives them back: a changed one is copied through JSON, an unchanged one stays the object it was, and none is `undefined`. */
function settled(next: Values, was: Values): Values {
  const kept = Object.entries(next).filter(([, value]) => value !== undefined);
  return Object.fromEntries(kept.map(([key, value]) => [key, value === was[key] ? value : (JSON.parse(JSON.stringify(value)) as unknown)]));
}

function isSame(a: Values, b: Values): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
