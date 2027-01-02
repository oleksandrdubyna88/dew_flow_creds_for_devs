/**
 * `SecretStorage` as VS Code keeps it, late (#582): a window sees its own `store` at once, and another window's only when the test lets it
 * hear. Measured on Windows: 0.2 to 0.6 s later.
 */
export interface LateSecrets {
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  onDidChange(listener: (event: { key: string }) => void): { dispose(): void };
  /** What is stored arrives in this window. */
  hear(): void;
}

export class LateKeychain {
  private readonly stored = new Map<string, string>();
  /** The next write of any window fails, as when the system's keychain is locked. */
  refuses = false;
  /** The key of every write, in order. */
  readonly written: string[] = [];

  /** A window opens: it starts with what is stored. */
  open(): LateSecrets {
    let mine = new Map(this.stored);
    const listeners = new Set<(event: { key: string }) => void>();
    const write = (key: string, value: string | undefined): Promise<void> => {
      if (this.refuses) {
        this.refuses = false;
        return Promise.reject(new Error('the keychain is locked'));
      }
      this.written.push(key);
      for (const map of [mine, this.stored]) {
        value === undefined ? map.delete(key) : map.set(key, value);
      }
      return Promise.resolve();
    };
    return {
      get: (key) => Promise.resolve(mine.get(key)),
      store: write,
      delete: (key) => write(key, undefined),
      onDidChange: (listener) => (listeners.add(listener), { dispose: () => listeners.delete(listener) }),
      hear: () => {
        const was = mine;
        mine = new Map(this.stored);
        const changed = [...new Set([...was.keys(), ...mine.keys()])].filter((key) => was.get(key) !== mine.get(key));
        changed.forEach((key) => listeners.forEach((listener) => listener({ key })));
      },
    };
  }
}
