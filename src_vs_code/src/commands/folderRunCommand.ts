import * as vscode from 'vscode';
import { asElement } from '../commandTargets';
import { commandFingerprint, isCommandTrusted } from '../commandTrust';
import { dependencyRequest, liveDetails, runDependenciesFirst, trustAll, withSshSteps } from '../dependencyRunHost';
import { describeError } from '../describeError';
import { ensureFolderColor, noteColourFailure } from '../folderColors';
import {
  CHANGED_ROW,
  FolderFacts,
  FolderNotice,
  FolderOutcome,
  FolderPlan,
  FolderRow,
  LineRow,
  NO_FOLDER_TARGET,
  PICKER_UNREADABLE,
  TICKS_NOT_SAVED,
  alreadyRunning,
  approvalOf,
  chainStopped,
  failedAfterClosing,
  folderTarget,
  goneBeforeTyping,
  linesToType,
  lockedBeforeTyping,
  nothingToPick,
  overBound,
  refusedRowReason,
  reportNotice,
  rowLabel,
  settleRow,
  sshStopped,
} from '../folderRun';
import { MAX_PICKER_CHARACTERS, MAX_PICKER_ROWS, PickerList, ScopeSource, ScopedRow, chainsCheckedAgain, folderRunScope, listedRows, pickedRows } from '../folderRunList';
import { ListedFact, PICKS_KEY, PairKey, Picks, afterRun, openState, pairOf, parsePicks, pruned, searchKeyOf, writePicks } from '../folderRunMemory';
import { PickerWindow, pickerWindow, showPicker } from '../folderRunPicker';
import { PickerPageState, rowView } from '../folderRunPickerPage';
import { closeFormsOnLock } from '../lockNow';
import { comesBack } from '../openTerminals';
import { entryOpenRefusal, liveTerminalsOfEntry } from '../pinnedTerminal';
import type { RemotePlan } from '../remoteLaunch';
import { OwnedSessions, linkedNow, ownedSessions, recheckedLine } from '../sshRoad';
import type { ReadySsh } from '../sshSession';
import { NewTerminalSend, typeIntoNew } from '../terminalGuard';
import { EntryTerminalKey, entryTerminalKey, entryTerminalKeyOf, entryTerminalTitle } from '../terminalTitles';
import { searchTerms } from '../treeSearch';
import type { TreeNode } from '../types';
import { currentUiScale } from '../uiScaleHost';
import type { RunCommandsHost } from './runCommands';

/**
 * `credSshManager.runFolder`: the `vscode` half of the folder run (parent `PLAN_terminal_folder_run.md` §3, and since #463
 * the folder run picker); every decision and every sentence is `folderRun.ts`, `folderRunList.ts`,
 * `folderRunMemory.ts` or `folderRunPickerPage.ts`.
 *
 * <p><b>The picker (#463).</b> The arrow lists the Terminal entries of the folder and of its subfolders (`folderRunScope`, the
 * search's rows by the tree's own rule), pre-ticks what the memory and D10 allow, and shows the page (`showPicker`). The host
 * keeps the rows by index; the page answers with indices only. At Run the folder is read again, the scope is built again,
 * and each chosen row is held against the fresh row of the same entry (`pickedRows`): only an unchanged row is typed.</p>
 *
 * <p>Closing is authorised per terminal OBJECT, in a snapshot taken when the page is made, and never by name afterwards. From
 * the last preparation (`prepareLinked`) to the last send nothing is awaited, so the one re-check is as fresh as one per line,
 * and nothing reads the terminal list after a `dispose` (a disposed terminal may still be listed).</p>
 *
 * <p>A row's key is read at two points, and nothing in between is a key (`PLAN_terminal_titles_folder.md` §Design, the timing
 * contract). BEFORE the page, synchronously from `folderAt` to the snapshot: the classification and the snapshot use
 * `entryTerminalKey(row.name, parent)` over the row's own parent as the walk read it; nothing is awaited in between. AFTER
 * the last await, in the synchronous step that types: the re-check (`appeared`) and the creation use
 * `entryTerminalKeyOf(storage, account, row.id, row.name)`, the arrow's own function, so a folder renamed, an entry moved or a
 * node removed during the wait is keyed as storage holds it then. What the person approved stays by object: the snapshot's
 * terminals of the chosen rows, closed under `Close Open Terminals and Run` only. Under `Run` the snapshot is read, never acted
 * on: a terminal it listed that is still live counts as `appeared` (its row is left alone, not "closed meanwhile").</p>
 *
 * <p><b>Linked rows (E2.S2).</b> A row that runs over SSH is shown in the modal by its trust line. After the modal, the
 * trust and the chain, each linked row is prepared in ROW ORDER (`prepareLinked`), one after another, before the
 * synchronous send; the SSH entry is read again then, and a row whose trust line, rebuilt from its prepared snapshot,
 * differs from the one the modal showed is not typed (`recheckedLine`). A row's link is read again from the Terminal entry
 * as storage holds it NOW (`liveDetails`, then `linkedNow`), the way the chain reads it: a row removed or trashed during the
 * wait is not typed. A `stopped` row (the person cancelled a question) stops the WHOLE run: nothing is typed, linked or not.
 * The run OWNS the sessions it prepared (`ownedSessions`, made before the first `prepare` and cleaned in the run's
 * `finally`, also when a later `prepare` throws): a row handed to its terminal leaves the list, and that terminal's close
 * cleans it.</p>
 */

/** What a run is of: a folder, or the terminals that were open before a restart (#470). `name` is what the questions and the report say. */
export interface RunGroup {
  readonly accountId: string;
  readonly name: string;
}

interface Folder extends RunGroup {
  readonly id: string;
  /** The node as `folderAt` re-read it: the parent of every row. */
  readonly node: TreeNode;
}

/** A linked row after preparation: ready to type (its typed line from the prepared snapshot), or why it is not typed. */
type LinkedState = { readonly kind: 'ready'; readonly ready: ReadySsh; readonly typed: string } | { readonly kind: 'failed'; readonly reason: string };

/**
 * What the run prepared: each linked row's state by row id, and the one owner of the sessions (`sshRoad.ts`). Made before
 * the first `prepare`, so a throw in a later one still finds the earlier sessions there (lead amendment A4).
 */
interface Prepared {
  readonly rows: Map<string, LinkedState>;
  readonly sessions: OwnedSessions;
  stopped: boolean;
}

/** The terminals the modal listed, by row id: what `Close Open Terminals and Run` authorises, and nothing else. */
type Authorised = ReadonlyMap<string, readonly vscode.Terminal[]>;

/** A walked folder's facts: its rows' terminals are keyed under THAT folder, the row's own parent. */
export function factsOf(host: RunCommandsHost, accountId: string, parent: TreeNode | undefined): FolderFacts {
  return {
    shellRefusal: entryOpenRefusal,
    isOpen: (name) => liveTerminalsOfEntry(entryTerminalKey(name, parent)).length > 0,
    lookup: (id) => host.storage.getNode(accountId, id),
  };
}

function scopeSource(host: RunCommandsHost, accountId: string): ScopeSource {
  return {
    childrenOf: (folderId) => host.storage.getChildren(accountId, folderId),
    factsOf: (parent) => factsOf(host, accountId, parent),
    titleOf: (name, parent) => entryTerminalTitle(entryTerminalKey(name, parent)),
    nodeOf: (id) => host.storage.getNode(accountId, id),
  };
}

/** Folders with a run pending, in its chain or its preparation, as the guard's `asking`. Each key leaves in a `finally`, so it cannot grow. */
const inFlight = new Set<string>();

export function registerFolderRun(host: RunCommandsHost): void {
  const win = pickerWindow();
  // The picker's own registry, closed by a lock as the forms are; never `formPanels` (D13). A sign-out locks nothing, so the
  // account's removal closes it too (the security review's L5).
  host.context.subscriptions.push(closeFormsOnLock(host.vaultKeys, win.registry), closeOnSignOut(host, win));
  host.register('credSshManager.runFolder', (target) => runFolder(host, win, target));
}

/** The picker closes on *Sign Out / Remove Account*: storage's whole-profile change, as `forgetPinsOnLockOrSignOut` hears it. */
function closeOnSignOut(host: RunCommandsHost, win: PickerWindow): { dispose(): void } {
  const unsubscribe = host.storage.onDidChangeProfile(
    (change) => {
      if (change.whole === true || change.removal === 'failed') {
        win.registry.closeAll();
      }
    },
    (error) => host.log.warn('folderRun', `the folder run picker did not hear a profile change: ${describeError(error)}`),
  );
  return { dispose: unsubscribe };
}

/** Resolves when the picker is gone and the run it started, if any, is over. */
async function runFolder(host: RunCommandsHost, win: PickerWindow, target: unknown): Promise<void> {
  host.vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
  const folder = folderAt(host, target);
  if (folder !== undefined) {
    await offer(host, win, folder);
  }
}

/** The target re-read from storage: what a menu handed over may be old, and a palette call hands over nothing. */
function folderAt(host: RunCommandsHost, target: unknown): Folder | undefined {
  const element = asElement(target);
  if (element?.kind !== 'node') {
    return warned(NO_FOLDER_TARGET);
  }
  const byId = (id: string) => host.storage.getNode(element.accountId, id);
  const found = folderTarget(byId(element.node.id), byId);
  return found.ok ? { accountId: element.accountId, id: found.node.id, name: found.node.name, node: found.node } : warned(found.reason);
}

function warned(message: string): undefined {
  void vscode.window.showWarningMessage(message);
  return undefined;
}

async function oneAtATime(folder: Folder, run: () => Promise<void>): Promise<void> {
  const key = JSON.stringify([folder.accountId, folder.id]);
  if (inFlight.has(key)) {
    void vscode.window.showInformationMessage(alreadyRunning(folder.name));
    return;
  }
  inFlight.add(key);
  try {
    await run();
  } finally {
    inFlight.delete(key);
  }
}

/** What the page was made from, kept by the host: the rows by index, their memory facts, the pair, and the open terminals. */
interface Offer {
  readonly folder: Folder;
  readonly rows: readonly ScopedRow[];
  readonly facts: readonly ListedFact[];
  readonly key: PairKey;
  /** The search the list was made for, as typed: shown on the page, never stored. */
  readonly search: string;
  readonly skipped: number;
  readonly snapshot: Authorised;
}

/**
 * The list, then the page; or a notice and no page (nothing to pick, or a list over a bound). From `folderAt` to the
 * snapshot nothing is awaited, so the rows' `open` kinds and the snapshot see the same terminals.
 */
async function offer(host: RunCommandsHost, win: PickerWindow, folder: Folder): Promise<void> {
  const scope = folderRunScope(folder.node, scopeSource(host, folder.accountId));
  const search = host.shownTree.query();
  const terms = searchTerms(search);
  const shownOf = (node: TreeNode): readonly TreeNode[] => host.shownTree.childrenOf(folder.accountId, node);
  const found = pickable(folder.name, listedRows(folder.node, scope, terms.length === 0 ? undefined : shownOf), scope.rows.length);
  if ('notice' in found) {
    say(found.notice);
    return;
  }
  const facts = found.rows.map(({ row }) => factOf(host, row));
  const key: PairKey = { a: folder.accountId, f: folder.id, s: searchKeyOf(terms) };
  await pick(host, win, { folder, rows: found.rows, facts, key, search, skipped: scope.skipped, snapshot: openTerminals(found.rows) });
}

/** The rows to pick from, or the notice that opens no picker: a list over a bound (a warning), or nothing to pick. */
function pickable(folderName: string, list: PickerList, inScope: number): { readonly notice: FolderNotice } | { readonly rows: readonly ScopedRow[] } {
  if (list.kind === 'over') {
    return { notice: { text: overBound(folderName, list.bound, list.counted, list.bound === 'rows' ? MAX_PICKER_ROWS : MAX_PICKER_CHARACTERS), warning: true } };
  }
  const notice = nothingToPick(folderName, list.rows.map((scoped) => scoped.row), inScope);
  return notice === undefined ? { rows: list.rows } : { notice };
}

/** A listed row as the memory judges it; `approved` is D10's: this exact line was approved for this entry on this machine. */
function factOf(host: RunCommandsHost, row: FolderRow): ListedFact {
  const approved = row.kind !== 'notRun' && isCommandTrusted(host.context.globalState, row.id, approvalOf(row).line);
  return { id: row.id, canRun: row.kind !== 'notRun', approved };
}

/** Every live terminal of each open row's title under its own parent, any shell. */
function openTerminals(rows: readonly ScopedRow[]): Authorised {
  const open = rows.filter((scoped) => scoped.row.kind === 'open');
  return new Map(open.map((scoped) => [scoped.row.id, liveTerminalsOfEntry(entryTerminalKey(scoped.row.name, scoped.parent))]));
}

/** The page with the memory's ticks; a Run under the one-run-per-folder guard. Only Run writes the memory: Cancel saves nothing. */
function pick(host: RunCommandsHost, win: PickerWindow, made: Offer): Promise<void> {
  const open = openState(pairOf(readPicks(host), made.key), made.facts);
  const failed = { said: false };
  const save = (change: (picks: Picks) => Picks): Promise<void> => savePicks(host, made.key, change, failed);
  const state: PickerPageState = {
    folderName: made.folder.name,
    search: made.search,
    skipped: made.skipped,
    uiScale: currentUiScale(),
    rows: made.rows.map((scoped, i) => rowView(scoped, open[i], made.facts[i].approved)),
  };
  return showPicker(win, made.folder.name, state, {
    canRun: made.facts.map((fact) => fact.canRun),
    run: (rows, closing) => oneAtATime(made.folder, () => runPicked(host, made, rows, closing, save)),
    unreadable: () => {
      host.log.warn('folderRun', 'the folder run picker sent a message it never sends; the picker was closed and nothing was typed');
      warned(PICKER_UNREADABLE);
    },
  });
}

function readPicks(host: RunCommandsHost): Picks {
  return parsePicks(host.context.globalState.get(PICKS_KEY));
}

/** One memory write, pruned by the growth budget. A failed write is logged; the person is told once per picker; the run goes on. */
async function savePicks(host: RunCommandsHost, key: PairKey, change: (picks: Picks) => Picks, failed: { said: boolean }): Promise<void> {
  const live = {
    accounts: new Set(host.storage.getAccounts().map((account) => account.accountId)),
    folderExists: (id: string) => host.storage.getNode(key.a, id)?.type === 'folder',
  };
  await writePicks(host.context.globalState, (picks) => pruned(change(picks), key, live)).catch((error: unknown) => {
    host.log.warn('folderRun', `the folder run picker's ticks were not saved: ${describeError(error)}`);
    if (!failed.said) {
      failed.said = true;
      warned(TICKS_NOT_SAVED);
    }
  });
}

/**
 * Run (the parent plan §5): the folder read again, the scope built again, each chosen row held against its fresh row, the
 * memory written, then today's launcher with the chosen rows, the terminals recorded for them, and the whole scope as the
 * chain's exclusion.
 */
async function runPicked(host: RunCommandsHost, made: Offer, chosen: readonly number[], closing: boolean, save: (change: (picks: Picks) => Picks) => Promise<void>): Promise<void> {
  // Watched from the press of Run, before the first await: a lock and an unlock while the run waits still ends it.
  const gate = runGate(host, made.folder, () => goneReason(host, made.folder));
  try {
    await runWatched(host, made, { chosen, closing, save, gate });
  } finally {
    gate.dispose();
  }
}

interface RunInput {
  readonly chosen: readonly number[];
  readonly closing: boolean;
  readonly save: (change: (picks: Picks) => Picks) => Promise<void>;
  readonly gate: RunGate;
}

async function runWatched(host: RunCommandsHost, made: Offer, input: RunInput): Promise<void> {
  const ticked = new Set(input.chosen.map((index) => made.rows[index].row.id));
  await input.save((picks) => afterRun(picks, made.key, made.facts, ticked));
  if (input.gate.locked()) {
    warned(lockedBeforeTyping(made.folder.name));
    return;
  }
  // Read after the memory's await: nothing awaited sits between this read and the comparison.
  const now = folderAt(host, { kind: 'node', accountId: made.folder.accountId, node: made.folder.node });
  if (now === undefined) {
    return;
  }
  // The folder as storage holds it now, named as the page named it: the report and the chain speak of what was approved.
  const folder: Folder = { ...now, name: made.folder.name };
  const fresh = folderRunScope(folder.node, scopeSource(host, folder.accountId));
  const plan: FolderPlan = { rows: pickedRows(made.rows, fresh, input.chosen), subfolders: [], directIds: fresh.scopeIds };
  await runChosen(host, folder, plan, { snapshot: made.snapshot, closing: input.closing, gate: input.gate });
}

/**
 * What ends a run between Run and the first line (the CodeRabbit review of #469). A lock since Run, seen by `onDidLock`, so a
 * lock undone by an unlock while the run waited still counts; and the account signed out, or the folder no longer a Terminal
 * folder out of the Trash. `stopReason` is read after every await of the run up to the lines: before the dependencies start,
 * inside the chain (`personStop`: after its approval and before each step is handed to the shell), after it, and last right
 * before the first line is typed. A step already typed is the shell's and is not taken back.
 */
export interface RunGate {
  readonly locked: () => boolean;
  readonly stopReason: () => string | undefined;
}

export function runGate(host: RunCommandsHost, group: RunGroup, goneNow: () => string | undefined): RunGate & { readonly dispose: () => void } {
  const lock = { seen: host.vaultKeys.isLocked() };
  const watch = host.vaultKeys.onDidLock(() => {
    lock.seen = true;
  });
  const locked = (): boolean => lock.seen || host.vaultKeys.isLocked();
  return {
    locked,
    stopReason: () => (locked() ? lockedBeforeTyping(group.name) : goneNow()),
    dispose: () => watch.dispose(),
  };
}

export function isSignedIn(host: RunCommandsHost, accountId: string): boolean {
  return host.storage.getAccounts().some((account) => account.accountId === accountId);
}

/** `goneBeforeTyping` when the account is no longer signed in or the folder is no longer one Run in Folder runs; else none. */
function goneReason(host: RunCommandsHost, folder: Folder): string | undefined {
  const byId = (id: string): TreeNode | undefined => host.storage.getNode(folder.accountId, id);
  return isSignedIn(host, folder.accountId) && folderTarget(byId(folder.id), byId).ok ? undefined : goneBeforeTyping(folder.name);
}

/** Warns the gate's reason (a run in the background says nothing) and answers `true` when the run must end here. */
function stoppedAt({ gate, background }: Chosen): boolean {
  const reason = gate.stopReason();
  if (reason !== undefined && background !== true) {
    warned(reason);
  }
  return reason !== undefined;
}

/** What the modal listed, and whether the button chosen authorises closing it: the snapshot is read under both, acted on under one. */
export interface Chosen {
  readonly snapshot: Authorised;
  readonly closing: boolean;
  readonly gate: RunGate;
  /** Live terminals of the rows that stay open beside the new ones (#470): they do not make a row "already open". */
  readonly beside?: ReadonlySet<vscode.Terminal>;
  /** Nobody asked for this run just now (#470): nothing takes the keyboard, and nothing is said when all went well. */
  readonly background?: boolean;
  readonly stepDone?: (id: string) => void;
  /** Read again right before the first line is typed (#470): the rows as they are now, and which tabs they may close. */
  readonly atTyping?: () => Pick<FolderPlan, 'rows'> & Pick<Chosen, 'snapshot' | 'beside'>;
}

/** A row's key as storage holds it NOW: read only after the last await. */
type KeyOfRow = (row: LineRow) => EntryTerminalKey;

/** What typing a row needs of the run: its key, whether the keyboard stays where it is, and the window's record of open terminals (#470). */
interface Typing {
  readonly keyOfRow: KeyOfRow;
  readonly keepFocus: boolean | undefined;
  /** The row's terminal is opened again after a restart, so VS Code must not bring it back empty. */
  readonly comesBack: (row: LineRow) => boolean;
  readonly typed: (row: LineRow, terminal: vscode.Terminal) => void;
}

function typingOf(host: RunCommandsHost, { accountId }: RunGroup, chosen: Chosen): Typing {
  return {
    keyOfRow: (row) => entryTerminalKeyOf(host.storage, accountId, row.id, row.name),
    keepFocus: chosen.background,
    comesBack: (row) => comesBack(row.line, host.alwaysRun.has(approvalOf(row))),
    typed: (row, terminal) => host.openTerminals.typed({ account: accountId, entry: row.id, print: commandFingerprint(row.id, approvalOf(row).line) }, terminal),
  };
}

/** The report of a run; one in the background has it only when something was not typed. */
function report(group: RunGroup, outcomes: readonly FolderOutcome[], chosen: Chosen): void {
  if (chosen.background !== true || outcomes.some((outcome) => 'reason' in outcome)) {
    say(reportNotice(group.name, outcomes));
  }
}

export async function runChosen(host: RunCommandsHost, folder: RunGroup, plan: FolderPlan, chosen: Chosen): Promise<void> {
  await trustAll(host.context.globalState, linesToType(plan, chosen.closing).map(approvalOf));
  if (stoppedAt(chosen)) {
    return;
  }
  // Read after the trust write's await: a dependency moved into `skip` or the Trash during it stops its row here.
  const checked: FolderPlan = { ...plan, rows: chainsCheckedAgain(plan.rows, scopeSource(host, folder.accountId).nodeOf) };
  await chainThenType(host, folder, checked, chosen);
}

/** The chain of the lines still to type, gated by the run (a lock since Run stops it, as it stops the lines), then the lines. */
async function chainThenType(host: RunCommandsHost, folder: RunGroup, plan: FolderPlan, chosen: Chosen): Promise<void> {
  const lines = linesToType(plan, chosen.closing);
  const request = withSshSteps(dependencyRequest(host.storage, folder.accountId, lines.map((row) => row.details), folder.name, host.context.globalState, plan.directIds), host.sshRoad, folder.accountId, host.storage);
  const chain = await runDependenciesFirst({ ...request, ownerIsFolder: true, background: chosen.background, stepDone: chosen.stepDone, personStop: () => chosen.gate.stopReason() !== undefined });
  if (chain.ready) {
    await prepareAndType(host, folder, plan, chosen);
  } else if (!stoppedAt(chosen)) {
    warned(chainStopped(folder.name));
  }
}

/** The run's one owner of the prepared sessions: prepare inside the `try`, type, and clean whatever was not handed over. */
async function prepareAndType(host: RunCommandsHost, folder: RunGroup, plan: FolderPlan, chosen: Chosen): Promise<void> {
  if (stoppedAt(chosen)) {
    return;
  }
  await colourRows(host, folder, linesToType(plan, chosen.closing));
  const typing = typingOf(host, folder, chosen);
  const prepared: Prepared = { rows: new Map(), sessions: ownedSessions(), stopped: false };
  try {
    await prepareLinked(host, folder, linesToType(plan, chosen.closing), prepared);
    if (prepared.stopped) {
      warned(sshStopped(folder.name));
      return;
    }
    // The last await is behind us: a lock since Run, or the account or folder gone (during the chain, the colour or a
    // preparation), types nothing; from here to the last line nothing is awaited.
    if (stoppedAt(chosen)) {
      return;
    }
    report(folder, typeAll(plan, chosen, typing, prepared), chosen);
  } finally {
    prepared.sessions.cleanAll();
    prepared.rows.clear();
  }
}

/**
 * The folder gets its colour before the first preparation, once per row to type and in row order (the first call writes, the
 * others only read; a row moved meanwhile colours the folder its terminal opens in). It awaits nothing after the last
 * preparation. A failed write never stops the run. `keyOf` is not re-read: it only FINDS terminals by title, which a
 * colour does not change, and the keys that CREATE terminals come from `keyOfRow`, read fresh after this.
 */
async function colourRows(host: RunCommandsHost, folder: RunGroup, rows: readonly LineRow[]): Promise<void> {
  for (const row of rows) {
    await ensureFolderColor(host.storage, folder.accountId, row.id, host.onMutated).catch(noteColourFailure(host.log));
  }
}

/**
 * Every linked row of `rows`, IN ROW ORDER, one after another (each awaits the person's PIN or host-key question): its link
 * is read again, then the session prepared. A `stopped` answer ends the loop and the run: no further `prepare`.
 */
async function prepareLinked(host: RunCommandsHost, folder: RunGroup, rows: readonly LineRow[], prepared: Prepared): Promise<void> {
  for (const row of rows) {
    if (row.remote === undefined) {
      continue;
    }
    const state = await prepareRow(host, folder, row, row.remote, prepared);
    if (state === 'stopped') {
      prepared.stopped = true;
      return;
    }
    prepared.rows.set(row.id, state);
  }
}

/** What a linked row is when it was never prepared: never typed (fail closed). */
const NOT_PREPARED: LinkedState = { kind: 'failed', reason: CHANGED_ROW };

function failedState(reason: string): LinkedState {
  return { kind: 'failed', reason };
}

async function prepareRow(host: RunCommandsHost, folder: RunGroup, row: LineRow, remote: RemotePlan, prepared: Prepared): Promise<LinkedState | 'stopped'> {
  const link = linkedNow(liveDetails(host.storage, folder.accountId, row.id), (id) => host.storage.getNode(folder.accountId, id), CHANGED_ROW);
  if (typeof link === 'string') {
    return failedState(link);
  }
  const answer = await host.sshRoad.prepare(folder.accountId, link.ssh);
  switch (answer.kind) {
    case 'stopped':
      return 'stopped';
    case 'refused':
      return failedState(refusedRowReason(link.sshName));
    default:
      prepared.sessions.own(answer);
      return checkedRow(row, remote, answer);
  }
}

/** The trust line the modal showed must be the one the prepared snapshot gives; then the typed line. Either refusal cleans now (the run's `finally` cleans again, harmlessly). */
function checkedRow(row: LineRow, remote: RemotePlan, ready: ReadySsh): LinkedState {
  const checked = recheckedLine(remote, ready, row.line, CHANGED_ROW);
  if (checked.kind === 'typed') {
    return { kind: 'ready', ready, typed: checked.line };
  }
  ready.cleanup();
  return failedState(checked.reason);
}

/** The re-check over every row first, then the closes and the sends: synchronous from here to the last send. */
function typeAll(plan: FolderPlan, given: Chosen, typing: Typing, prepared: Prepared): readonly FolderOutcome[] {
  if (prepared.stopped) {
    return [];
  }
  const chosen = { rows: plan.rows, ...given, ...given.atTyping?.() };
  const settled = chosen.rows.map((row) => settleRow(row, chosen.closing, (r) => appeared(r, chosen, typing.keyOfRow)));
  return settled.map((step) => (step.kind === 'type' ? typeStep(step.row, authorisedFor(step.row, chosen), typing, prepared) : step));
}

/** What the person authorised closing for this row: the snapshot's terminals under the closing button, nothing under `Run`. */
function authorisedFor(row: LineRow, chosen: Chosen): readonly vscode.Terminal[] {
  return chosen.closing ? (chosen.snapshot.get(row.id) ?? []) : [];
}

const stillLive = (terminals: readonly vscode.Terminal[]): boolean => terminals.some((terminal) => terminal.exitStatus === undefined);

/**
 * A live terminal of the row's CURRENT key that the person did not authorise closing, or (under `Run` only) a terminal the
 * modal listed for the row that is still live, whatever title it carries now: it is open, so the row is left alone.
 */
function appeared(row: LineRow, chosen: Chosen, keyOfRow: KeyOfRow): boolean {
  const listed = chosen.snapshot.get(row.id) ?? [];
  const unlisted = liveTerminalsOfEntry(keyOfRow(row)).some((terminal) => !listed.includes(terminal) && chosen.beside?.has(terminal) !== true);
  return unlisted || (!chosen.closing && stillLive(listed));
}

/** A local row types its own line; a linked row types the line prepared for it, or is the failure its preparation said. */
function typeStep(row: LineRow, toClose: readonly vscode.Terminal[], typing: Typing, prepared: Prepared): FolderOutcome {
  return row.remote === undefined ? typeLocal(row, toClose, typing) : typeLinkedRow(row, toClose, typing, prepared);
}

function typeLocal(row: LineRow, toClose: readonly vscode.Terminal[], typing: Typing): FolderOutcome {
  const target = { kind: 'entry', terminalOs: row.details.terminalOs, transient: typing.comesBack(row), keepFocus: typing.keepFocus } as const;
  return typeLine(row, toClose, typing, () => typeIntoNew(typing.keyOfRow(row), target, () => row.line));
}

function typeLinkedRow(row: LineRow, toClose: readonly vscode.Terminal[], typing: Typing, prepared: Prepared): FolderOutcome {
  const state = prepared.rows.get(row.id) ?? NOT_PREPARED;
  return state.kind === 'ready' ? typeLine(row, toClose, typing, () => typeLinked(typing, row, state, prepared)) : failed(row, state.reason);
}

/** A new terminal with the session's own environment (a password's, D10); the session leaves the run's list and goes to that terminal. */
function typeLinked(typing: Typing, row: LineRow, state: Extract<LinkedState, { kind: 'ready' }>, prepared: Prepared): NewTerminalSend {
  const sent = typeIntoNew(typing.keyOfRow(row), { kind: 'ssh', env: state.ready.env, keepFocus: typing.keepFocus }, () => state.typed);
  if (sent.kind === 'typed') {
    prepared.sessions.handOver(state.ready, sent.terminal, sent.earlierEnded);
  }
  return sent;
}

/** Close what was authorised for this row, by object; then a NEW terminal, never found. A failure is this row's alone. No rollback. */
function typeLine(row: LineRow, toClose: readonly vscode.Terminal[], typing: Typing, send: () => NewTerminalSend): FolderOutcome {
  const live = toClose.filter((terminal) => terminal.exitStatus === undefined);
  try {
    live.forEach((terminal) => terminal.dispose());
    const sent = send();
    if (sent.kind === 'refused') {
      return failed(row, failedAfterClosing(sent.reason, live.length));
    }
    typing.typed(row, sent.terminal);
    return { kind: 'typed', name: rowLabel(row) };
  } catch (error) {
    return failed(row, failedAfterClosing(describeError(error), live.length));
  }
}

function failed(row: LineRow, reason: string): FolderOutcome {
  return { kind: 'failed', name: rowLabel(row), reason };
}

function say(notice: FolderNotice): void {
  void (notice.warning ? vscode.window.showWarningMessage(notice.text) : vscode.window.showInformationMessage(notice.text));
}
