/**
 * `globalState` as VS Code keeps it, late (#582): ONE stored value, of which every window holds its own copy. A window sends the whole copy
 * with any write, and hears of another window's only when the test lets it. Measured on Windows: 0.2 to 0.6 s later.
 */
export interface LateWindow {
  keys(): readonly string[];
  get<T>(key: string, fallback?: T): T | undefined;
  update(key: string, value: unknown): Promise<void>;
  /** The newest stored value arrives in this window. */
  hear(): void;
}

const copyOf = (value: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

export class LateGlobalState {
  private stored: Record<string, unknown> = {};

  /** A window opens: it starts with what is stored. */
  open(): LateWindow {
    let mine = copyOf(this.stored);
    let sending: Promise<void> | undefined;
    const send = (): Promise<void> =>
      new Promise((sent) =>
        setImmediate(() => {
          sending = undefined;
          this.stored = copyOf(mine);
          sent();
        }),
      );
    return {
      keys: () => Object.keys(mine),
      get: <T>(key: string, fallback?: T) => (mine[key] as T | undefined) ?? fallback,
      update: (key, value) => {
        mine = { ...mine, [key]: value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown) };
        if (value === undefined) {
          delete mine[key];
        }
        sending ??= send();
        return sending;
      },
      hear: () => void (mine = copyOf(this.stored)),
    };
  }
}
