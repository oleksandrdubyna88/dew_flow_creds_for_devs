import { StateFs, parseStateFile, stateFilePath } from './stateFile';

/** The pauses between the looks at a file that Windows refuses for a moment. */
const PAUSES_MS = [10, 20, 40, 80, 160] as const;
const VALUE = 'value';

/**
 * Small files of one value each, which every window of the profile sees at once (`freshSecrets.ts`, #582). `vscode`-free.
 *
 * <p>A file that is not there or is damaged says nothing. One that stays unreadable is an error and never "nothing": what it would have
 * said may be that a value is old.</p>
 */
export class RecordFiles {
  /** What was read, while the file stays the one it was read from: the same object is handed out. */
  private readonly known = new Map<string, { readonly stamp: string; readonly value: unknown }>();

  constructor(
    private readonly dir: string,
    private readonly io: StateFs,
  ) {}

  get(name: string): Promise<unknown> {
    return triedAgain(() => this.read(name));
  }

  put(name: string, value: unknown): Promise<void> {
    return this.io.write(stateFilePath(this.dir, name), JSON.stringify({ v: 1, name, values: { [VALUE]: value } }));
  }

  async remove(name: string): Promise<void> {
    await triedAgain(() => this.io.remove(stateFilePath(this.dir, name)));
    this.known.delete(name);
  }

  /** The names of the files that are there. */
  async names(): Promise<readonly string[]> {
    const found = await Promise.all(this.io.list(this.dir).map((file) => triedAgain(() => this.nameOf(file))));
    return found.filter((name) => name !== undefined);
  }

  /** Nothing for a damaged file, and for one that another window has removed since the folder was listed. */
  private nameOf(file: string): string | undefined {
    return this.io.stampOf(file) === undefined ? undefined : parseStateFile(this.io.read(file))?.name;
  }

  private read(name: string): unknown {
    const stamp = this.io.stampOf(stateFilePath(this.dir, name));
    if (stamp === undefined) {
      return undefined;
    }
    const known = this.known.get(name);
    return known?.stamp === stamp ? known.value : this.load(name, stamp);
  }

  private load(name: string, stamp: string): unknown {
    const value = parseStateFile(this.io.read(stateFilePath(this.dir, name)), name)?.values[VALUE];
    this.known.set(name, { stamp, value });
    return value;
  }
}

async function triedAgain<T>(work: () => T): Promise<T> {
  for (const ms of PAUSES_MS) {
    try {
      return work();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
  }
  return work();
}
