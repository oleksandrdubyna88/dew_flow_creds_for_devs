import * as crypto from 'node:crypto';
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

  async get(name: string): Promise<unknown> {
    for (const ms of PAUSES_MS) {
      try {
        return this.read(name);
      } catch {
        await new Promise((resolve) => setTimeout(resolve, ms));
      }
    }
    return this.read(name);
  }

  put(name: string, value: unknown): Promise<void> {
    return this.io.write(this.fileOf(name), JSON.stringify({ v: 1, name: hashed(name), values: { [VALUE]: value } }));
  }

  private read(name: string): unknown {
    const stamp = this.io.stampOf(this.fileOf(name));
    if (stamp === undefined) {
      return undefined;
    }
    const known = this.known.get(name);
    return known?.stamp === stamp ? known.value : this.load(name, stamp);
  }

  private load(name: string, stamp: string): unknown {
    const value = parseStateFile(this.io.read(this.fileOf(name)), hashed(name))?.values[VALUE];
    this.known.set(name, { stamp, value });
    return value;
  }

  private fileOf(name: string): string {
    return stateFilePath(this.dir, hashed(name));
  }
}

/** A key of the keychain holds the ids of an account and an entry: the files do not repeat them. */
const hashed = (name: string): string => crypto.createHash('sha256').update(name).digest('hex');
