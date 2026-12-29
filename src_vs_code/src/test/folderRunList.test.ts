import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CHAIN_DEPTH } from '../dependencyRun';
import { CHANGED_IN_PICKER, FolderFacts, NotRunRow, SHARED_TITLE } from '../folderRun';
import { entryTerminalKey, entryTerminalTitle } from '../terminalTitles';
import {
  FolderScope,
  PickerList,
  ScopeSource,
  ScopedRow,
  folderRunScope,
  listedRows,
  pickedRows,
} from '../folderRunList';
import { siblingOrder } from '../stateKeys';
import { EntityMetadata, TreeNode } from '../types';

/**
 * The picker's list (#463, S1): which Terminal entries of a folder and its subfolders are listed, in the order of the expanded
 * tree, and which of them can run. Every row goes through the real `planFolderRun`.
 */

const folder = (id: string, name: string, parentId: string | null, extra: Partial<TreeNode> = {}): TreeNode => ({
  id,
  name,
  type: 'folder',
  folderType: 'terminal',
  parentId,
  ...extra,
});

const entry = (id: string, parentId: string, details: Partial<EntityMetadata> = {}): TreeNode => ({
  id,
  name: details.name ?? id,
  type: 'entity',
  parentId,
  details: { id, name: id, isSshEnabled: false, isTerminal: true, command: 'tmux attach', commandArgs: [{ value: '-t {name}' }], ...details },
});

const title = (name: string, parent: TreeNode): string => entryTerminalTitle(entryTerminalKey(name, parent));

interface Fixture {
  readonly nodes: readonly TreeNode[];
  /** Titles with a live terminal. */
  readonly open?: ReadonlySet<string>;
  readonly shellRefusal?: FolderFacts['shellRefusal'];
}

function sourceOf(f: Fixture): ScopeSource {
  return {
    childrenOf: (id) => f.nodes.filter((n) => n.parentId === id).sort(siblingOrder),
    factsOf: (parent) => ({
      shellRefusal: f.shellRefusal ?? (() => undefined),
      isOpen: (name) => f.open?.has(title(name, parent)) === true,
      lookup: (id) => f.nodes.find((n) => n.id === id),
    }),
    titleOf: title,
    nodeOf: (id) => f.nodes.find((n) => n.id === id),
  };
}

const TOP = folder('f', 'top', null);

function scopeOf(f: Fixture, picked: TreeNode = TOP): FolderScope {
  return folderRunScope(picked, sourceOf(f));
}

function ids(list: PickerList): string[] {
  assert.equal(list.kind, 'list');
  return list.kind === 'list' ? list.rows.map((r) => r.row.id) : [];
}

/** The reason a row does not run, or `''` when it runs or is not there. */
function reasonIn(rows: readonly ScopedRow[], id: string): string {
  const reasons = rows.map((r) => r.row).filter((row): row is NotRunRow => row.id === id && row.kind === 'notRun');
  return reasons.length === 0 ? '' : reasons[0].reason;
}

const reasonOf = (scope: FolderScope, id: string): string => reasonIn(scope.rows, id);


test('a_folder_named_skip_is_left_out_with_everything_under_it_at_any_depth', () => {
  const nodes = [
    TOP,
    entry('a', 'f'),
    folder('k', 'skip', 'f'),
    entry('in-skip', 'k'),
    folder('k2', 'inner', 'k'),
    entry('deep-in-skip', 'k2'),
    folder('s', 'sub', 'f'),
    entry('b', 's'),
    folder('k3', 'skip', 's'),
    entry('in-deep-skip', 'k3'),
  ];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)), ['b', 'a']);
  assert.ok(!scope.scopeIds.has('in-skip') && !scope.scopeIds.has('deep-in-skip') && !scope.scopeIds.has('in-deep-skip'));
  assert.equal(scope.skipped, 2);
});

test('a_nested_folder_marked_as_trash_is_never_listed', () => {
  const nodes = [TOP, entry('a', 'f'), folder('t', 'Old', 'f', { isTrash: true }), entry('gone', 't')];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)), ['a']);
  assert.ok(!scope.scopeIds.has('gone'));
});

// M2 of the security review: nothing inside a folder named skip runs from the picker, not even as a dependency.
const IN_SKIP = `it depends on "dep", which is in a skip folder`;
const IN_TRASH = `it depends on "dep", which is in the Trash`;

test('an_entry_whose_dependency_is_in_a_skip_folder_or_the_trash_cannot_run', () => {
  const outside = folder('o', 'elsewhere', null);
  const skip = folder('k', 'skip', 'o');
  const deep = folder('k2', 'inner', 'k');
  const trash = folder('t', 'Trash', null, { isTrash: true });
  const cases: [string, TreeNode, string][] = [
    ['in skip', entry('dep', 'k'), IN_SKIP],
    ['below skip', entry('dep', 'k2'), IN_SKIP],
    ['in the Trash', entry('dep', 't'), IN_TRASH],
  ];
  for (const [what, dep, reason] of cases) {
    const nodes = [TOP, outside, skip, deep, trash, dep, entry('a', 'f', { dependsOn: ['dep'], runDependencies: true }), entry('b', 'f')];
    const scope = scopeOf({ nodes });
    assert.equal(reasonOf(scope, 'a'), reason, what);
    assert.equal(reasonOf(scope, 'b'), '', `${what}: a row with no such dependency runs`);
  }
});



/** A row `a` whose chain is `length` steps outside the scope and then `dep` in a `skip` folder. */
function chainOf(length: number): TreeNode[] {
  const steps = Array.from({ length }, (_v, i) => entry(`c${i}`, 'o', { dependsOn: [i + 1 < length ? `c${i + 1}` : 'dep'], runDependencies: true }));
  return [TOP, folder('o', 'elsewhere', null), folder('k', 'skip', 'o'), ...steps, entry('dep', 'k'), entry('a', 'f', { dependsOn: ['c0'], runDependencies: true })];
}

test('the_check_follows_the_chain_as_deep_as_the_chain_goes_and_a_deeper_chain_cannot_run', () => {
  // The chain refuses rather than follows a dependency deeper than MAX_CHAIN_DEPTH; the check stops at the same step and says so,
  // so a row is never ticked on a check that did not reach the end of its chain.
  assert.equal(reasonOf(scopeOf({ nodes: chainOf(MAX_CHAIN_DEPTH - 1) }), 'a'), IN_SKIP, 'the last step the chain follows is checked');
  assert.equal(reasonOf(scopeOf({ nodes: chainOf(MAX_CHAIN_DEPTH) }), 'a'), `its chain of dependencies is deeper than ${MAX_CHAIN_DEPTH} steps`);
});

// L2: what the person read includes the system a line is written for and what it runs first.
test('a_row_whose_system_or_dependencies_changed_is_not_what_was_shown', () => {
  const was = scopeOf({ nodes: [TOP, entry('a', 'f')] });
  const changes: [string, Partial<EntityMetadata>][] = [
    ['terminalOs', { terminalOs: 'windows' }],
    ['dependsOn', { dependsOn: ['x'] }],
    ['runDependencies', { runDependencies: true }],
  ];
  for (const [what, change] of changes) {
    const now = scopeOf({ nodes: [TOP, entry('a', 'f', change)] });
    const picked = pickedRows(was.rows, now, [0]);
    assert.equal(picked[0].kind, 'notRun', what);
    assert.equal(picked[0].kind === 'notRun' ? picked[0].reason : '', CHANGED_IN_PICKER, what);
  }
  assert.equal(pickedRows(was.rows, scopeOf({ nodes: [TOP, entry('a', 'f')] }), [0])[0].kind, 'run', 'unchanged runs');
});

test('two_rows_that_could_run_under_one_terminal_title_in_different_folders_both_stop', () => {
  const nodes = [TOP, folder('s1', 'work', 'f'), folder('s2', 'other', 'f'), folder('s3', 'work', 's2'), entry('x1', 's1', { name: 'x' }), entry('x2', 's3', { name: 'x' }), entry('y', 's1')];
  const scope = scopeOf({ nodes });
  assert.equal(reasonOf(scope, 'x1'), SHARED_TITLE);
  assert.equal(reasonOf(scope, 'x2'), SHARED_TITLE);
  assert.equal(scope.rows.find((r) => r.row.id === 'y')?.row.kind, 'run', 'a row of its own title still runs');
});
