import { MAX_CHAIN_DEPTH, isExecutableStep } from './dependencyRun';
import { CHANGED_IN_PICKER, FolderFacts, FolderRow, NO_LONGER_UNDER, NotRunRow, SHARED_TITLE, planFolderRun } from './folderRun';
import { pickerVisible } from './folderRunPickerPage';
import { isTrashFolder } from './trash';
import { EntityMetadata, TreeNode } from './types';

/**
 * The folder run picker's list (#463): the pure half. Which Terminal entries of a folder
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
  /** Any node of the account by id, as storage holds it: a dependency and the folders above it. */
  readonly nodeOf: (id: string) => TreeNode | undefined;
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
  return { rows: skippedDependenciesStopped(sharedTitlesStopped(walked.rows, source), source), scopeIds: new Set(walked.ids), skipped: walked.skipped };
}

/**
 * Nothing in a folder named `skip` runs from the picker, not even as a dependency (the owner's rule; the security review's M2).
 * A row that runs its dependencies first (`runDependencies`) and whose chain would reach an entry inside a `skip` folder, or in
 * the Trash, cannot run, and says which. The chain is followed as `planDependencyRun` follows it: a step with a line, and
 * further only through a step that runs its own dependencies.
 */
function skippedDependenciesStopped(rows: readonly ScopedRow[], source: ScopeSource): readonly ScopedRow[] {
  return rows.map((scoped) => {
    const reason = scoped.row.kind === 'notRun' ? undefined : forbiddenChainOf(scoped.row.details, source.nodeOf);
    return reason === undefined ? scoped : stopped(scoped, reason);
  });
}

/** The reason `details`' chain would run something in `skip` or the Trash, or go deeper than the chain does; `undefined` for none. */
function forbiddenChainOf(details: EntityMetadata, nodeOf: ScopeSource['nodeOf']): string | undefined {
  return forbiddenDependency(details, { source: { nodeOf }, checked: new Set() }, []);
}

/**
 * The same check once more, right before the chain starts (the second CodeRabbit round on #469): the scope was judged before
 * Run's trust write, and a dependency moved into `skip` or the Trash during it would still run. `nodeOf` reads storage NOW; a
 * row whose chain reaches one is not typed, with the reason, and its dependencies are not asked for.
 */
export function chainsCheckedAgain(rows: readonly FolderRow[], nodeOf: ScopeSource['nodeOf']): readonly FolderRow[] {
  return rows.map((row) => {
    const reason = row.kind === 'notRun' ? undefined : forbiddenChainOf(row.details, nodeOf);
    return reason === undefined ? row : notTyped(row, reason);
  });
}

/**
 * One row's check. `checked` holds every dependency already looked at for this row: a shared one is looked at once, not once per
 * path that reaches it (the CodeRabbit review of #469: 25 levels of two would be 67 million visits). That is sound because a
 * dependency, once looked at, was either followed to the end (nothing forbidden below it) or ended the check with a reason.
 */
interface Check {
  readonly source: Pick<ScopeSource, 'nodeOf'>;
  readonly checked: Set<string>;
}

/** The reason the first dependency of `from` that the chain would run lies in `skip` or the Trash; `undefined` for none. */
function forbiddenDependency(from: EntityMetadata, check: Check, path: readonly string[]): string | undefined {
  return from.runDependencies === true ? firstForbidden(from, check, [...path, from.id]) : undefined;
}

/** The first of `from`'s dependencies, in its order, that is forbidden or leads to one; a dependency already on `path` ends there. */
function firstForbidden(from: EntityMetadata, check: Check, path: readonly string[]): string | undefined {
  return (from.dependsOn ?? [])
    .filter((id) => !path.includes(id))
    .reduce<string | undefined>((found, id) => found ?? dependencyReason(id, check, path), undefined);
}

/** Whether the chain would run this dependency: an entry with a line. Anything else is not a step and runs nothing. */
const isStep = (details: EntityMetadata | undefined): details is EntityMetadata => details !== undefined && isExecutableStep(details);

/** The chain's own depth bound (`planDependencyRun`): it refuses a step deeper than that, and so does this check. */
function dependencyReason(id: string, check: Check, path: readonly string[]): string | undefined {
  if (check.checked.has(id)) {
    return undefined;
  }
  if (path.length > MAX_CHAIN_DEPTH) {
    return `its chain of dependencies is deeper than ${MAX_CHAIN_DEPTH} steps`;
  }
  check.checked.add(id);
  return stepReason(check.source.nodeOf(id), check, path);
}

function stepReason(node: TreeNode | undefined, check: Check, path: readonly string[]): string | undefined {
  if (node === undefined || !isStep(node.details)) {
    return undefined;
  }
  const where = forbiddenPlace(node, check.source, new Set());
  return where === undefined ? forbiddenDependency(node.details, check, path) : `it depends on "${node.name}", which is ${where}`;
}

const parentOf = (node: TreeNode, source: Pick<ScopeSource, 'nodeOf'>): TreeNode | undefined => (node.parentId == null ? undefined : source.nodeOf(node.parentId));

/** The same question for any entry of the vault (#470): what lies there does not come back after a restart either. */
export function inForbiddenPlace(node: TreeNode, nodeOf: ScopeSource['nodeOf']): boolean {
  return forbiddenPlace(node, { nodeOf }, new Set()) !== undefined;
}

/** `in a skip folder` or `in the Trash` when a folder above `node` is one; `undefined` otherwise. A cycle of parents ends it. */
function forbiddenPlace(node: TreeNode, source: Pick<ScopeSource, 'nodeOf'>, above: ReadonlySet<string>): string | undefined {
  const parent = parentOf(node, source);
  if (parent === undefined || above.has(parent.id)) {
    return undefined;
  }
  return placeOf(parent) ?? forbiddenPlace(parent, source, new Set([...above, parent.id]));
}

function placeOf(folder: TreeNode): string | undefined {
  if (isTrashFolder(folder)) {
    return 'in the Trash';
  }
  return isSkip(folder) ? 'in a skip folder' : undefined;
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
/** Plain code-unit order: equal titles sit together. localeCompare can call two different titles equal and split a pair. */
const byCodeUnit = (a: string, b: string): number => Number(a > b) - Number(a < b);

function sharedTitlesStopped(rows: readonly ScopedRow[], source: ScopeSource): readonly ScopedRow[] {
  const titleOf = (scoped: ScopedRow): string => source.titleOf(scoped.row.name, scoped.parent);
  // Sorted, a repeated title sits next to itself: n log n, where indexOf per title was n² (20,000 rows, 200 million compares).
  const sorted = rows.filter((scoped) => scoped.row.kind !== 'notRun').map(titleOf).sort(byCodeUnit);
  const shared = new Set(sorted.filter((title, i) => i > 0 && sorted[i - 1] === title));
  return rows.map((scoped) => (scoped.row.kind !== 'notRun' && shared.has(titleOf(scoped)) ? stopped(scoped, SHARED_TITLE) : scoped));
}

function stopped(scoped: ScopedRow, reason: string): ScopedRow {
  const { id, name, label } = scoped.row;
  return { ...scoped, row: { kind: 'notRun', id, name, reason, ...(label === undefined ? {} : { label }) } };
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
  return JSON.stringify([row.name, lineOf(row), row.label ?? null, scoped.parent.id, scoped.path, linkOf(row), runsOn(row)]);
}

const lineOf = (row: FolderRow): string => (row.kind === 'notRun' ? '' : row.line);

/** The system the line is written for, and what the chain runs before it (the security review's L2). */
function runsOn(row: FolderRow): readonly unknown[] | null {
  return row.kind === 'notRun' ? null : chainFacts(row.details);
}

const chainFacts = (details: EntityMetadata): readonly unknown[] => [details.terminalOs ?? null, details.runDependencies === true, details.dependsOn ?? []];

/** The SSH link a row runs over: the SSH entry, its name, the person's line and the one remote argument; `null` for none. */
function linkOf(row: FolderRow): readonly string[] | null {
  const remote = row.kind === 'notRun' ? undefined : row.remote;
  return remote === undefined ? null : [remote.ssh.id, remote.sshName, remote.line, remote.remoteCommand];
}

const sameAsShown = (was: ScopedRow, now: ScopedRow): boolean => fingerprint(was) === fingerprint(now);

/** The characters a row puts on the page: its label and its line or reason, as the page shows them (`pickerVisible`). */
function shownLength(row: FolderRow): number {
  const text = row.kind === 'notRun' ? row.reason : row.line;
  return pickerVisible(row.label ?? row.name).length + pickerVisible(text).length;
}
