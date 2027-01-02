import * as vscode from 'vscode';
import { commandFingerprint, isCommandTrusted } from '../commandTrust';
import { DependencyRunRequest, dependencyRequest, quietChain, withSshSteps } from '../dependencyRunHost';
import { describeError } from '../describeError';
import { FolderPlan, FolderRow, LineRow, NotRunRow, accountRuns, approvalOf, goneBeforeTyping, lockedBeforeTyping, planFolderRun, reasonGroups, rowLabel } from '../folderRun';
import { chainsCheckedAgain, inForbiddenPlace } from '../folderRunList';
import { parentFolderOf } from '../moveGate';
import { EntryOf, OpenRecord, keyOf, pidOf, restoreTerminalsOn } from '../openTerminals';
import { liveTerminalsOfEntry } from '../pinnedTerminal';
import { isReattachLine } from '../reattachLine';
import { untouched } from '../terminalActivityTracker';
import { entryTerminalKey } from '../terminalTitles';
import { escapeControl } from '../transitSecretReport';
import type { TreeNode } from '../types';
import { Chosen, factsOf, isSignedIn, runChosen, runGate } from './folderRunCommand';
import type { RunCommandsHost } from './runCommands';

/**
 * Opening the terminals of entries again after a reload or a restart of VS Code (#470), with the folder run's launcher.
 *
 * <p>It runs once the vaults are open, whenever the extension starts. By itself it opens only an entry whose line does nothing but
 * re-attach to tmux, or keeps Claude Code in tmux (#593), or one the person chose with *Always Run These* (`alwaysRun.ts`), and only when its dependencies, if it runs them
 * first, are all approved. What else was open is offered in one notice. A line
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
/** Runs them, and from now on those on this computer run by themselves, unless a dependency needs a question. */
export const ALWAYS_RUN_THESE = 'Always Run These';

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

/** How a run of the launcher is made: by itself after the start, or on *Run These*. */
interface How extends Pick<Chosen, 'closing' | 'background'> {
  readonly pids: Pids;
  readonly wanted: boolean;
  /** The empty tab of an entry that was noted when the notice was shown, by the record's key. */
  readonly oldTabs: ReadonlyMap<string, vscode.Terminal>;
}

class Restore {
  private readonly startedAt = Date.now();
  /** In a notice that is open, or being run from it: no pass takes them. */
  private readonly offered = new Set<string>();
  /** Entries that this restore ran well as a dependency: not a second time, whatever else needs them. */
  private readonly ran = new Map<string, EntryOf>();
  /** One thing at a time: a pass, or what *Run These* started. */
  private turn: Promise<void> = Promise.resolve();
  private again = false;

  constructor(private readonly host: RunCommandsHost) {}

  run(): void {
    this.again = true;
    void this.inTurn(() => this.pass());
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    this.turn = this.turn.then(work).catch((error: unknown) => this.host.log.warn('terminals', `the open terminals were not restored: ${describeError(error)}`));
    return this.turn;
  }

  private async pass(): Promise<void> {
    this.again = false;
    if (!restoreTerminalsOn()) {
      this.host.openTerminals.clear();
      return;
    }
    if (this.host.vaultKeys.isLocked()) {
      return;
    }
    await this.launchAlone(this.judged(this.pending().filter((record) => record.transient)));
    const pids = await this.tabsAreBack();
    await this.launchInTabs(pids);
    if (!this.stopped()) {
      void this.offer(this.judged(this.pending(), { pids })).catch((error: unknown) => this.host.log.warn('terminals', `the open terminals were not offered: ${describeError(error)}`));
    }
  }

  /** Those the person chose after their terminal was made: VS Code brought it back as an empty tab, and that one is closed. */
  private async launchInTabs(pids: Pids): Promise<void> {
    if (!this.stopped()) {
      const judged = this.judged(this.pending().filter((record) => !record.transient), { pids });
      await this.launchAlone(judged, { pids, oldTabs: oldTabsOf(judged.filter(isRunnable)) });
    }
  }

  /** Those that need nobody, without taking the keyboard. */
  private launchAlone(judged: readonly Judged[], tabs?: Pick<How, 'pids' | 'oldTabs'>): Promise<void> {
    const alone = judged.filter(({ verdict }) => verdict.kind === 'alone').map(({ record }) => record);
    return this.launch(alone, { closing: tabs !== undefined, background: true, wanted: false, ...(tabs ?? { pids: new Map(), oldTabs: new Map() }) });
  }

  /** Locked, or locked and open again meanwhile: then the next pass goes on with what is left. */
  private stopped(): boolean {
    return this.again || this.host.vaultKeys.isLocked();
  }

  /** What is still to open and in no notice; an entry that ran as a dependency is done with. */
  private pending(): readonly OpenRecord[] {
    const { openTerminals } = this.host;
    openTerminals.pending().filter((record) => this.ran.has(keyOf(record))).forEach((record) => openTerminals.forget(record));
    return openTerminals.pending().filter((record) => !this.offered.has(keyOf(record)));
  }

  /** VS Code brought its own tabs back: after a reload they run on, after a restart they are empty shells. A transient one is not among them. */
  private async tabsAreBack(): Promise<Pids> {
    if (this.pending().every((record) => record.transient)) {
      return new Map();
    }
    await sleep(this.startedAt + TABS_ARE_BACK_MS - Date.now());
    return pidsNow();
  }

  /** Each record judged as the vault is now; what is gone is forgotten and what still runs is followed. */
  private judged(records: readonly OpenRecord[], how: Partial<Pick<How, 'pids' | 'wanted'>> = {}): readonly Judged[] {
    const asked: Asked = { pids: new Map(), wanted: false, ...how, ran: [...this.ran.values()], plans: new Map() };
    const all = records.map((record) => ({ record, verdict: judge(this.host, record, asked) }));
    all.forEach(({ record, verdict }) => settle(this.host, record, verdict));
    return all;
  }

  /** Today's launcher, in the order the terminals were opened: a run for each stretch of one account, its dependencies first. */
  private async launch(records: readonly OpenRecord[], how: How): Promise<void> {
    // One gate for them all: a lock during one account's run stops the later ones too, and the next pass goes on in the same order.
    const now = { account: '' };
    const gate = runGate(this.host, { accountId: '', name: GROUP_NAME }, () => (isSignedIn(this.host, now.account) ? undefined : goneBeforeTyping(GROUP_NAME)));
    try {
      for (const run of accountRuns(records)) {
        if (gate.locked()) {
          return;
        }
        now.account = run[0].account;
        await this.launchRun(run, records, how, gate);
      }
    } finally {
      gate.dispose();
    }
  }

  private async launchRun(run: readonly OpenRecord[], all: readonly OpenRecord[], how: How, gate: Chosen['gate']): Promise<void> {
    const { account } = run[0];
    const direct = all.filter((record) => record.account === account).map((record) => record.entry);
    const exclude = new Set([...direct, ...idsIn(account, this.ran.values()), ...this.host.openTerminals.openIn(account)]);
    const first = this.rowsNow(run, how);
    const chosen: Chosen = { ...how, ...first, gate, stepDone: (entry) => void this.ran.set(keyOf({ account, entry }), { account, entry }), atTyping: () => this.lastLook(run, how) };
    await runChosen(this.host, { accountId: account, name: GROUP_NAME }, { rows: first.rows, subfolders: [], directIds: exclude }, chosen);
  }

  /** The rows of those that are not open yet, and which tabs they may close. What needs the person by now is left for the notice. */
  private rowsNow(run: readonly OpenRecord[], how: How): Rows {
    const judged = this.judged(this.unopened(run), how);
    return rowsOf(judged.filter(({ verdict }) => how.wanted || verdict.kind !== 'offer'), how.oldTabs);
  }

  /** Dependencies and PIN questions take their time: a line that may not run by now is reported by the launcher, once. */
  private lastLook(run: readonly OpenRecord[], how: How): Rows {
    const rows = this.rowsNow(run, how);
    const refused = new Set(rows.rows.filter((row) => row.kind === 'notRun').map((row) => row.id));
    run.filter((record) => refused.has(record.entry)).forEach((record) => this.host.openTerminals.forget(record));
    return rows;
  }

  private unopened(records: readonly OpenRecord[]): readonly OpenRecord[] {
    const left = new Set(this.host.openTerminals.pending().map(keyOf));
    return records.filter((record) => left.has(keyOf(record)));
  }

  /** One notice for all that the person has to decide or to know. Closing it forgets what it named. */
  private async offer(all: readonly Judged[]): Promise<void> {
    const refused = all.filter(isRefused);
    refused.forEach(({ record }) => this.host.openTerminals.forget(record));
    const asked = all.filter(isRunnable);
    if (refused.length + asked.length === 0) {
      return;
    }
    const oldTabs = oldTabsOf(asked);
    const records = asked.map(({ record }) => record);
    records.forEach((record) => this.offered.add(keyOf(record)));
    const pressed = await vscode.window.showInformationMessage(restoreNotice(asked.map((one) => one.verdict.row), refused.map((one) => one.verdict.row)), ...buttonsOf(asked));
    const choice = await knowingly(pressed, asked);
    if (choice !== undefined) {
      await this.inTurn(() => this.runThese(records, oldTabs, choice === ALWAYS_RUN_THESE).finally(() => this.release(records)));
    } else {
      this.unopened(records).forEach((record) => this.host.openTerminals.forget(record));
      this.release(records);
    }
  }

  private release(records: readonly OpenRecord[]): void {
    records.forEach((record) => this.offered.delete(keyOf(record)));
  }

  private async runThese(records: readonly OpenRecord[], oldTabs: How['oldTabs'], always: boolean): Promise<void> {
    const pids = records.every((record) => record.transient) ? new Map() : await pidsNow();
    if (this.host.vaultKeys.isLocked()) {
      void vscode.window.showWarningMessage(lockedBeforeTyping(GROUP_NAME));
      return;
    }
    const left = this.unopened(records).filter((record) => !this.ran.has(keyOf(record)));
    if (always) {
      // As they are now, not as the notice named them. Before the run, which makes their terminals ones that VS Code does not bring back.
      await this.host.alwaysRun.remember(this.judged(left, { pids, wanted: true }).filter(isRunnable).filter(isOwn).map(({ verdict }) => approvalOf(verdict.row)));
    }
    await this.launch(left, { closing: true, pids, wanted: true, oldTabs });
  }
}

const idsIn = (account: string, entries: Iterable<EntryOf>): readonly string[] => [...entries].filter((one) => one.account === account).map((one) => one.entry);

/** An entry that runs over SSH is only ever offered (the owner's rule), so *Always* is there when another one is. */
const isOwn = ({ verdict }: Runnable): boolean => verdict.row.remote === undefined;

const buttonsOf = (asked: readonly Runnable[]): readonly string[] => [...(asked.length > 0 ? [RUN_THESE] : []), ...(asked.some(isOwn) ? [ALWAYS_RUN_THESE] : [])];

/** The notice names only the first ones, and what runs by itself from now on is not chosen unseen: then every name is shown first. */
async function knowingly(pressed: string | undefined, asked: readonly Runnable[]): Promise<string | undefined> {
  if (pressed !== ALWAYS_RUN_THESE || asked.length <= NAMES_SHOWN) {
    return pressed;
  }
  const own = asked.filter(isOwn);
  const detail = own.map(({ verdict }) => escapeControl(rowLabel(verdict.row))).join('\n');
  return vscode.window.showInformationMessage(`Run these ${own.length} entries by themselves after every restart of VS Code?`, { modal: true, detail }, ALWAYS_RUN_THESE, RUN_THESE);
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
  readonly ran: readonly EntryOf[];
  /** The folder run's plan of each folder that was asked for: 100 entries of one folder read it once. */
  readonly plans: Map<string, readonly FolderRow[]>;
}

function judge(host: RunCommandsHost, record: OpenRecord, asked: Asked): Verdict {
  const nodeOf = (id: string): TreeNode | undefined => host.storage.getNode(record.account, id);
  const node = nodeOf(record.entry);
  return node === undefined || inForbiddenPlace(node, nodeOf) ? GONE : judgeNode(host, record, node, asked);
}

function judgeNode(host: RunCommandsHost, record: OpenRecord, node: TreeNode, asked: Asked): Verdict {
  const folder = parentFolderOf(host.storage, record.account, node);
  const live = liveTerminalsOfEntry(entryTerminalKey(node.details?.name ?? node.name, folder));
  return tabVerdict(record, live, asked) ?? lineVerdict(host, record, rowOf(host, record, node, folder, asked.plans), live, asked);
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

/** The same process after a reload; one that is not known to be another may be the running one, so it is followed and not offered. */
function processVerdict(record: OpenRecord, live: readonly vscode.Terminal[], pids: Pids): Verdict | undefined {
  const unknown = (terminal: vscode.Terminal): boolean => record.pid === undefined || pids.get(terminal) === undefined;
  return runningOr(live.find((terminal) => pids.get(terminal) === record.pid) ?? live.find(unknown), undefined);
}

const runningOr = (terminal: vscode.Terminal | undefined, otherwise: Verdict | undefined): Verdict | undefined => (terminal === undefined ? otherwise : { kind: 'running', terminal });

function rowsIn(plans: Asked['plans'], place: string, plan: () => readonly FolderRow[]): readonly FolderRow[] {
  const rows = plans.get(place) ?? plan();
  plans.set(place, rows);
  return rows;
}

/** The entry's row by the folder run's own rules, among its siblings: two of one name share a terminal, and neither runs. */
function rowOf(host: RunCommandsHost, record: OpenRecord, node: TreeNode, folder: TreeNode | undefined, plans: Asked['plans']): FolderRow {
  const parent = node.parentId ?? null;
  const row = rowsIn(plans, JSON.stringify([record.account, parent]), () => planFolderRun(host.storage.getChildren(record.account, parent), factsOf(host, record.account, folder)).rows).find((one) => one.id === node.id) ?? { kind: 'notRun', id: node.id, name: node.name, reason: 'it is no longer in the vault' };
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

/** The tab of a transient terminal is not brought back, so an open one of its title is somebody's. */
const isFree = (record: OpenRecord, row: LineRow): boolean => !record.transient || row.kind === 'run';

/** An entry that keeps Claude Code in tmux (#593): its checkbox is the wish to have it back, over SSH too. */
const keepsClaude = (row: LineRow): boolean => row.remote?.claude !== undefined;

/** The owner's rules: an entry that keeps Claude Code in tmux; a re-attach or an entry they chose, not over SSH. */
function comesAlone(host: RunCommandsHost, record: OpenRecord, row: LineRow): boolean {
  return row.remote === undefined ? (record.transient && isReattachLine(row.line)) || host.alwaysRun.has(approvalOf(row)) : keepsClaude(row);
}

/** And only into a free tab, and with a chain that asks nothing. */
function runsAlone(host: RunCommandsHost, record: OpenRecord, row: LineRow, { ran }: Asked): boolean {
  return comesAlone(host, record, row) && isFree(record, row) && quietChain(chainOf(host, record, row, ran)) !== undefined;
}

function chainOf(host: RunCommandsHost, { account }: OpenRecord, row: LineRow, ran: readonly EntryOf[]): DependencyRunRequest {
  const exclude = new Set([...idsIn(account, ran), ...host.openTerminals.openIn(account)]);
  return withSshSteps(dependencyRequest(host.storage, account, [row.details], GROUP_NAME, host.context.globalState, exclude), host.sshRoad, account, host.storage);
}

/** A tab that VS Code brought back carries no name in its options (measured in #470); one that an extension made in this run does. */
const isRevived = (terminal: vscode.Terminal): boolean => (terminal.creationOptions as vscode.TerminalOptions).name === undefined;

const isRevivedAlone = (live: readonly vscode.Terminal[]): boolean => live.length === 1 && isRevived(live[0]);

/** The empty tab of each entry, by the record's key: its only live terminal, and one that VS Code brought back. */
const oldTabsOf = (entries: readonly Runnable[]): How['oldTabs'] =>
  new Map(entries.flatMap(({ record, verdict: { live } }) => (isRevivedAlone(live) ? [[keyOf(record), live[0]] as const] : [])));

type Rows = Pick<FolderPlan, 'rows'> & Pick<Chosen, 'snapshot' | 'beside'>;

/**
 * What the launcher is given for these entries, with the tab of each that is closed for its new terminal: the one noted when the notice was
 * shown, if it is still the only one and no command was seen in it. Any other stays open beside the new terminal.
 */
function rowsOf(entries: readonly Judged[], oldTabs: How['oldTabs']): Rows {
  const rows = entries.flatMap(({ verdict }): FolderRow[] => ('row' in verdict ? [verdict.row] : []));
  const tabs = entries.filter(isRunnable).map(({ record, verdict: { live } }) => {
    const isOldTab = (terminal: vscode.Terminal): boolean => live.length === 1 && terminal === oldTabs.get(keyOf(record)) && untouched(terminal);
    return { id: record.entry, close: live.filter(isOldTab), live };
  });
  return { rows, snapshot: new Map(tabs.map((tab) => [tab.id, tab.close])), beside: new Set(tabs.flatMap((tab) => tab.live)) };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** The process id of every terminal: VS Code tells it a little after the tab is there. */
async function pidsNow(): Promise<Pids> {
  const terminals = [...vscode.window.terminals];
  const ids = await Promise.all(terminals.map((terminal) => Promise.race([pidOf(terminal), sleep(PID_MS).then(() => undefined)])));
  return new Map(terminals.map((terminal, i) => [terminal, ids[i]]));
}

/** Said only where *Always Run These* stands beside an entry it does not cover. */
const SSH_ASKS = 'Entries that run over SSH ask every time.';

function restoreNotice(asked: readonly LineRow[], refused: readonly NotRunRow[]): string {
  const why = reasonGroups(refused.slice(0, NAMES_SHOWN).map((row) => ({ name: rowLabel(row), reason: row.reason }))).join('; ');
  return [
    asked.length > 0 ? `Not started by itself: ${asked.slice(0, NAMES_SHOWN).map((row) => escapeControl(rowLabel(row))).join(', ')}${more(asked)}.` : '',
    new Set(asked.filter((row) => !keepsClaude(row)).map((row) => row.remote === undefined)).size > 1 ? SSH_ASKS : '',
    refused.length > 0 ? `Not opened again: ${why}${more(refused)}.` : '',
  ].filter((part) => part !== '').join(' ');
}

const more = (rows: readonly unknown[]): string => (rows.length > NAMES_SHOWN ? ` and ${rows.length - NAMES_SHOWN} more` : '');
