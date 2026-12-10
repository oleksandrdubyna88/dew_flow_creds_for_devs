import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CHAIN_DEPTH } from '../dependencyRun';
import { CHANGED_IN_PICKER, FolderFacts, NotRunRow, SHARED_TITLE } from '../folderRun';
import { entryTerminalKey, entryTerminalTitle } from '../terminalTitles';
import {
  FolderScope,
  MAX_PICKER_CHARACTERS,
  MAX_PICKER_ROWS,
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

/** The scoped row of `id`; a test that names a row the scope does not hold fails here. */
function rowOf(scope: FolderScope, id: string): ScopedRow {
  const found = scope.rows.find((r) => r.row.id === id);
  assert.ok(found !== undefined, id);
  return found;
}

test('the_folder_and_three_levels_of_subfolders_are_listed_in_the_order_of_the_expanded_tree', () => {
  const nodes = [
    TOP,
    entry('z', 'f'),
    entry('a', 'f'),
    folder('s1', 'beta', 'f'),
    folder('s0', 'alpha', 'f'),
    entry('b1', 's1'),
    entry('a1', 's0'),
    folder('s00', 'deep', 's0'),
    entry('d1', 's00'),
    folder('s000', 'deeper', 's00'),
    entry('e1', 's000'),
  ];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)), ['e1', 'd1', 'a1', 'b1', 'a', 'z']);
  assert.deepEqual(rowOf(scope, 'e1').path, ['alpha', 'deep', 'deeper']);
  assert.equal(rowOf(scope, 'e1').row.label, 'alpha / deep / deeper / e1');
  assert.equal(rowOf(scope, 'a').row.label, undefined, 'a direct entry is named by its name alone');
  assert.equal(rowOf(scope, 'e1').parent.id, 's000');
});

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

test('only_the_exact_name_skip_is_left_out_not_Skip_and_not_skip_with_a_space', () => {
  const nodes = [TOP, folder('k1', 'Skip', 'f'), entry('x', 'k1'), folder('k2', 'skip ', 'f'), entry('y', 'k2'), folder('k3', 'skip', 'f'), entry('z', 'k3')];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)).sort(), ['x', 'y']);
  assert.equal(scope.skipped, 1);
});

test('the_picked_folder_is_listed_even_when_it_is_named_skip', () => {
  const picked = folder('f', 'skip', null);
  const scope = scopeOf({ nodes: [picked, entry('a', 'f')] }, picked);
  assert.deepEqual(ids(listedRows(picked, scope)), ['a']);
});

test('a_nested_folder_marked_as_trash_is_never_listed', () => {
  const nodes = [TOP, entry('a', 'f'), folder('t', 'Old', 'f', { isTrash: true }), entry('gone', 't')];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)), ['a']);
  assert.ok(!scope.scopeIds.has('gone'));
});

test('a_parent_cycle_ends_the_walk', () => {
  // Synced data can hold a cycle: `s` is a child of `f`, and `f` claims to be a child of `s`. The source throws after a fixed
  // number of calls, so a walk that loops fails here instead of hanging the suite.
  const nodes = [TOP, folder('s', 'sub', 'f'), entry('a', 's'), { ...TOP, parentId: 's' }];
  const base = sourceOf({ nodes });
  let calls = 0;
  const source: ScopeSource = {
    ...base,
    childrenOf: (id) => {
      calls += 1;
      if (calls > 20) {
        throw new Error('the walk did not end');
      }
      return base.childrenOf(id);
    },
  };
  const scope = folderRunScope(TOP, source);
  assert.deepEqual(ids(listedRows(TOP, scope)), ['a']);
});

test('a_folder_named_skip_with_an_invisible_character_is_an_ordinary_folder', () => {
  // Only the exact name leaves a folder out; the page draws the invisible character as an escape, so the person sees why.
  const nodes = [TOP, folder('k', 'skip​', 'f'), entry('a', 'k'), folder('n', 'skip ', 'f'), entry('b', 'n')];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)), ['a', 'b']);
  assert.equal(scope.skipped, 0);
  assert.deepEqual(rowOf(scope, 'a').path, ['skip​']);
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

test('a_dependency_reached_through_another_dependency_that_runs_its_own_counts_too', () => {
  const nodes = [
    TOP,
    folder('o', 'elsewhere', null),
    folder('k', 'skip', 'o'),
    entry('mid', 'o', { dependsOn: ['dep'], runDependencies: true }),
    entry('dep', 'k'),
    entry('a', 'f', { dependsOn: ['mid'], runDependencies: true }),
  ];
  assert.equal(reasonOf(scopeOf({ nodes }), 'a'), IN_SKIP);
});

test('a_dependency_in_skip_that_the_chain_would_not_run_does_not_stop_the_row', () => {
  const base = [TOP, folder('o', 'elsewhere', null), folder('k', 'skip', 'o')];
  const cases: [string, readonly TreeNode[]][] = [
    ['the row does not run its dependencies', [entry('dep', 'k'), entry('a', 'f', { dependsOn: ['dep'] })]],
    ['the dependency has no command', [entry('dep', 'k', { isTerminal: false, command: undefined }), entry('a', 'f', { dependsOn: ['dep'], runDependencies: true })]],
    ['the middle step does not run its own', [entry('dep', 'k'), entry('mid', 'o', { dependsOn: ['dep'] }), entry('a', 'f', { dependsOn: ['mid'], runDependencies: true })]],
  ];
  for (const [what, more] of cases) {
    assert.equal(reasonOf(scopeOf({ nodes: [...base, ...more] }), 'a'), '', what);
  }
});

test('dependencies_that_point_at_each_other_end_the_check', () => {
  const nodes = [
    TOP,
    entry('x', 'f', { dependsOn: ['y'], runDependencies: true }),
    entry('y', 'f', { dependsOn: ['x'], runDependencies: true }),
  ];
  assert.equal(reasonOf(scopeOf({ nodes }), 'x'), '');
});

/** `levels` levels of `width` entries outside the scope, each running its own dependencies, each depending on every entry below. */
function diamond(levels: number, width: number): TreeNode[] {
  const idOf = (level: number, i: number): string => `d${level}-${i}`;
  const below = (level: number): string[] => (level + 1 < levels ? Array.from({ length: width }, (_v, i) => idOf(level + 1, i)) : []);
  return Array.from({ length: levels * width }, (_v, n) => {
    const level = Math.floor(n / width);
    return entry(idOf(level, n % width), 'o', { dependsOn: below(level), runDependencies: true });
  });
}

/** The source of `nodes`, refusing past `cap` reads of a node: a check that revisits shared dependencies stops here, fast. */
function cappedSource(nodes: readonly TreeNode[], cap: number): ScopeSource {
  const plain = sourceOf({ nodes });
  let reads = 0;
  return {
    ...plain,
    nodeOf: (id) => {
      reads += 1;
      assert.ok(reads <= cap, `more than ${cap} node reads: shared dependencies are visited again for every path`);
      return plain.nodeOf(id);
    },
  };
}

// The CodeRabbit review of #469: a shared dependency is checked once per row, not once per path that reaches it.
test('a_wide_diamond_of_shared_dependencies_is_checked_once_per_entry_not_once_per_path', () => {
  const levels = 12;
  const width = 3;
  const nodes = [TOP, folder('o', 'elsewhere', null), ...diamond(levels, width), entry('a', 'f', { dependsOn: ['d0-0', 'd0-1', 'd0-2'], runDependencies: true })];
  // Per path it is 3^12 visits (over half a million); per entry, every entry and the folders above it, a few times over.
  const scope = folderRunScope(TOP, cappedSource(nodes, 10 * levels * width * 3));
  assert.equal(reasonOf(scope, 'a'), '');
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

test('an_entry_that_is_not_a_terminal_entry_is_not_listed_and_is_in_the_scope_ids', () => {
  const nodes = [TOP, entry('a', 'f'), entry('pw', 'f', { isTerminal: false, command: undefined })];
  const scope = scopeOf({ nodes });
  assert.deepEqual(ids(listedRows(TOP, scope)), ['a']);
  assert.ok(scope.scopeIds.has('pw'), 'the chain must not run a non-Terminal entry of the scope either');
});

test('a_terminal_entry_that_cannot_run_is_listed_with_its_reason', () => {
  const nodes = [
    TOP,
    entry('nocmd', 'f', { command: undefined, commandArgs: [] }),
    entry('ctl', 'f', { name: 'c\nd', command: 'ls', commandArgs: [] }),
    entry('badname', 'f', { name: 'bad name' }),
    entry('cfg', 'f', { command: 'openvpn {config}', commandArgs: [] }),
    entry('os', 'f', { terminalOs: 'plan9' }),
    entry('dup1', 'f', { name: 'same' }),
    entry('dup2', 'f', { name: 'same' }),
    entry('ssh', 'f', { sshEntityId: 'missing' }),
  ];
  const scope = scopeOf({ nodes, shellRefusal: (_name, os) => (os === 'plan9' ? 'it runs on plan9' : undefined) });
  assert.deepEqual(ids(listedRows(TOP, scope)).sort(), ['badname', 'cfg', 'ctl', 'dup1', 'dup2', 'nocmd', 'os', 'ssh']);
  assert.equal(reasonOf(scope, 'nocmd'), 'no command');
  assert.match(reasonOf(scope, 'badname'), /cannot stand in for \{name\}/);
  assert.match(reasonOf(scope, 'ctl'), /control character/);
  assert.match(reasonOf(scope, 'cfg'), /config/);
  assert.equal(reasonOf(scope, 'os'), 'it runs on plan9');
  assert.match(reasonOf(scope, 'dup1'), /same name/);
  assert.match(reasonOf(scope, 'dup2'), /same name/);
  assert.ok(reasonOf(scope, 'ssh').length > 0, 'a link to a missing SSH entry has its reason');
});

test('two_rows_that_could_run_under_one_terminal_title_in_different_folders_both_stop', () => {
  const nodes = [TOP, folder('s1', 'work', 'f'), folder('s2', 'other', 'f'), folder('s3', 'work', 's2'), entry('x1', 's1', { name: 'x' }), entry('x2', 's3', { name: 'x' }), entry('y', 's1')];
  const scope = scopeOf({ nodes });
  assert.equal(reasonOf(scope, 'x1'), SHARED_TITLE);
  assert.equal(reasonOf(scope, 'x2'), SHARED_TITLE);
  assert.equal(scope.rows.find((r) => r.row.id === 'y')?.row.kind, 'run', 'a row of its own title still runs');
});

test('a_terminal_open_for_a_row_does_not_mark_a_same_named_row_of_another_folder_as_open', () => {
  const nodes = [TOP, folder('s1', 'one', 'f'), folder('s2', 'two', 'f'), entry('x1', 's1', { name: 'x' }), entry('x2', 's2', { name: 'x' })];
  const scope = scopeOf({ nodes, open: new Set([title('x', nodes[1])]) });
  assert.equal(scope.rows.find((r) => r.row.id === 'x1')?.row.kind, 'open');
  assert.equal(scope.rows.find((r) => r.row.id === 'x2')?.row.kind, 'run');
});

test('a_list_over_the_row_bound_or_the_character_bound_is_refused_and_the_walk_stops_one_row_past_it', () => {
  const many = [TOP, ...Array.from({ length: MAX_PICKER_ROWS + 5 }, (_v, i) => entry(`e${String(i).padStart(5, '0')}`, 'f'))];
  const over = listedRows(TOP, scopeOf({ nodes: many }));
  assert.deepEqual(over, { kind: 'over', bound: 'rows', counted: MAX_PICKER_ROWS + 1 });
  const atBound = listedRows(TOP, scopeOf({ nodes: many.slice(0, MAX_PICKER_ROWS + 1) }));
  assert.equal(atBound.kind, 'list', 'exactly the bound is listed');

  const long = 'x'.repeat(Math.ceil(MAX_PICKER_CHARACTERS / 3));
  const wide = [TOP, ...['a', 'b', 'c', 'd'].map((id) => entry(id, 'f', { command: long, commandArgs: [] }))];
  const tooWide = listedRows(TOP, scopeOf({ nodes: wide }));
  assert.equal(tooWide.kind, 'over');
  assert.equal(tooWide.kind === 'over' ? tooWide.bound : '', 'characters');
  assert.equal(tooWide.kind === 'over' ? tooWide.counted : 0, 3, 'the walk stopped at the row that crossed the bound');
});

// The CodeRabbit review of #469: the page shows a zero width space as `​`, six characters, and the bound counts it so.
test('the_character_bound_counts_a_character_the_page_shows_as_an_escape_at_its_shown_length', () => {
  const unseen = '​'.repeat(Math.ceil(MAX_PICKER_CHARACTERS / 18));
  const wide = [TOP, ...['a', 'b', 'c', 'd'].map((id) => entry(id, 'f', { command: unseen, commandArgs: [] }))];
  const list = listedRows(TOP, scopeOf({ nodes: wide }));
  assert.deepEqual(list, { kind: 'over', bound: 'characters', counted: 3 });
});

test('whether_a_row_can_run_does_not_depend_on_the_search', () => {
  // `b` has the same name as `a`: the search shows `a` only, and `a` still stops, as it does without a search.
  const nodes = [TOP, entry('a', 'f', { name: 'same', tags: ['shown'] }), entry('b', 'f', { name: 'same' })];
  const scope = scopeOf({ nodes });
  const list = listedRows(TOP, scope, () => [nodes[1]]);
  assert.deepEqual(ids(list), ['a']);
  assert.match(reasonIn(list.kind === 'list' ? list.rows : [], 'a'), /same name/);
});

test('a_skip_folder_that_the_search_finds_is_still_left_out', () => {
  const nodes = [TOP, folder('k', 'skip', 'f'), entry('hit', 'k'), entry('a', 'f')];
  const scope = scopeOf({ nodes });
  // The search shows everything: the skip folder and the entry in it too.
  const shownEverything = (node: TreeNode): readonly TreeNode[] => nodes.filter((n) => n.parentId === node.id);
  assert.deepEqual(ids(listedRows(TOP, scope, shownEverything)), ['a']);
});
