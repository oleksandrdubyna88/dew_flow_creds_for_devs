import * as vscode from 'vscode';
import { describeError } from './describeError';
import { DiagnosticWriter } from './diagnosticWriter';
import { isReattachLine } from './reattachLine';

/**
 * Which entries have a terminal open in this window (#470), kept in the window's own memory (`workspaceState`) so that the next start
 * can open them again (`commands/restoreTerminals.ts`). The way ConnectOtherAIs does it: a tmux terminal is made transient, so VS Code
 * does not bring it back as an empty shell, and nothing has to be matched with a revived tab.
 *
 * <p>A record holds ids, the fingerprint of the approved line and a process id: no name, no line, no secret. It says what was open and
 * is no permission: the line is read from the vault, and its approval from this computer, when it is opened again.</p>
 */
export interface OpenRecord {
  readonly account: string;
  readonly entry: string;
  /** `commandFingerprint` of the text the person approved: a changed line does not run by itself. */
  readonly print: string;
  /** VS Code does not bring this terminal back. */
  readonly transient: boolean;
  /** The process of its shell: the same after a reload of the window, another one after a restart. */
  readonly pid?: number;
}

const OPEN_TERMINALS_KEY = 'credSshManager.openTerminals';
/** A restart of the computer may end a shell before VS Code says that it shuts down, so such an end is believed only after this. */
const GRACE_MS = 10_000;

export function restoreTerminalsOn(): boolean {
  return vscode.workspace.getConfiguration('credSshManager').get<boolean>('restoreTerminals', true);
}

/** Whether a terminal made for this line is opened again by us, and so must not be brought back empty by VS Code. `always`: the person chose so. */
export function comesBack(line: string, always: boolean): boolean {
  return (always || isReattachLine(line)) && restoreTerminalsOn();
}

export type EntryOf = Pick<OpenRecord, 'account' | 'entry'>;

export const keyOf = (record: EntryOf): string => JSON.stringify([record.account, record.entry]);

export class OpenTerminals {
  private records: readonly OpenRecord[];
  /** The terminal of this run that each record stands for. A record without one is from before the start. */
  private readonly owners = new Map<string, vscode.Terminal>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly hooks: readonly vscode.Disposable[];

  constructor(
    private readonly memory: vscode.Memento,
    private readonly log: DiagnosticWriter,
  ) {
    this.records = memory.get<OpenRecord[]>(OPEN_TERMINALS_KEY) ?? [];
    this.hooks = [vscode.window.onDidCloseTerminal((terminal) => this.closed(terminal)), vscode.workspace.onDidChangeConfiguration(() => this.switched())];
  }

  /** What was open before this start and is not open again. */
  pending(): readonly OpenRecord[] {
    return this.records.filter((record) => !this.owners.has(keyOf(record)));
  }

  /** The entries of `account` that have a terminal of this run. */
  openIn(account: string): readonly string[] {
    return this.records.filter((record) => record.account === account && this.owners.has(keyOf(record))).map((record) => record.entry);
  }

  /** The entry's line was typed into `terminal`. */
  typed(entry: Pick<OpenRecord, 'account' | 'entry' | 'print'>, terminal: vscode.Terminal): void {
    if (!restoreTerminalsOn()) {
      this.clear();
      return;
    }
    this.follow({ ...entry, transient: (terminal.creationOptions as vscode.TerminalOptions).isTransient === true }, terminal);
    void pidOf(terminal).then((pid) => this.identified(keyOf(entry), terminal, pid));
  }

  /** `record` stands for `terminal` from now on: in its old place, or last. */
  follow(record: OpenRecord, terminal: vscode.Terminal): void {
    const key = keyOf(record);
    this.owners.set(key, terminal);
    const known = this.records.some((other) => keyOf(other) === key);
    this.save(known ? this.records.map((other) => (keyOf(other) === key ? record : other)) : [...this.records, record]);
  }

  forget(record: EntryOf): void {
    const key = keyOf(record);
    this.owners.delete(key);
    this.save(this.records.filter((other) => keyOf(other) !== key));
  }

  clear(): void {
    this.owners.clear();
    if (this.records.length > 0) {
      this.save([]);
    }
  }

  dispose(): void {
    this.hooks.forEach((hook) => hook.dispose());
    this.timers.forEach((timer) => clearTimeout(timer));
  }

  private switched(): void {
    if (!restoreTerminalsOn()) {
      this.clear();
    }
  }

  private identified(key: string, terminal: vscode.Terminal, pid: number | undefined): void {
    if (pid !== undefined && this.owners.get(key) === terminal) {
      this.save(this.records.map((record) => (keyOf(record) === key ? { ...record, pid } : record)));
    }
  }

  private closed(terminal: vscode.Terminal): void {
    // More than one: entries of two accounts with one title share a tab.
    this.records.filter((one) => this.owners.get(keyOf(one)) === terminal).forEach((record) => this.ended(record, terminal));
  }

  private ended(record: OpenRecord, terminal: vscode.Terminal): void {
    const end = endOf(terminal.exitStatus);
    if (end === 'closed') {
      this.forget(record);
    } else if (end === 'odd') {
      this.forgetSoon(record, terminal);
    }
  }

  /** Unless a newer terminal of the entry has taken its place by then. */
  private forgetSoon(record: OpenRecord, terminal: vscode.Terminal): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.owners.get(keyOf(record)) === terminal) {
        this.forget(record);
      }
    }, GRACE_MS);
    this.timers.add(timer);
  }

  private save(records: readonly OpenRecord[]): void {
    this.records = records;
    Promise.resolve(this.memory.update(OPEN_TERMINALS_KEY, records)).catch((error: unknown) => {
      this.log.warn('terminals', `the list of open terminals was not saved: ${describeError(error)}`);
    });
  }
}

/** Its process id; `undefined` also when its shell never started. */
export function pidOf(terminal: vscode.Terminal): Promise<number | undefined> {
  return Promise.resolve(terminal.processId).catch(() => undefined);
}

type End = 'closed' | 'shutdown' | 'odd';

const NOT_SAID = { code: undefined, reason: undefined };

/** `closed`: the person or an extension closed it, or its shell ended well. `shutdown`: the window went. `odd`: anything else. */
function endOf(status: vscode.TerminalExitStatus | undefined): End {
  const { code, reason } = status ?? NOT_SAID;
  const { Extension, Process, Shutdown, User } = vscode.TerminalExitReason;
  const ends = new Map<vscode.TerminalExitReason | undefined, End>([
    [Shutdown, 'shutdown'],
    [User, 'closed'],
    [Extension, 'closed'],
    [Process, code === 0 ? 'closed' : 'odd'],
  ]);
  return ends.get(reason) ?? 'odd';
}
