import { StateFile, StateFs, parseStateFile, stateFilePath } from './stateFile';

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
  /** What was read, by the file, while that stays the one it was read from. */
  private readonly known = new Map<string, { readonly stamp: string; readonly content: StateFile | undefined }>();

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
  }

  /** The names of the files that are there, without the damaged ones. Between two files the window gets on with its other work. */
  async names(): Promise<readonly string[]> {
    const found: string[] = [];
    const files = this.io.list(this.dir);
    [...this.known.keys()].filter((file) => !files.includes(file)).forEach((file) => this.known.delete(file));
    for (const file of files) {
      found.push(...[(await triedAgain(() => this.content(file)))?.name].filter((name) => name !== undefined));
      await new Promise((resolve) => setImmediate(resolve));
    }
    return found;
  }

  private read(name: string): unknown {
    const content = this.content(stateFilePath(this.dir, name));
    return content?.name === name ? content.values[VALUE] : undefined;
  }

  private content(file: string): StateFile | undefined {
    const stamp = this.io.stampOf(file);
    if (stamp === undefined) {
      this.known.delete(file);
      return undefined;
    }
    const known = this.known.get(file);
    return known?.stamp === stamp ? known.content : this.load(file, stamp);
  }

  private load(file: string, stamp: string): StateFile | undefined {
    const content = parseStateFile(this.io.read(file));
    this.known.set(file, { stamp, content });
    return content;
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
