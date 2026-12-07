import { CHANGED_IN_PICKER, FolderFacts, FolderRow, NO_LONGER_UNDER, NotRunRow, SHARED_TITLE, planFolderRun } from './folderRun';
import { escapeControl } from './transitSecretReport';
import { isTrashFolder } from './trash';
import { TreeNode } from './types';

/**
 * The folder run picker's list (#463, `todo/PLAN_folder_run_picker.md` §2): the pure half. Which Terminal entries of a folder
 * and of every subfolder the picker lists, in the order of the fully expanded tree, and which of them can run.
 *
 * <p>Whether a row can run is today's `planFolderRun`, per walked folder over that folder's UNFILTERED children with that
 * folder's own facts, so the search never changes it; then one more reason across folders: two rows that could run under one
 * terminal title would share a terminal, so neither runs. A line is reached only through `planFolderRun`.</p>
 *
 * <p>What is listed under a search is what the filtered tree shows under the folder: the caller hands in the tree's own
 * `shownChildrenOf` (`treeSearch.shownChildren`), and this module imports no search code, so the rule exists once. A folder
 * named exactly {@link SKIP_FOLDER_NAME} below the picked one, a Trash folder and a folder already visited (a parent cycle in
 * synced data) are never entered, by the one function {@link enters} that both walks call.</p>
 */

/** The exact name of a folder the picker leaves out with everything in it (the owner's decision 2). `Skip` is not it. */
export const SKIP_FOLDER_NAME = 'skip';

/** The most rows one picker lists: chosen, not measured. A bigger list opens no picker. */
export const MAX_PICKER_ROWS = 2000;

/** The most characters of names and lines, as shown, one picker holds: chosen, not measured. */
export const MAX_PICKER_CHARACTERS = 1_000_000;

/** What the walk reads: storage's unfiltered children, a folder's facts, and a terminal's title. */
export interface ScopeSource {
  readonly childrenOf: (folderId: string) => readonly TreeNode[];
  readonly factsOf: (folder: TreeNode) => FolderFacts;
  readonly titleOf: (name: string, folder: TreeNode) => string;
}

/** One Terminal entry of the scope: its row, its direct parent and the folder names from the picked folder down to it. */
export interface ScopedRow {
  readonly row: FolderRow;
  readonly parent: TreeNode;
  readonly path: readonly string[];
}

export interface FolderScope {
  /** Every Terminal entry of the scope, in the order of the expanded tree. */
  readonly rows: readonly ScopedRow[];
  /** Every entry of the scope, of any kind: the chain's `exclude`. */
  readonly scopeIds: ReadonlySet<string>;
  /** How many folders named `skip` were left out. */
  readonly skipped: number;
}

export type PickerList =
  | { readonly kind: 'list'; readonly rows: readonly ScopedRow[] }
  | { readonly kind: 'over'; readonly bound: 'rows' | 'characters'; readonly counted: number };

/** Whether a walk enters `child`: a folder, not named `skip`, not a Trash, not visited. */
function enters(child: TreeNode, visited: ReadonlySet<string>): boolean {
  return child.type === 'folder' && child.name !== SKIP_FOLDER_NAME && !isTrashFolder(child) && !visited.has(child.id);
}

function isSkip(child: TreeNode): boolean {
  return child.type === 'folder' && child.name === SKIP_FOLDER_NAME;
}

interface Walked {
  readonly rows: readonly ScopedRow[];
  readonly ids: readonly string[];
  readonly skipped: number;
}

/** The scope of the picked folder: the walk of D5, then the cross-folder title reason of D6. */
export function folderRunScope(folder: TreeNode, source: ScopeSource): FolderScope {
  const walked = walk(folder, [], source, new Set<string>());
  return { rows: sharedTitlesStopped(walked.rows, source), scopeIds: new Set(walked.ids), skipped: walked.skipped };
}

/**
 * In each folder its subfolders first, each whole, then its own entries (`siblingOrder`, as storage hands them over).
 * `ancestors` is a new set per level: a node has one parent, so a cycle can only run through the folders above it.
 */
function walk(folder: TreeNode, path: readonly string[], source: ScopeSource, ancestors: ReadonlySet<string>): Walked {
  const visited: ReadonlySet<string> = new Set([...ancestors, folder.id]);
  const children = source.childrenOf(folder.id);
  const below = children.filter((child) => enters(child, visited)).map((child) => walk(child, [...path, child.name], source, visited));
  const plan = planFolderRun(children, source.factsOf(folder));
  const terminal = new Set(children.filter((child) => child.type !== 'folder' && child.details?.isTerminal === true).map((child) => child.id));
  const own = plan.rows.filter((row) => terminal.has(row.id)).map((row) => ({ row: labelled(row, path), parent: folder, path }));
  return {
    rows: [...below.flatMap((w) => w.rows), ...own],
    ids: [...below.flatMap((w) => w.ids), ...plan.directIds],
    skipped: below.reduce((sum, w) => sum + w.skipped, children.filter(isSkip).length),
  };
}

function labelled(row: FolderRow, path: readonly string[]): FolderRow {
  return path.length === 0 ? row : { ...row, label: [...path, row.name].join(' / ') };
}

/** Two rows that could run with one terminal title, in different folders, would share a terminal: neither runs. */
function sharedTitlesStopped(rows: readonly ScopedRow[], source: ScopeSource): readonly ScopedRow[] {
  const titleOf = (scoped: ScopedRow): string => source.titleOf(scoped.row.name, scoped.parent);
  // Sorted, a repeated title sits next to itself: n log n, where indexOf per title was n² (20,000 rows, 200 million compares).
  const sorted = rows.filter((scoped) => scoped.row.kind !== 'notRun').map(titleOf).sort();
  const shared = new Set(sorted.filter((title, i) => i > 0 && sorted[i - 1] === title));
  return rows.map((scoped) => (scoped.row.kind !== 'notRun' && shared.has(titleOf(scoped)) ? stopped(scoped) : scoped));
}

function stopped(scoped: ScopedRow): ScopedRow {
  const { id, name, label } = scoped.row;
  return { ...scoped, row: { kind: 'notRun', id, name, reason: SHARED_TITLE, ...(label === undefined ? {} : { label }) } };
}

/**
 * The rows the picker lists: every Terminal row of the scope, or, with `shownChildrenOf` (a search), those the filtered tree
 * reaches under the folder. Over a bound it is an answer of its own kind, counted one row past the bound.
 */
export function listedRows(folder: TreeNode, scope: FolderScope, shownChildrenOf?: (node: TreeNode) => readonly TreeNode[]): PickerList {
  const reached = shownChildrenOf === undefined ? undefined : reachedIds(folder, shownChildrenOf, new Set<string>());
  const candidates = reached === undefined ? scope.rows : scope.rows.filter((scoped) => reached.has(scoped.row.id));
  return bounded(candidates);
}

function reachedIds(folder: TreeNode, shownChildrenOf: (node: TreeNode) => readonly TreeNode[], visited: Set<string>): ReadonlySet<string> {
  visited.add(folder.id);
  const shown = shownChildrenOf(folder);
  const below = shown.filter((child) => enters(child, visited)).flatMap((child) => [...reachedIds(child, shownChildrenOf, visited)]);
  return new Set([...below, ...shown.filter((child) => child.type !== 'folder').map((child) => child.id)]);
}

function bounded(rows: readonly ScopedRow[]): PickerList {
  let characters = 0;
  for (let i = 0; i < rows.length; i += 1) {
    if (i + 1 > MAX_PICKER_ROWS) {
      return { kind: 'over', bound: 'rows', counted: i + 1 };
    }
    characters += shownLength(rows[i].row);
    if (characters > MAX_PICKER_CHARACTERS) {
      return { kind: 'over', bound: 'characters', counted: i + 1 };
    }
  }
  return { kind: 'list', rows };
}

/**
 * Run, after the picker (D12, the parent plan §5 step 3): each chosen row of the page (`shown`, by index, in list order) held
 * against the row the FRESH scope gives for the same entry id. A row the scope no longer holds, a row that cannot run now and a
 * row whose name, line, folder or SSH link is not what the page was sent are not typed, each with its reason; any other is the
 * fresh row, with the `run` or `open` kind the page showed. Whether it still matches the search is not asked: the consent was
 * for the line.
 */
export function pickedRows(shown: readonly ScopedRow[], fresh: FolderScope, chosen: readonly number[]): readonly FolderRow[] {
  const now = new Map(fresh.rows.map((scoped) => [scoped.row.id, scoped]));
  return chosen.map((index) => picked(shown[index], now.get(shown[index].row.id)));
}

function picked(was: ScopedRow, now: ScopedRow | undefined): FolderRow {
  return now === undefined ? notTyped(was.row, NO_LONGER_UNDER) : pickedNow(was, now);
}

function pickedNow(was: ScopedRow, now: ScopedRow): FolderRow {
  if (now.row.kind === 'notRun') {
    return notTyped(was.row, now.row.reason);
  }
  return was.row.kind !== 'notRun' && sameAsShown(was, now) ? { ...now.row, kind: was.row.kind } : notTyped(was.row, CHANGED_IN_PICKER);
}

function notTyped(row: FolderRow, reason: string): NotRunRow {
  return { kind: 'notRun', id: row.id, name: row.name, reason, ...(row.label === undefined ? {} : { label: row.label }) };
}

/** What the page showed of a row, and what a run of it depends on: name, line, label, folder (by id and by path), SSH link. */
function fingerprint(scoped: ScopedRow): string {
  const row = scoped.row;
  return JSON.stringify([row.name, lineOf(row), row.label ?? null, scoped.parent.id, scoped.path, linkOf(row)]);
}

const lineOf = (row: FolderRow): string => (row.kind === 'notRun' ? '' : row.line);

/** The SSH link a row runs over: the SSH entry, its name, the person's line and the one remote argument; `null` for none. */
function linkOf(row: FolderRow): readonly string[] | null {
  const remote = row.kind === 'notRun' ? undefined : row.remote;
  return remote === undefined ? null : [remote.ssh.id, remote.sshName, remote.line, remote.remoteCommand];
}

const sameAsShown = (was: ScopedRow, now: ScopedRow): boolean => fingerprint(was) === fingerprint(now);

/** The characters a row puts on the page: its label and its line or reason, as shown. */
function shownLength(row: FolderRow): number {
  const text = row.kind === 'notRun' ? row.reason : row.line;
  return escapeControl(row.label ?? row.name).length + escapeControl(text).length;
}
