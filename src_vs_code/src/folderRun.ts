import { TrustedLine, trustedLineOf } from './commandTrust';
import { NodeLookup, RemotePlan, planLaunch, shownTrustLine, sshLinkOf } from './remoteLaunch';
import { isInTrash } from './trash';
import { escapeControl } from './transitSecretReport';
import { EntityMetadata, TreeNode } from './types';
import { USES_CONFIG, usesConfig } from './vpnLauncher';

/**
 * Running a terminal folder's entries: the pure half (parent `PLAN_terminal_folder_run.md` §3). WHAT runs, why a row does not
 * and what the report says are here; which rows the picker lists is `folderRunList.ts` (#463), its page
 * `folderRunPickerPage.ts`, and `commands/folderRunCommand.ts` opens the terminals.
 *
 * <p>A row's `line` is resolved once, here, and it is the string that is trusted and typed. What is SHOWN of a name, a line
 * or a folder is `escapeControl` of it (`shown`): a vault that sync and Accept Share fill can hold a newline in a name, and
 * the picker vouches for every line it shows, so a name must not be able to draw a row of its own. Values are immutable.</p>
 */

/** A name, a line or a reason as the person sees it: control characters become visible escapes. Never what is typed. */
const shown = escapeControl;

export const RUN = 'Run';
export const CLOSE_AND_RUN = 'Close Open Terminals and Run';

const NOT_TERMINAL = 'not a Terminal entry';
const NO_COMMAND = 'no command';
const CONTROL_NAME = 'its name holds a control character: rename it to run it here';
const SHARED_NAME = 'another direct entry has the same name, and they would share one terminal';
/** Two rows of the picker's scope in different folders of one name, with one entry name: one terminal title (#463, D6). */
export const SHARED_TITLE = 'an entry of the same name in another folder of the same name would share its terminal';
const CLOSED_MEANWHILE = 'its terminal closed while the picker was open, and Run approved no line for it';

/** A row that has a line: `run` found no live terminal of its name, `open` found at least one. */
export interface LineRow {
  readonly kind: 'run' | 'open';
  readonly id: string;
  readonly name: string;
  readonly line: string;
  readonly details: EntityMetadata;
  /**
   * Set for a row that runs over SSH (E2.S2). Then `line` is the SHOWN trust line (what the modal shows and `trustAll`
   * records, the key the arrow uses too), and `remote.line` is the person's own line.
   */
  readonly remote?: RemotePlan;
  /** How the report names the row when it is not the name alone: `sub / name` for a row below a subfolder (#463). */
  readonly label?: string;
}

export interface NotRunRow {
  readonly kind: 'notRun';
  readonly id: string;
  readonly name: string;
  readonly reason: string;
  readonly label?: string;
}

/** The name an outcome carries: the row's label when it has one. */
export function rowLabel(row: { readonly name: string; readonly label?: string }): string {
  return row.label ?? row.name;
}

export type FolderRow = LineRow | NotRunRow;

/** What the person approves for a row, as the trust list records it: one key for the picker, the run and the terminals that come back. */
export function approvalOf(row: LineRow): TrustedLine {
  return trustedLineOf({ id: row.id, line: row.line, terminalOs: row.details.terminalOs, remote: row.remote });
}

export interface FolderPlan {
  /** One row per direct entry, in display order. */
  readonly rows: readonly FolderRow[];
  /** The direct subfolders' names, in display order. */
  readonly subfolders: readonly string[];
  /** Every direct entry's id: the chain's `exclude`. */
  readonly directIds: ReadonlySet<string>;
}

/** What the plan asks of the window. */
export interface FolderFacts {
  /** Why this entry's terminal cannot be opened in this window (its OS, or a pinned shell), or `undefined`. */
  readonly shellRefusal: (name: string, terminalOs: string | undefined) => string | undefined;
  /** Whether a live terminal of the entry's name exists, in any shell. */
  readonly isOpen: (name: string) => boolean;
  /** The vault as the folder's plan reads it, for each row's link and its shown trust line. */
  readonly lookup: NodeLookup;
}

type Candidate = Omit<LineRow, 'kind'> & { readonly kind: 'candidate' };

/** The rows of `children` (`storage.getChildren`, display order). First match wins, in the parent's order of reasons. */
export function planFolderRun(children: readonly TreeNode[], facts: FolderFacts): FolderPlan {
  const entries = children.filter((child) => child.type !== 'folder');
  const judged = entries.map((node) => judge(node, facts));
  const shared = sharedNames(judged);
  return {
    rows: judged.map((row) => finalRow(row, shared, facts)),
    subfolders: children.filter((child) => child.type === 'folder').map((child) => child.name),
    directIds: new Set(entries.map((child) => child.id)),
  };
}

function judge(node: TreeNode, facts: FolderFacts): NotRunRow | Candidate {
  const details = node.details;
  return details?.isTerminal === true ? judgeTerminal(node.id, details, facts) : notRun(node.id, rowName(node), NOT_TERMINAL);
}

function rowName(node: TreeNode): string {
  return node.details?.name ?? node.name;
}

function judgeTerminal(id: string, details: EntityMetadata, facts: FolderFacts): NotRunRow | Candidate {
  const verdict = lineOrReason(details, facts);
  if ('reason' in verdict) {
    return notRun(id, details.name, verdict.reason);
  }
  return { kind: 'candidate', id, name: details.name, line: verdict.line, details, ...(verdict.remote === undefined ? {} : { remote: verdict.remote }) };
}

function notRun(id: string, name: string, reason: string): NotRunRow {
  return { kind: 'notRun', id, name, reason };
}

/** A row's verdict: its line (and, for a linked row, its plan), or why it does not run. */
type Verdict = { line: string; remote?: RemotePlan } | { reason: string };

/** `planLaunch` is the ONE road from an entry and its link to a line (E2.S2): no resolving of the command here. */
function lineOrReason(details: EntityMetadata, facts: FolderFacts): Verdict {
  const plan = planLaunch(details, sshLinkOf(details, facts.lookup), { stayOpen: true });
  switch (plan.kind) {
    case 'empty':
      return { reason: NO_COMMAND };
    case 'refused':
      return { reason: plan.reason };
    case 'local':
      return judgedLine(details, plan.line, facts);
    default:
      return linkedLine(details, plan, facts);
  }
}

function judgedLine(details: EntityMetadata, line: string, facts: FolderFacts): Verdict {
  const reason = lineRefusal(details.name, line) ?? facts.shellRefusal(details.name, details.terminalOs);
  return reason === undefined ? { line } : { reason };
}

/**
 * A linked row (E2.S2, lead amendment A3). Which local checks apply to it, and why:
 *
 * | Check | Linked row | Why |
 * |---|---|---|
 * | the `{name}` rule (`planLaunch`, from `resolveCommand`) | applies | it is about the entry's name, not the shell |
 * | a line break or NUL in the line (`planLaunch` P6) | applies | one remote command cannot carry it |
 * | a control character in the entry's name (`lineRefusal`) | applies | the open test is not trusted for such a name |
 * | `{config}` (`lineRefusal`) | applies | the config is a file on THIS machine |
 * | `facts.shellRefusal`, the local OS and shell (D14) | does NOT apply | *Runs on* names the remote; the local shell is SSH Connect's |
 *
 * The line SHOWN, trusted and approved is the trust line (`shownTrustLine`, from the vault as the plan reads it); the
 * person's own line stays in `remote.line`. A jump chain that cannot be resolved refuses the row.
 */
function linkedLine(details: EntityMetadata, plan: RemotePlan, facts: FolderFacts): Verdict {
  const reason = lineRefusal(details.name, plan.line);
  if (reason !== undefined) {
    return { reason };
  }
  const shownLine = shownTrustLine(plan, facts.lookup);
  return shownLine.kind === 'shown' ? { line: shownLine.line, remote: plan } : { reason: shownLine.reason };
}

/**
 * A control character in a name: VS Code draws a terminal's title without `\n`, `\r` and `\t` (its label computer, read in 1.93.0),
 * and whether `Terminal.name` keeps any of them through a reload is not measured, so the open test is not trusted for such a name.
 */
function lineRefusal(name: string, line: string): string | undefined {
  if (shown(name) !== name) {
    return CONTROL_NAME;
  }
  return usesConfig(line) ? USES_CONFIG : undefined;
}

/** Names two rows that passed every other test hold: only those would share a terminal. */
function sharedNames(judged: readonly (NotRunRow | Candidate)[]): ReadonlySet<string> {
  const names = judged.filter((row) => row.kind === 'candidate').map((row) => row.name);
  return new Set(names.filter((name, i) => names.indexOf(name) !== i));
}

function finalRow(row: NotRunRow | Candidate, shared: ReadonlySet<string>, facts: FolderFacts): FolderRow {
  if (row.kind === 'notRun') {
    return row;
  }
  if (shared.has(row.name)) {
    return notRun(row.id, row.name, SHARED_NAME);
  }
  return { ...row, kind: facts.isOpen(row.name) ? 'open' : 'run' };
}

/** The rows that have a line, in display order. */
export function lineRows(plan: FolderPlan): readonly LineRow[] {
  return plan.rows.filter((row): row is LineRow => row.kind !== 'notRun');
}

/** The rows a choice types: `Run` the `run` rows, `Close Open Terminals and Run` the `open` ones too. */
export function linesToType(plan: FolderPlan, closing: boolean): readonly LineRow[] {
  return lineRows(plan).filter((row) => closing || row.kind === 'run');
}

/** A sentence for the person, and whether it is a warning. */
export interface FolderNotice {
  readonly text: string;
  readonly warning: boolean;
}

/**
 * Why the picker does not open (#463, the parent plan §2 "Nothing to pick" and "Bounds"): no Terminal entry in the scope,
 * nothing that matches the search, or no listed row that can run (the rows named, with their reasons, as the report says
 * them). `undefined`: open it. `listed` are the listed rows, `inScope` how many Terminal entries the scope holds.
 */
export function nothingToPick(folderName: string, listed: readonly FolderRow[], inScope: number): FolderNotice | undefined {
  if (listed.length === 0) {
    return { text: inScope === 0 ? noTerminalEntry(folderName) : nothingMatches(folderName), warning: false };
  }
  const notRun = listed.filter((row): row is NotRunRow => row.kind === 'notRun');
  return notRun.length === listed.length ? reportNotice(folderName, notRun.map((row) => ({ kind: 'notRun', name: rowLabel(row), reason: row.reason }))) : undefined;
}

function noTerminalEntry(folderName: string): string {
  return `"${shown(folderName)}" holds no Terminal entry to run, in itself or in its subfolders (a folder named skip is left out).`;
}

function nothingMatches(folderName: string): string {
  return `No Terminal entry of "${shown(folderName)}" or of its subfolders matches the search, so there is nothing to pick. Clear the search to see them all.`;
}

/** A list over a bound: no picker, the count, and what to do (the parent plan §2 "Bounds"). */
export function overBound(folderName: string, bound: 'rows' | 'characters', counted: number, limit: number): string {
  const what = bound === 'rows' ? `more than ${limit.toLocaleString('en-US')} entries (the count stopped at ${counted.toLocaleString('en-US')})` : `more than ${limit.toLocaleString('en-US')} characters of names and lines within its first ${counted.toLocaleString('en-US')} entries`;
  return `"${shown(folderName)}" lists ${what}, too many for one picker, so none was opened. Narrow the search, or run a subfolder.`;
}

/** A chosen row whose entry the fresh scope no longer holds: deleted, in the Trash, moved out, or under a folder named skip. */
export const NO_LONGER_UNDER = 'it is no longer under this folder';

/** A chosen row whose name, line, folder or SSH link is not what the page was sent. */
export const CHANGED_IN_PICKER = 'it changed while the picker was open: open the picker again';

/** A message the page cannot send (D4): the picker closes and nothing is typed. */
export const PICKER_UNREADABLE = 'The folder run picker sent a message it never sends, so it was closed and nothing was typed or approved.';

/** A memory write that did not land: said once, and the run goes on (the parent plan §3). */
export const TICKS_NOT_SAVED = 'The ticks of the folder run picker were not saved, so it will not remember them next time. The run goes on.';

/** `a, b — reason` per distinct reason, first seen first. A reason's own closing full stop is left to the sentence around it. */
export function reasonGroups(rows: readonly { name: string; reason: string }[]): readonly string[] {
  const reasons = [...new Set(rows.map((row) => row.reason))];
  return reasons.map((reason) => `${rows.filter((row) => row.reason === reason).map((row) => shown(row.name)).join(', ')} — ${shown(reason.replace(/\.$/u, ''))}`);
}

export type FolderOutcome =
  | { readonly kind: 'typed'; readonly name: string }
  | { readonly kind: 'open'; readonly name: string }
  | { readonly kind: 'notRun'; readonly name: string; readonly reason: string } // the plan said so
  | { readonly kind: 'failed'; readonly name: string; readonly reason: string }; // opening or typing failed

/** What the re-check makes of a row: its outcome, or the line still to type. */
export type SettledRow = FolderOutcome | { readonly kind: 'type'; readonly row: LineRow };

/**
 * The re-check, after the last await. `appeared` says that a live terminal of the row's name exists that the person did not
 * authorise closing (under `Run`, any live terminal): that row is left alone, whichever button was pressed. An `open` row with
 * none under `Run` has lost its terminal while the modal sat: it is not run, and it is not "already open".
 */
export function settleRow(row: FolderRow, closing: boolean, appeared: (row: LineRow) => boolean): SettledRow {
  if (row.kind === 'notRun') {
    return { kind: 'notRun', name: rowLabel(row), reason: row.reason };
  }
  return appeared(row) ? { kind: 'open', name: rowLabel(row) } : settleFree(row, closing);
}

function settleFree(row: LineRow, closing: boolean): SettledRow {
  return row.kind === 'open' && !closing ? notRun(row.id, rowLabel(row), CLOSED_MEANWHILE) : { kind: 'type', row };
}

/**
 * Why a row's line was not typed, after `closed` of its terminals were closed for it: the person must be told what is gone, or a
 * tmux client that detached for nothing looks like one that was never touched.
 */
export function failedAfterClosing(reason: string, closed: number): string {
  if (closed === 0) {
    return reason;
  }
  return `${closed === 1 ? 'its terminal was' : `its ${closed} terminals were`} closed, and its line was not typed: ${reason}`;
}

/**
 * `Typed 3 of 5 in "claude sessions". Not run: e — reason. Left alone, terminal already open: d. Typed: a, b, c.` What must not be
 * lost comes first, since a notification is cut at about 1,000 characters. "Typed", never "started": exits are not observed.
 */
export function folderReport(folderName: string, outcomes: readonly FolderOutcome[]): string {
  const typed = namesOf(outcomes, 'typed');
  const left = namesOf(outcomes, 'open');
  const notRunGroups = reasonGroups(outcomes.filter(hasReason));
  return [
    `Typed ${typed.length} of ${outcomes.length} in "${shown(folderName)}".`,
    notRunGroups.length > 0 ? `Not run: ${notRunGroups.join('; ')}.` : '',
    left.length > 0 ? `Left alone, terminal already open: ${left.join(', ')}.` : '',
    typed.length > 0 ? `Typed: ${typed.join(', ')}.` : '',
  ]
    .filter((clause) => clause.length > 0)
    .join(' ');
}

function namesOf(outcomes: readonly FolderOutcome[], kind: 'typed' | 'open'): readonly string[] {
  return outcomes.filter((outcome) => outcome.kind === kind).map((outcome) => shown(outcome.name));
}

function hasReason(outcome: FolderOutcome): outcome is Extract<FolderOutcome, { reason: string }> {
  return outcome.kind === 'notRun' || outcome.kind === 'failed';
}

/** The report, as a warning when nothing was typed or a line failed; otherwise information, the not-run rows having been in the modal. */
export function reportNotice(folderName: string, outcomes: readonly FolderOutcome[]): FolderNotice {
  return { text: folderReport(folderName, outcomes), warning: reportIsWarning(outcomes) };
}

function reportIsWarning(outcomes: readonly FolderOutcome[]): boolean {
  return !outcomes.some((outcome) => outcome.kind === 'typed') || outcomes.some((outcome) => outcome.kind === 'failed');
}

export type FolderTarget = { readonly ok: true; readonly node: TreeNode } | { readonly ok: false; readonly reason: string };

export const NO_FOLDER_TARGET = 'Run in Folder needs a folder. Use the green arrow on a Terminal folder in the tree.';

/** Whether the re-read `node` may be run: a folder, of type terminal, not in the Trash. F2 and the palette reach a handler with no menu. */
export function folderTarget(node: TreeNode | undefined, byId: (id: string) => TreeNode | undefined): FolderTarget {
  if (node === undefined) {
    return { ok: false, reason: 'That folder no longer exists, so nothing was run.' };
  }
  const reason = refusalOf(node, byId);
  return reason === undefined ? { ok: true, node } : { ok: false, reason };
}

function refusalOf(node: TreeNode, byId: (id: string) => TreeNode | undefined): string | undefined {
  if (node.type !== 'folder') {
    return `"${shown(node.name)}" is not a folder, so Run in Folder has nothing to run.`;
  }
  if (node.folderType !== 'terminal') {
    return `"${shown(node.name)}" is not a Terminal folder, so Run in Folder does not run it.`;
  }
  return isInTrash(node, byId) ? `"${shown(node.name)}" is in the Trash, so nothing in it runs. Restore it first.` : undefined;
}

export function alreadyRunning(folderName: string): string {
  return `A run of "${shown(folderName)}" is already waiting for you or for its dependencies, so this click did nothing.`;
}

/** A linked row the run cannot open from this window: the SSH entry refused (not stopped by the person). */
export function refusedRowReason(sshName: string): string {
  return `its SSH connection "${sshName}" cannot be opened from this window: run it with its own arrow to see why`;
}

/** A linked row whose trust line, rebuilt from the prepared snapshot, is not the one the modal showed. */
export const CHANGED_ROW = 'its SSH connection changed while the dialog was open — run the folder again';

/** An SSH connection could not be prepared (a question was cancelled, or SSH Connect said why): the WHOLE run stops. */
export function sshStopped(folderName: string): string {
  return `Nothing was typed in "${shown(folderName)}" and no entry's terminal was closed: an SSH connection could not be prepared (a question was cancelled, or SSH Connect said why).`;
}

/** A lock after Run was pressed and before the first line was typed (the security review's L1), even one undone since. */
export function lockedBeforeTyping(folderName: string): string {
  return `Nothing was typed in "${shown(folderName)}": the vaults were locked.`;
}

/** The account signed out, or the folder gone, put in the Trash or retyped, after Run and before the first line (#469). */
export function goneBeforeTyping(folderName: string): string {
  return `Nothing was typed in "${shown(folderName)}": since Run, its account was signed out or the folder was deleted, put in the Trash or changed.`;
}

export function chainStopped(folderName: string): string {
  return `Nothing was typed in "${shown(folderName)}" and no entry's terminal was closed: the dependencies did not finish.`;
}

/** `records` in their order, cut where the account changes: a run is of one account. */
export function accountRuns<R extends { readonly account: string }>(records: readonly R[]): readonly (readonly R[])[] {
  const runs: R[][] = [];
  for (const record of records) {
    const last = runs.at(-1);
    if (last?.[0].account === record.account) {
      last.push(record);
    } else {
      runs.push([record]);
    }
  }
  return runs;
}
