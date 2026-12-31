import * as vscode from 'vscode';
import { commandFingerprint, isCommandTrusted } from '../commandTrust';
import { DependencyRunRequest, dependencyRequest, quietChain, withSshSteps } from '../dependencyRunHost';
import { describeError } from '../describeError';
import { FolderRow, LineRow, NotRunRow, approvalOf, goneBeforeTyping, planFolderRun, reasonGroups, rowLabel } from '../folderRun';
import { chainsCheckedAgain, inForbiddenPlace } from '../folderRunList';
import { parentFolderOf } from '../moveGate';
import { OpenRecord, restoreTerminalsOn } from '../openTerminals';
import { liveTerminalsOfEntry } from '../pinnedTerminal';
import { isReattachLine } from '../reattachLine';
import { untouched } from '../terminalActivityTracker';
import { entryTerminalKey } from '../terminalTitles';
import { escapeControl } from '../transitSecretReport';
import type { TreeNode } from '../types';
import { Chosen, RunGroup, factsOf, isSignedIn, runChosen, runGate } from './folderRunCommand';
import type { RunCommandsHost } from './runCommands';

/**
 * Opening the terminals of entries again after a reload or a restart of VS Code (#470), with the folder run's launcher.
 *
 * <p>It runs once the vaults are open, whenever the extension starts. By itself it opens only an entry whose line does nothing but
 * re-attach to tmux and whose dependencies, if it runs them first, are all approved. What else was open is offered in one notice. A line
 * that changed, or that is not approved on this computer, is named and not run.</p>
 *
 * <p>Judged from the vault as it is now, and once more when *Run These* is pressed. An entry leaves the list of what is still to open
 * (`OpenTerminals.pending`) when its line is typed, so a lock in the middle and an unlock later open nothing twice.</p>
 */
export function registerRestore(host: RunCommandsHost): void {
  const restore = new Restore(host);
  host.context.subscriptions.push(host.vaultKeys.onDidUnlock(() => restore.run()));
  if (!host.vaultKeys.isLocked()) {
    restore.run();
  }
}

export const RUN_THESE = 'Run These';

const GROUP_NAME = 'Terminals that were open';
/** VS Code brings its own tabs back in the background: what has none by then had none. */
const TABS_ARE_BACK_MS = 5_000;
const PID_MS = 2_000;
const NAMES_SHOWN = 10;

type Pids = ReadonlyMap<vscode.Terminal, number | undefined>;

type Verdict =
  | { readonly kind: 'gone' }
  | { readonly kind: 'running'; readonly terminal: vscode.Terminal }
  | { readonly kind: 'refused'; readonly row: NotRunRow }
  | { readonly kind: 'alone' | 'offer'; readonly row: LineRow; readonly live: readonly vscode.Terminal[] };

type Judged<V extends Verdict = Verdict> = { readonly record: OpenRecord; readonly verdict: V };
type Runnable = Judged<Extract<Verdict, { row: LineRow }>>;
type Refused = Judged<Extract<Verdict, { kind: 'refused' }>>;

const isRunnable = (one: Judged): one is Runnable => one.verdict.kind === 'alone' || one.verdict.kind === 'offer';
const isRefused = (one: Judged): one is Refused => one.verdict.kind === 'refused';

const GONE: Verdict = { kind: 'gone' };

class Restore {
  private readonly startedAt = Date.now();
  private readonly offered = new Set<string>();
  /** Dependencies that this restore ran, by entry id: not a second time, whatever else needs them. */
  private readonly ran = new Set<string>();
  private running = false;
  private again = false;

  constructor(private readonly host: RunCommandsHost) {}

  run(): void {
    this.again = true;
    if (!this.running) {
      this.running = true;
      void this.passes().finally(() => (this.running = false));
    }
  }

  private async passes(): Promise<void> {
    while (this.again) {
      this.again = false;
      await this.pass().catch((error: unknown) => this.host.log.warn('terminals', `the open terminals were not restored: ${describeError(error)}`));
    }
  }

  private async pass(): Promise<void> {
    if (!restoreTerminalsOn()) {
      this.host.openTerminals.clear();
      return;
    }
    const ours = this.judged(this.pending(true), new Map());
    const alone = ours.filter(isRunnable).filter((one) => one.verdict.kind === 'alone');
    await this.eachAccount(alone, { closing: false, background: true });
    const others = await this.tabsOfVsCode();
    if (!this.stopped()) {
      void this.offer([...ours, ...others]);
    }
  }

  /** Locked, or locked and open again meanwhile: then the next pass goes on with what is left. */
  private stopped(): boolean {
    return this.again || this.host.vaultKeys.isLocked();
  }

  private pending(transient: boolean): readonly OpenRecord[] {
    return this.host.openTerminals.pending().filter((record) => record.transient === transient && !this.offered.has(record.entry));
  }

  /** What was open in terminals that VS Code brings back itself: after a reload they run on, after a restart they are empty shells. */
  private async tabsOfVsCode(): Promise<readonly Judged[]> {
    if (this.pending(false).length === 0) {
      return [];
    }
    await sleep(this.startedAt + TABS_ARE_BACK_MS - Date.now());
    const pids = await pidsNow();
    return this.stopped() ? [] : this.judged(this.pending(false), pids);
  }

  /** Each record judged; what is gone is forgotten and what still runs is followed. */
  private judged(records: readonly OpenRecord[], pids: Pids, wanted = false): readonly Judged[] {
    const all = records.map((record) => ({ record, verdict: judge(this.host, record, { pids, wanted, ran: this.ran }) }));
    all.forEach(({ record, verdict }) => settle(this.host, record, verdict));
    return all;
  }

  /** Today's launcher, one run per account: its dependencies first, then every line in order. */
  private async eachAccount(all: readonly Judged[], how: Pick<Chosen, 'closing' | 'background'>, oldTabs: ReadonlyMap<string, vscode.Terminal> = new Map()): Promise<void> {
    const entries = all.filter((one) => isRunnable(one) || isRefused(one));
    for (const accountId of new Set(entries.map(({ record }) => record.account))) {
      const own = entries.filter(({ record }) => record.account === accountId);
      const group: RunGroup = { accountId, name: GROUP_NAME };
      const gate = runGate(this.host, group, () => (isSignedIn(this.host, accountId) ? undefined : goneBeforeTyping(GROUP_NAME)));
      const rows = own.flatMap(({ verdict }): FolderRow[] => ('row' in verdict ? [verdict.row] : []));
      const exclude = new Set([...rows.map((row) => row.id), ...this.ran, ...this.host.openTerminals.openIn(accountId)]);
      const chosen: Chosen = { ...how, ...tabsOf(own, oldTabs), gate, stepTyped: (id) => void this.ran.add(id) };
      await runChosen(this.host, group, { rows, subfolders: [], directIds: exclude }, chosen).finally(() => gate.dispose());
    }
  }

  /** One notice for all that the person has to decide or to know. Closing it forgets what it named. */
  private async offer(all: readonly Judged[]): Promise<void> {
    const refused = all.filter(isRefused);
    refused.forEach(({ record }) => this.host.openTerminals.forget(record));
    const asked = this.stillPending(all.filter(isRunnable));
    if (refused.length + asked.length === 0) {
      return;
    }
    const oldTabs = new Map(asked.flatMap(({ record, verdict }) => (isRevivedAlone(verdict.live) ? [[record.entry, verdict.live[0]] as const] : [])));
    asked.forEach(({ record }) => this.offered.add(record.entry));
    const choice = await vscode.window.showInformationMessage(restoreNotice(asked.map((one) => one.verdict.row), refused.map((one) => one.verdict.row)), ...(asked.length > 0 ? [RUN_THESE] : []));
    asked.forEach(({ record }) => this.offered.delete(record.entry));
    const left = this.stillPending(asked).map(({ record }) => record);
    if (choice === RUN_THESE) {
      await this.runThese(left, oldTabs);
    } else {
      left.forEach((record) => this.host.openTerminals.forget(record));
    }
  }

  /** Not opened meanwhile, by the person or as a dependency; the latter is over, so it is forgotten. */
  private stillPending(entries: readonly Runnable[]): readonly Runnable[] {
    entries.filter(({ record }) => this.ran.has(record.entry)).forEach(({ record }) => this.host.openTerminals.forget(record));
    const pending = new Set(this.host.openTerminals.pending().map((record) => record.entry));
    return entries.filter(({ record }) => pending.has(record.entry));
  }

  private async runThese(records: readonly OpenRecord[], oldTabs: ReadonlyMap<string, vscode.Terminal>): Promise<void> {
    const pids = await pidsNow();
    const entries = this.judged(records, pids, true);
    await this.eachAccount(entries, { closing: true }, oldTabs);
    entries.filter(isRefused).forEach(({ record }) => this.host.openTerminals.forget(record));
  }
}

/** What a verdict means for the window's record, whoever asked. */
function settle(host: RunCommandsHost, record: OpenRecord, verdict: Verdict): void {
  if (verdict.kind === 'gone') {
    host.openTerminals.forget(record);
  } else if (verdict.kind === 'running') {
    host.openTerminals.follow(record, verdict.terminal);
  }
}

interface Asked {
  readonly pids: Pids;
  /** The person pressed *Run These*: an entry whose empty tab they closed meanwhile is still wanted. */
  readonly wanted: boolean;
  readonly ran: ReadonlySet<string>;
}

function judge(host: RunCommandsHost, record: OpenRecord, asked: Asked): Verdict {
  const nodeOf = (id: string): TreeNode | undefined => host.storage.getNode(record.account, id);
  const node = nodeOf(record.entry);
  return node === undefined || inForbiddenPlace(node, nodeOf) ? GONE : judgeNode(host, record, node, asked);
}

function judgeNode(host: RunCommandsHost, record: OpenRecord, node: TreeNode, asked: Asked): Verdict {
  const folder = parentFolderOf(host.storage, record.account, node);
  const live = liveTerminalsOfEntry(entryTerminalKey(node.details?.name ?? node.name, folder));
  return tabVerdict(record, live, asked) ?? lineVerdict(host, record, rowOf(host, record, node, folder), live, asked);
}

/** What the open tabs of the entry's title already decide, or `undefined`. */
function tabVerdict(record: OpenRecord, live: readonly vscode.Terminal[], { pids, wanted }: Asked): Verdict | undefined {
  if (record.transient) {
    return runningOr(live.find((terminal) => !isRevived(terminal)), undefined);
  }
  if (live.length === 0) {
    return wanted ? undefined : GONE;
  }
  return processVerdict(record, live, pids);
}

/** The same process after a reload; one that is not known to be another may be the running one, so it is left alone. */
function processVerdict(record: OpenRecord, live: readonly vscode.Terminal[], pids: Pids): Verdict | undefined {
  const known = [record.pid, ...live.map((terminal) => pids.get(terminal))].every((pid) => pid !== undefined);
  return known ? runningOr(live.find((terminal) => pids.get(terminal) === record.pid), undefined) : GONE;
}

const runningOr = (terminal: vscode.Terminal | undefined, otherwise: Verdict | undefined): Verdict | undefined => (terminal === undefined ? otherwise : { kind: 'running', terminal });

/** The entry's row by the folder run's own rules, among its siblings: two of one name share a terminal, and neither runs. */
function rowOf(host: RunCommandsHost, record: OpenRecord, node: TreeNode, folder: TreeNode | undefined): FolderRow {
  const { rows } = planFolderRun(host.storage.getChildren(record.account, node.parentId ?? null), factsOf(host, record.account, folder));
  const row = rows.find((one) => one.id === node.id) ?? { kind: 'notRun', id: node.id, name: node.name, reason: 'it is no longer in the vault' };
  const labelled = folder === undefined ? row : { ...row, label: `${folder.name} / ${row.name}` };
  return chainsCheckedAgain([labelled], (id) => host.storage.getNode(record.account, id))[0];
}

function lineVerdict(host: RunCommandsHost, record: OpenRecord, row: FolderRow, live: readonly vscode.Terminal[], asked: Asked): Verdict {
  if (row.kind === 'notRun') {
    return { kind: 'refused', row };
  }
  const reason = changedReason(host, record, row);
  return reason === undefined
    ? { kind: runsAlone(host, record, row, asked) ? 'alone' : 'offer', row, live }
    : { kind: 'refused', row: { kind: 'notRun', id: row.id, name: row.name, label: row.label, reason } };
}

function changedReason(host: RunCommandsHost, record: OpenRecord, row: LineRow): string | undefined {
  const { line } = approvalOf(row);
  if (commandFingerprint(row.id, line) !== record.print) {
    return 'its command changed since it was opened';
  }
  return isCommandTrusted(host.context.globalState, row.id, line) ? undefined : 'its command is not approved on this computer';
}

/** The owner's rules: only a re-attach, not over SSH, and only a chain that asks nothing. */
function runsAlone(host: RunCommandsHost, record: OpenRecord, row: LineRow, { ran }: Asked): boolean {
  const isOurs = [record.transient, row.kind === 'run', row.remote === undefined, isReattachLine(row.line)].every(Boolean);
  return isOurs && quietChain(chainOf(host, record, row, ran)) !== undefined;
}

function chainOf(host: RunCommandsHost, { account }: OpenRecord, row: LineRow, ran: ReadonlySet<string>): DependencyRunRequest {
  const exclude = new Set([...ran, ...host.openTerminals.openIn(account)]);
  return withSshSteps(dependencyRequest(host.storage, account, [row.details], GROUP_NAME, host.context.globalState, exclude), host.sshRoad, account, host.storage);
}

/** A tab that VS Code brought back carries no name in its options (measured in #470); one that an extension made in this run does. */
const isRevived = (terminal: vscode.Terminal): boolean => (terminal.creationOptions as vscode.TerminalOptions).name === undefined;

const isRevivedAlone = (live: readonly vscode.Terminal[]): boolean => live.length === 1 && isRevived(live[0]);

/**
 * Which tab of each row is closed for its new terminal: the one noted when the notice was shown, if it is still the only one and nothing was
 * started in it. Any other stays open beside the new terminal.
 */
function tabsOf(entries: readonly Judged[], oldTabs: ReadonlyMap<string, vscode.Terminal>): Pick<Chosen, 'snapshot' | 'beside'> {
  const rows = entries.filter(isRunnable).map(({ record, verdict: { live } }) => {
    const isOldTab = (terminal: vscode.Terminal): boolean => live.length === 1 && terminal === oldTabs.get(record.entry) && untouched(terminal);
    return { id: record.entry, close: live.filter(isOldTab), live };
  });
  return { snapshot: new Map(rows.map((row) => [row.id, row.close])), beside: new Set(rows.flatMap((row) => row.live)) };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** The process id of every terminal: VS Code tells it a little after the tab is there. */
async function pidsNow(): Promise<Pids> {
  const terminals = [...vscode.window.terminals];
  const ids = await Promise.all(terminals.map((terminal) => Promise.race([terminal.processId, sleep(PID_MS).then(() => undefined)])));
  return new Map(terminals.map((terminal, i) => [terminal, ids[i]]));
}

function restoreNotice(asked: readonly LineRow[], refused: readonly NotRunRow[]): string {
  const names = asked.map((row) => escapeControl(rowLabel(row)));
  const more = names.length > NAMES_SHOWN ? ` and ${names.length - NAMES_SHOWN} more` : '';
  return [
    names.length > 0 ? `Not started by itself: ${names.slice(0, NAMES_SHOWN).join(', ')}${more}.` : '',
    refused.length > 0 ? `Not opened again: ${reasonGroups(refused.map((row) => ({ name: rowLabel(row), reason: row.reason }))).join('; ')}.` : '',
  ].filter((part) => part !== '').join(' ');
}
