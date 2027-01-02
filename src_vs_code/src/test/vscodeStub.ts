import Module from 'node:module';
import { withInputBoxes } from './inputBoxStub';

/**
 * Loading a `vscode`-importing module under a stub, in one place.
 *
 * <p>Twelve test files carry their own copy of this `Module._load` dance, and the copies have
 * already drifted — some stub `EventEmitter`, some do not; some fake `workspace`, some
 * `window`. That was fine when there were three; it is the reason a change to what a module
 * needs from `vscode` now means editing a dozen files and finding out one by one which of them
 * you missed. New tests use this; the existing ones are left alone rather than churned, and
 * can adopt it whenever they are next touched for a reason of their own.</p>
 *
 * <p>Not named `*.test.ts`, so the runner's `out/test/*.test.js` glob never treats it as a
 * suite with no tests in it.</p>
 */
export function loadWithVscode<T>(
  request: string,
  stub: Record<string, unknown>,
  /**
   * Extra modules to substitute, keyed by the request string the module under test WRITES
   * (`'./sshCredential'`, not a resolved path). For the few modules whose whole job is
   * orchestrating other modules — open this, write that, then wipe it — the sequence is the
   * behaviour, and it cannot be observed without standing in for the collaborators.
   */
  mocks: Record<string, unknown> = {},
): T {
  return loadEachWithVscode([request], stub, mocks)[0] as T;
}

/**
 * Several modules under ONE stub, into ONE graph — for a test that drives a flow across modules which
 * share state (`pinSession`'s grants, `pinAttempts`' counts).
 *
 * <p>`loadWithVscode` evicts the whole graph on every call, so two calls in a row leave the first
 * module holding one `pinSession` and the second another: a PIN the first door granted is then
 * invisible to the second surface, and the test reads that as a defect. Loaded here, every request
 * comes out of the same eviction, and a plain `require` of a pure module afterwards answers the same
 * instance they captured.</p>
 */
export function loadEachWithVscode(
  requests: readonly string[],
  stub: Record<string, unknown>,
  mocks: Record<string, unknown> = {},
): unknown[] {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  withInputBoxes(stub);
  stub.extensions ??= { getExtension: (): undefined => undefined };
  // The WHOLE graph is evicted, not just the requested module, because `require` is cached
  // and these modules capture `vscode` at import time.
  //
  // Evicting only the top module is not enough and fails in a way that looks like a code bug:
  // `transportFactory` imports `nasPaths`, so a freshly-loaded factory would still consult the
  // `nasPaths` copy bound to an EARLIER stub, read a location from settings that are no longer
  // the test's, and route to the wrong transport. The first version of this helper did exactly
  // that, and the tests it broke read as routing defects rather than as a stale cache.
  evictOwnModules(require.resolve(requests[0]));
  loader._load = function patched(name: string, ...rest: unknown[]): unknown {
    if (name === 'vscode') {
      return stub;
    }
    return name in mocks ? mocks[name] : original.call(this, name, ...rest);
  };
  try {
    return requests.map((request) => require(request) as unknown);
  } finally {
    loader._load = original;
  }
}

/**
 * Drop every one of OUR compiled modules from the require cache, so the next load rebuilds
 * the dependency graph against the stub about to be installed. Anything outside the build
 * output — node built-ins, dependencies — is left cached, since none of it reads `vscode`.
 */
function buildOutputDir(resolvedEntry: string): string {
  const marker = resolvedEntry.includes('\\') ? '\\out\\' : '/out/';
  const at = resolvedEntry.lastIndexOf(marker);
  return at < 0 ? '' : resolvedEntry.slice(0, at + marker.length);
}

function evictOwnModules(resolvedEntry: string): void {
  const outDir = buildOutputDir(resolvedEntry);
  const ours = Object.keys(require.cache).filter((key) => outDir !== '' && key.startsWith(outDir));
  for (const key of ours.length > 0 ? ours : [resolvedEntry]) {
    delete require.cache[key];
  }
}

export interface ConfigStub {
  /** What `workspace.getConfiguration(section)` answers, by setting key. */
  values: Record<string, unknown>;
  /** Every `update(key, value, target)` this run performed, in order. */
  updates: { key: string; value: unknown; target: unknown }[];
  workspace: {
    getConfiguration(section: string): unknown;
    onDidChangeConfiguration(listener: (e: unknown) => void): { dispose(): void };
  };
  /** The section names asked for, so a test can prove a module reads its own. */
  sections: string[];
}

/**
 * A `workspace.getConfiguration` that answers from a plain object and records writes.
 *
 * <p>`update` writes back into `values` as well as recording, because the modules under test
 * read-modify-write a settings map — a stub that only recorded would make the second call in a
 * test see the first call's absence and quietly test the wrong thing.</p>
 */
export function configStub(values: Record<string, unknown> = {}): ConfigStub {
  const stub: ConfigStub = {
    values: { ...values },
    updates: [],
    sections: [],
    workspace: {
      getConfiguration(section: string): unknown {
        stub.sections.push(section);
        return {
          get<T>(key: string, fallback: T): T {
            return (stub.values[key] as T | undefined) ?? fallback;
          },
          update(key: string, value: unknown, target: unknown): Promise<void> {
            stub.updates.push({ key, value, target });
            stub.values[key] = value;
            return Promise.resolve();
          },
        };
      },
      // T28 subscribes pages to setting changes; tests need only a disposable.
      onDidChangeConfiguration(): { dispose(): void } {
        return { dispose: (): void => undefined };
      },
    },
  };
  return stub;
}

/**
 * A working `vscode.EventEmitter` — the real semantics, not a recorder.
 *
 * <p>A module that builds a `Pseudoterminal` hands VS Code `emitter.event` and then fires
 * through the emitter; a stub that only recorded `fire` calls would test nothing about what
 * actually reaches the screen. This one delivers to its listeners, so a test can subscribe
 * exactly as VS Code does and read the terminal's output.</p>
 */
export class StubEventEmitter<T> {
  /** What listeners threw, in order — VS Code reports these to its error handler and carries on; so does this. */
  static readonly reported: Error[] = [];

  private readonly listeners: ((value: T) => void)[] = [];

  /** How many listeners are registered now: a disposed one is no longer counted. */
  get listenerCount(): number {
    return this.listeners.length;
  }

  readonly event = (listener: (value: T) => void): { dispose(): void } => {
    this.listeners.push(listener);
    return {
      dispose: (): void => {
        const at = this.listeners.indexOf(listener);
        if (at >= 0) {
          this.listeners.splice(at, 1);
        }
      },
    };
  };

  /**
   * Every listener hears the event, whatever an earlier one threw — VS Code's Emitter catches per listener and
   * reports the error afterwards, and a stub that let the first throw end the loop would hide the one ordering
   * that matters: a failing subscriber registered BEFORE the one under test (E2.1 review). The errors are kept
   * in {@link StubEventEmitter.reported}, so a test can still see that one was thrown.
   */
  fire(value: T): void {
    const failures: Error[] = [];
    for (const listener of [...this.listeners]) {
      try {
        listener(value);
      } catch (error) {
        failures.push(error instanceof Error ? error : new Error(String(error)));
      }
    }
    StubEventEmitter.reported.push(...failures);
  }

  dispose(): void {
    this.listeners.length = 0;
  }
}

/** The `vscode.CancellationToken` a `StubCancellationTokenSource` hands out. */
export interface StubCancellationToken {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(listener: () => void): { dispose(): void };
}

/**
 * A working `vscode.CancellationTokenSource` — the real semantics, not a recorder: `cancel()` flips the
 * token and delivers to its listeners, once, so a stubbed `showInputBox` can close the way VS Code closes
 * a box whose token is cancelled. `disposed` says whether the owner cleaned up after itself.
 */
export class StubCancellationTokenSource {
  private cancelled = false;
  private readonly emitter = new StubEventEmitter<void>();
  disposed = false;

  readonly token: StubCancellationToken = {
    isCancellationRequested: false,
    onCancellationRequested: (listener) => this.emitter.event(listener),
  };

  cancel(): void {
    if (!this.cancelled) {
      this.cancelled = true;
      (this.token as { isCancellationRequested: boolean }).isCancellationRequested = true;
      this.emitter.fire();
    }
  }

  dispose(): void {
    this.disposed = true;
  }
}

/** The handful of `vscode` values a settings-reading module touches. */
export function settingsVscode(config: ConfigStub): Record<string, unknown> {
  return {
    workspace: config.workspace,
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    Uri: { file: (p: string): { fsPath: string } => ({ fsPath: p }) },
  };
}
