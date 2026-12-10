import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { CHANGED_IN_PICKER, NO_LONGER_UNDER, PICKER_UNREADABLE, TICKS_NOT_SAVED } from '../folderRun';
import { PICKS_KEY, parsePicks } from '../folderRunMemory';
import { chainTerminalTitle } from '../terminalTitles';
import type { TreeNode } from '../types';
import { FOLDER, FolderWorld, FolderWorldOptions, L, T, choose, folderWorld, modalNumber, named, needing, session, step } from './folderWorld';
import { titleIn, until } from './vpnWorld';

/**
 * The folder run picker's road (#463, `todo/PLAN_folder_run_picker_E1.md` S4): the real `credSshManager.runFolder` handler under
 * the `vscode` stub, with the picker's panel faked by `fakePicker.ts` and answered here, message by message, as the page would.
 */

const MANUAL: FolderWorldOptions = { picker: 'manual' };

const SUB: TreeNode = { id: 's', name: 'sub', type: 'folder', folderType: 'terminal', parentId: 'f' };

/** A Terminal entry stored in the folder `parentId`. */
function placed(name: string, parentId: string): TreeNode {
  return { id: name, name, type: 'entity', parentId, details: session(name) };
}

/** Click (the folder's arrow, or `target`) and wait for picker number `n`; `done` settles when that click's picker is gone. */
async function open(w: FolderWorld, n = 1, target?: unknown): Promise<{ done: Promise<void> }> {
  const done = target === undefined ? w.click() : w.click(target);
  await until(() => w.panels.length >= n && w.panels[n - 1].htmlWrites > 0, `picker ${n}`);
  return { done };
}

/** Press Run (or the closing button) with the rows `rows` ticked, and wait for the click to end. */
async function run(w: FolderWorld, done: Promise<void>, rows: number[], closing = false, panel = 0): Promise<void> {
  w.panels[panel].send({ type: 'run', rows, closing });
  await done;
}

/** The lines the page was sent, in row order (rows that cannot run have none). */
function linesOf(html: string): string[] {
  return [...html.matchAll(/<pre class="line">([^<]*)<\/pre>/g)].map((m) => m[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

function replace(w: FolderWorld, id: string, patch: Partial<TreeNode>): void {
  const at = w.nodes.findIndex((n) => n.id === id);
  w.nodes[at] = { ...w.nodes[at], ...patch };
}

function pairRows(w: FolderWorld): Record<string, number> | undefined {
  return parsePicks(w.trust.get(PICKS_KEY) as unknown).pairs[0]?.rows;
}

const last = (list: readonly string[]): string => list[list.length - 1];

// ---- The picker opens; nothing happens until Run ------------------------------------------------------------

test('the_arrow_opens_a_picker_and_types_nothing_trusts_nothing_and_closes_nothing', async () => {
  const w = folderWorld([session('o'), session('a')], { ...MANUAL, preopened: [T('o')] });

  const { done } = await open(w);

  assert.equal(w.panels.length, 1);
  assert.deepEqual(w.terminals.map((t) => [t.name, t.disposed, t.sent]), [[T('o'), 0, []]]);
  assert.equal(isCommandTrusted(w.trust, 'a', L('a')), false);
  assert.equal(w.activity(), 1);
  w.panels[0].send({ type: 'cancel' });
  await done;
  assert.equal(w.panels[0].disposed, true);
  assert.equal(w.terminals.length, 1);
  assert.deepEqual(w.infos, []);
});

test('the_panel_runs_scripts_loads_no_local_resource_and_keeps_its_page_while_hidden', async () => {
  const w = folderWorld([session('a')], MANUAL);

  const { done } = await open(w);

  assert.deepEqual(w.panels[0].options, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
  assert.equal(w.panels[0].title, `Run in Folder: ${FOLDER}`);
  w.panels[0].send({ type: 'cancel' });
  await done;
});

test('the_page_is_written_once_per_panel', async () => {
  const w = folderWorld([session('a')], MANUAL);
  const { done } = await open(w);

  w.panels[0].send({ type: 'zoom', delta: 1, field: '' });
  await until(() => w.panels[0].posted.length >= 1, 'the zoom push');

  assert.equal(w.panels[0].htmlWrites, 1, 'the page is assigned once; the zoom is a message');
  assert.equal((w.panels[0].posted[0] as { type: string }).type, 'uiScale');
  w.panels[0].send({ type: 'cancel' });
  await done;
});

// ---- Run types what was shown, ticked, unchanged ---------------------------------------------------------------

test('run_types_exactly_the_lines_the_page_was_sent_for_the_ticked_rows_in_tree_order', async () => {
  const w = folderWorld([session('a'), session('b')], { ...MANUAL, more: [SUB, placed('x', 's')] });
  const { done } = await open(w);
  const lines = linesOf(w.panels[0].html);
  assert.deepEqual(lines, [L('x'), L('a'), L('b')], 'a subfolder first, whole, then the folder\'s own entries');

  await run(w, done, [2, 0]);

  assert.deepEqual(w.terminals.map((t) => [t.name, t.sent]), [[titleIn(SUB, 'x'), [lines[0]]], [T('b'), [lines[2]]]]);
});

test('an_unticked_row_is_never_typed_and_never_trusted', async () => {
  const w = folderWorld([session('a'), session('b')], MANUAL);
  const { done } = await open(w);

  await run(w, done, [1]);

  assert.deepEqual(named(w, 'a'), []);
  assert.equal(isCommandTrusted(w.trust, 'a', L('a')), false);
  assert.equal(isCommandTrusted(w.trust, 'b', L('b')), true);
});

test('an_entry_whose_line_name_folder_or_ssh_link_changed_while_the_picker_was_open_is_not_typed_and_is_named', async () => {
  // The SSH link's cases (a host, a jump host, an unlinked row) are sshRoadFolder.test.ts's `snapshot_*` tests.
  const cases: [string, (w: FolderWorld) => void, string][] = [
    ['line', (w) => replace(w, 'a', { details: session('a', { commandArgs: [{ value: '-t evil' }] }) }), 'a'],
    ['name', (w) => replace(w, 'a', { name: 'a2', details: session('a', { name: 'a2' }) }), 'a'],
    ['folder', (w) => replace(w, 's', { name: 'renamed' }), 'sub / x'],
  ];
  for (const [what, change, label] of cases) {
    const w = folderWorld([session('a')], { ...MANUAL, more: [SUB, placed('x', 's')] });
    const { done } = await open(w);
    change(w);

    await run(w, done, [0, 1]);

    const typed = w.terminals.flatMap((t) => t.sent);
    assert.equal(typed.length, 1, what);
    assert.match(last(w.infos), new RegExp(`^Typed 1 of 2 in ".*"\\. Not run: ${label} — ${CHANGED_IN_PICKER}\\.`), what);
  }
});

test('an_entry_trashed_deleted_or_moved_under_a_skip_folder_while_the_picker_was_open_is_not_typed', async () => {
  const skip: TreeNode = { id: 'k', name: 'skip', type: 'folder', folderType: 'terminal', parentId: 'f' };
  const cases: [string, (w: FolderWorld) => void][] = [
    ['trashed', (w) => replace(w, 'a', { parentId: 'trash' })],
    ['deleted', (w) => void w.nodes.splice(w.nodes.findIndex((n) => n.id === 'a'), 1)],
    ['under skip', (w) => (w.nodes.push(skip), replace(w, 'a', { parentId: 'k' }))],
  ];
  for (const [what, change] of cases) {
    const w = folderWorld([session('a')], { ...MANUAL, trash: true });
    const { done } = await open(w);
    change(w);

    await run(w, done, [0]);

    assert.deepEqual(w.terminals, [], what);
    assert.equal(last(w.warnings), `Typed 0 of 1 in "${FOLDER}". Not run: a — ${NO_LONGER_UNDER}.`, what);
  }
});

test('an_entry_trashed_while_the_memory_is_being_written_at_run_is_not_typed', async () => {
  // The comparison reads the folder after the memory's await, not before it (the code review of #463).
  const state: { w?: FolderWorld; armed: boolean } = { armed: false };
  const w = folderWorld([session('a')], { ...MANUAL, trash: true, duringPicksWrite: () => state.armed && state.w !== undefined && replace(state.w, 'a', { parentId: 'trash' }) });
  state.w = w;
  const { done } = await open(w);
  state.armed = true;

  await run(w, done, [0]);

  assert.deepEqual(w.terminals, []);
  assert.equal(last(w.warnings), `Typed 0 of 1 in "${FOLDER}". Not run: a — ${NO_LONGER_UNDER}.`);
});

test('an_entry_that_stopped_matching_the_search_and_is_otherwise_as_shown_is_typed', async () => {
  const w = folderWorld([session('alpha'), session('beta')], { ...MANUAL, search: 'alp' });
  const { done } = await open(w);
  assert.deepEqual(linesOf(w.panels[0].html), [L('alpha')], 'the list is the tree\'s');

  w.search.query = 'zzz';
  await run(w, done, [0]);

  assert.deepEqual(named(w, 'alpha').map((t) => t.sent), [[L('alpha')]]);
});

test('a_folder_trashed_or_retyped_while_the_picker_was_open_runs_nothing', async () => {
  const cases: [Partial<TreeNode>, RegExp][] = [
    [{ parentId: 'trash' }, /is in the Trash, so nothing in it runs/],
    [{ folderType: 'any' }, /is not a Terminal folder/],
  ];
  for (const [patch, said] of cases) {
    const w = folderWorld([session('a')], { ...MANUAL, trash: true });
    const { done } = await open(w);
    replace(w, 'f', patch);

    await run(w, done, [0]);

    assert.deepEqual(w.terminals, []);
    assert.match(last(w.warnings), said);
    assert.equal(isCommandTrusted(w.trust, 'a', L('a')), false);
  }
});

// ---- What the page may send --------------------------------------------------------------------------------------

test('a_message_that_carries_text_types_nothing_and_closes_the_picker', async () => {
  const w = folderWorld([session('a')], MANUAL);
  const { done } = await open(w);

  w.panels[0].send({ type: 'run', rows: [0], closing: false, line: 'x' });
  await done;

  assert.equal(w.panels[0].disposed, true);
  assert.deepEqual(w.terminals, []);
  assert.equal(isCommandTrusted(w.trust, 'a', L('a')), false);
  assert.deepEqual(w.warnings, [PICKER_UNREADABLE]);
  assert.equal(w.logged.filter((line) => line.level === 'warn' && line.source === 'folderRun').length, 1);
});

test('a_second_run_message_does_nothing', async () => {
  const w = folderWorld([session('a')], MANUAL);
  const { done } = await open(w);

  w.panels[0].send({ type: 'run', rows: [0], closing: false });
  w.panels[0].send({ type: 'run', rows: [0], closing: false });
  await done;

  assert.deepEqual(named(w, 'a').map((t) => t.sent), [[L('a')]]);
  assert.equal(w.infos.length, 1);
});

test('a_lock_closes_the_picker_and_a_message_after_it_types_nothing', async () => {
  const w = folderWorld([session('a')], MANUAL);
  const { done } = await open(w);

  w.lock();
  await done;
  w.panels[0].send({ type: 'run', rows: [0], closing: false });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(w.panels[0].disposed, true);
  assert.deepEqual(w.terminals, []);
  assert.equal(isCommandTrusted(w.trust, 'a', L('a')), false);
});

test('the_lock_notice_does_not_count_the_picker_as_a_form', async () => {
  const w = folderWorld([session('a')], MANUAL);
  const { done } = await open(w);
  // The instance the world's modules hold: `loadWithVscode` evicted the graph and loaded it once.
  const { formPanels } = require('../formPanels') as typeof import('../formPanels');

  assert.equal(formPanels.count(), 0, 'the picker is in its own registry, never in formPanels');
  w.lock();
  await done;
});

test('a_click_on_another_arrow_replaces_the_open_picker', async () => {
  const g: TreeNode = { id: 'g', name: 'g', type: 'folder', folderType: 'terminal', parentId: null };
  const w = folderWorld([session('a')], { ...MANUAL, more: [g, placed('y', 'g')] });
  const first = await open(w);

  const second = await open(w, 2, { kind: 'node', accountId: 'a1', node: g });
  await first.done;
  w.panels[0].send({ type: 'run', rows: [0], closing: false });

  assert.equal(w.panels[0].disposed, true);
  await run(w, second.done, [0], false, 1);
  assert.deepEqual(w.terminals.map((t) => [t.name, t.sent]), [[titleIn(g, 'y'), [L('y')]]]);
});

// ---- Closing ----------------------------------------------------------------------------------------------------

test('close_open_terminals_and_run_closes_only_the_terminals_recorded_when_the_page_was_made', async () => {
  const w = folderWorld([session('o')], { ...MANUAL, preopened: [T('o'), 'something else'] });
  const { done } = await open(w);

  await run(w, done, [0], true);

  assert.deepEqual(w.terminals.map((t) => [t.name, t.disposed, t.sent]), [[T('o'), 1, []], ['something else', 0, []], [T('o'), 0, [L('o')]]]);

  const late = folderWorld([session('o')], { ...MANUAL, preopened: [T('o')] });
  const opened = await open(late);
  late.list(late.open(T('o'))); // opened after the page was made: not recorded, so not authorised
  await run(late, opened.done, [0], true);
  assert.deepEqual(late.terminals.map((t) => t.disposed), [0, 0], 'nothing closed: the newcomer leaves its row alone');
  assert.match(last(late.warnings), /Left alone, terminal already open: o\./);
});

test('close_open_terminals_and_run_leaves_the_terminal_of_an_unticked_open_row_open', async () => {
  const w = folderWorld([session('o'), session('p')], { ...MANUAL, preopened: [T('o'), T('p')] });
  const { done } = await open(w);

  await run(w, done, [0], true);

  assert.deepEqual(named(w, 'o').map((t) => [t.disposed, t.sent]), [[1, []], [0, [L('o')]]]);
  assert.deepEqual(named(w, 'p').map((t) => [t.disposed, t.sent]), [[0, []]]);
});

test('run_leaves_a_ticked_row_alone_when_its_terminal_is_open', async () => {
  const w = folderWorld([session('o')], { ...MANUAL, preopened: [T('o')] });
  const { done } = await open(w);

  await run(w, done, [0]);

  assert.deepEqual(named(w, 'o').map((t) => [t.disposed, t.sent]), [[0, []]]);
  assert.equal(last(w.warnings), `Typed 0 of 1 in "${FOLDER}". Left alone, terminal already open: o.`);
});

// ---- The chain, the titles, the report ---------------------------------------------------------------------------

test('an_entry_of_the_scope_named_under_depends_on_is_not_run_by_the_chain_and_one_outside_the_scope_is', async () => {
  const w = folderWorld([needing('a', 'x', 'dep')], { ...MANUAL, more: [SUB, placed('x', 's')], outside: [step('dep')] });
  const { done } = await open(w);

  await run(w, done, [1]);

  assert.deepEqual(w.terminals.filter((t) => t.name === chainTerminalTitle(FOLDER)).map((t) => t.executed), [['do-dep']]);
  assert.deepEqual(w.terminals.filter((t) => t.name === titleIn(SUB, 'x')), [], 'x is in the scope: not a step');
  assert.deepEqual(named(w, 'a').map((t) => t.sent), [[L('a')]]);
});

test('a_row_below_a_subfolder_runs_under_its_own_folders_title_and_the_report_names_it_with_its_path', async () => {
  const w = folderWorld([session('a')], { ...MANUAL, more: [SUB, placed('x', 's')] });
  const { done } = await open(w);

  await run(w, done, [0]);

  assert.deepEqual(w.terminals.map((t) => [t.name, t.sent]), [[titleIn(SUB, 'x'), [L('x')]]]);
  assert.deepEqual(w.infos, [`Typed 1 of 1 in "${FOLDER}". Typed: sub / x.`]);
});

test('the_report_counts_the_ticked_rows', async () => {
  const w = folderWorld([session('a'), session('b'), session('c'), session('d e')], MANUAL);
  const { done } = await open(w);

  await run(w, done, [0, 2]);

  assert.deepEqual(w.infos, [`Typed 2 of 2 in "${FOLDER}". Typed: a, c.`]);
});

// ---- The memory ------------------------------------------------------------------------------------------------

/** Whether row `index` of a page is marked new (green). */
const isNewRow = (html: string, index: number): boolean => between(html, `data-row="${index}"`, '</li>').includes('markNew');

// The CodeRabbit review of #469 and the owner's rule: Cancel saves nothing, so a new row stays green until a Run.
test('the_memory_is_written_at_run_only_so_cancel_saves_nothing_and_a_new_row_stays_green_until_a_run', async () => {
  const w = folderWorld([session('a'), session('b')], MANUAL);
  const first = await open(w);
  await settled();
  assert.equal(w.trust.get(PICKS_KEY), undefined, 'showing the page writes nothing');

  await run(w, first.done, [0]);
  assert.deepEqual(pairRows(w), { a: 1, b: 0 });
  w.exit(w.live[T('a')]);
  w.nodes.push(placed('n', 'f'));

  const before = JSON.stringify(w.trust.get(PICKS_KEY));
  for (const n of [2, 3]) {
    const opened = await open(w, n);
    await settled();
    assert.ok(isNewRow(w.panels[n - 1].html, 2), `open ${n}: n is green`);
    w.panels[n - 1].send({ type: 'cancel' });
    await opened.done;
    assert.equal(JSON.stringify(w.trust.get(PICKS_KEY)), before, `open ${n}: Cancel writes nothing`);
  }

  const fourth = await open(w, 4);
  await run(w, fourth.done, [0], false, 3);
  assert.deepEqual(pairRows(w), { a: 1, b: 0, n: 0 }, 'Run records the list it showed');
  w.exit(w.live[T('a')]);
  await open(w, 5);
  assert.equal(isNewRow(w.panels[4].html, 2), false, 'after a Run, n is an ordinary row');
});

test('the_second_open_comes_back_with_the_same_ticks_and_one_run_message_starts_them', async () => {
  const w = folderWorld([session('a'), session('b'), session('c')], MANUAL);
  const first = await open(w);
  await run(w, first.done, [0, 2]);
  w.exit(w.live[T('a')]);
  w.exit(w.live[T('c')]);

  const second = await open(w, 2);
  const ticked = [...w.panels[1].html.matchAll(/data-row="(\d+)" aria-labelledby="name\d+" checked/g)].map((m) => Number(m[1]));
  assert.deepEqual(ticked, [0, 2]);
  await run(w, second.done, ticked, false, 1);

  assert.deepEqual(named(w, 'a').map((t) => t.sent), [[L('a')], [L('a')]]);
  assert.deepEqual(named(w, 'b'), []);
  assert.equal(last(w.infos), `Typed 2 of 2 in "${FOLDER}". Typed: a, c.`);
});

test('a_memory_write_that_fails_is_logged_and_warned_and_the_run_goes_on', async () => {
  const w = folderWorld([session('a')], { ...MANUAL, failPicks: true });
  const { done } = await open(w);

  await run(w, done, [0]);

  assert.deepEqual(named(w, 'a').map((t) => t.sent), [[L('a')]]);
  assert.deepEqual(w.warnings, [TICKS_NOT_SAVED], 'said once');
  assert.equal(w.logged.filter((line) => line.message.includes('ticks were not saved')).length, 1, 'Run is the one write');
  assert.equal(isCommandTrusted(w.trust, 'a', L('a')), true);
});

// ---- No picker ----------------------------------------------------------------------------------------------------

test('nothing_to_pick_opens_no_picker_and_writes_no_memory', async () => {
  const empty = folderWorld([], { ...MANUAL, subfolders: ['s'] });
  const unmatched = folderWorld([session('a')], { ...MANUAL, search: 'zzz' });
  const refused = folderWorld([session('a b')], MANUAL);

  await empty.click();
  await unmatched.click();
  await refused.click();

  for (const w of [empty, unmatched, refused]) {
    assert.equal(w.panels.length, 0);
    assert.equal(w.trust.get(PICKS_KEY), undefined);
    assert.deepEqual(w.terminals, []);
  }
  assert.match(empty.infos[0], /holds no Terminal entry to run/);
  assert.match(unmatched.infos[0], /matches the search, so there is nothing to pick/);
  assert.match(refused.warnings[0], /^Typed 0 of 1 in ".*"\. Not run: a b — /);
});

test('a_list_over_a_bound_opens_no_picker_and_says_how_many', async () => {
  const rows = folderWorld(Array.from({ length: 2001 }, (_, i) => session(`e${i}`)), MANUAL);
  const characters = folderWorld([session('a', { command: 'x'.repeat(1_000_001), commandArgs: [] })], MANUAL);

  await rows.click();
  await characters.click();

  assert.equal(rows.panels.length + characters.panels.length, 0);
  assert.match(rows.warnings[0], /lists more than 2,000 entries \(the count stopped at 2,001\)/);
  assert.match(characters.warnings[0], /lists more than 1,000,000 characters of names and lines within its first 1 entries/);
  assert.equal(rows.trust.get(PICKS_KEY), undefined);
});

// ---- The security review (#463) -----------------------------------------------------------------------------------

/** Lets the writes the opening started settle, so a hook armed after it sees only what Run writes. */
async function settled(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const SKIP: TreeNode = { id: 'k', name: 'skip', type: 'folder', folderType: 'terminal', parentId: 'f' };
const ELSEWHERE: TreeNode = { id: 'o', name: 'elsewhere', type: 'folder', folderType: 'terminal', parentId: null };
const DEP_IN_SKIP = 'it depends on "dep", which is in a skip folder';

test('a_row_whose_dependency_is_in_a_skip_folder_has_no_checkbox_and_a_forged_run_of_it_types_nothing', async () => {
  // M2: the owner's rule is that nothing in a folder named skip runs from the picker, not even as a dependency.
  const w = folderWorld([needing('a', 'dep'), session('b')], { ...MANUAL, more: [SKIP, placed('dep', 'k')] });
  const { done } = await open(w);
  const html = w.panels[0].html;
  assert.equal([...html.matchAll(/type="checkbox"/g)].length, 1, 'only b can be ticked');
  assert.ok(html.includes('it depends on &quot;dep&quot;, which is in a skip folder'), 'the reason is on the page');

  w.panels[0].send({ type: 'run', rows: [0], closing: false });
  await done;

  assert.deepEqual(w.terminals, []);
  assert.equal(isCommandTrusted(w.trust, 'dep', L('dep')), false);
});

test('a_dependency_moved_into_a_skip_folder_while_the_picker_was_open_stops_its_row', async () => {
  const w = folderWorld([needing('a', 'dep'), session('b')], { ...MANUAL, more: [ELSEWHERE, { ...SKIP, parentId: 'o' }, placed('dep', 'o')] });
  const { done } = await open(w);
  replace(w, 'dep', { parentId: 'k' });

  await run(w, done, [0, 1]);

  // The chain types a step with `executed`, a picked line with `sent`: the dependency is in neither, and has no chain terminal.
  assert.ok(w.terminals.every((t) => !t.sent.includes(L('dep')) && !t.executed.includes(L('dep'))), 'the dependency never runs');
  assert.deepEqual(w.terminals.filter((t) => t.name === chainTerminalTitle(FOLDER)), []);
  assert.deepEqual(named(w, 'a'), []);
  assert.deepEqual(named(w, 'b').map((t) => t.sent), [[L('b')]]);
  assert.ok([...w.warnings, ...w.infos].some((text) => text.includes(`Not run: a — ${DEP_IN_SKIP}.`)), [...w.warnings, ...w.infos].join('\n'));
});

// The second CodeRabbit round on #469: the scope is built before the trust write, so a move during it must be seen again.
test('a_dependency_moved_into_a_skip_folder_while_the_trust_is_written_stops_its_row_and_never_runs', async () => {
  for (const into of ['k', 'trash']) {
    const state: { w?: FolderWorld; armed: boolean } = { armed: false };
    const w = folderWorld([needing('a', 'dep'), session('b')], {
      ...MANUAL,
      trash: true,
      more: [ELSEWHERE, { ...SKIP, parentId: 'o' }, placed('dep', 'o')],
      duringTrustWrite: () => (state.armed && state.w !== undefined ? replace(state.w, 'dep', { parentId: into }) : undefined),
    });
    state.w = w;
    const { done } = await open(w);
    await settled();
    state.armed = true;

    await run(w, done, [0, 1]);

    assert.ok(w.terminals.every((t) => !t.sent.includes(L('dep')) && !t.executed.includes(L('dep'))), `${into}: the dependency never runs`);
    assert.deepEqual(w.terminals.filter((t) => t.name === chainTerminalTitle(FOLDER)), [], into);
    assert.deepEqual(named(w, 'a'), [], into);
    assert.deepEqual(named(w, 'b').map((t) => t.sent), [[L('b')]], into);
    const said = into === 'k' ? DEP_IN_SKIP : 'it depends on "dep", which is in the Trash';
    assert.ok([...w.warnings, ...w.infos].some((text) => text.includes(`Not run: a — ${said}.`)), [...w.warnings, ...w.infos].join('\n'));
  }
});

// The second CodeRabbit round on #469: the chain's own approval is an await too; a lock and an unlock during it runs nothing.
test('a_lock_and_an_unlock_while_the_chain_asks_for_approval_runs_no_dependency_and_types_nothing', async () => {
  const w = folderWorld([needing('a', 'dep'), session('b')], { ...MANUAL, outside: [step('dep')], holdDialogs: /^Before / });
  const { done } = await open(w);
  w.panels[0].send({ type: 'run', rows: [0, 1], closing: false });
  const approval = await modalNumber(w, 1);
  w.lock();
  w.unlock();
  choose(approval, 'first');
  await done;

  assert.deepEqual(w.terminals, [], 'no chain step and no line');
  assert.match(last(w.warnings), /Nothing was typed in ".*": the vaults were locked\./);
});

test('a_lock_and_an_unlock_while_a_dependency_step_waits_runs_no_further_step_and_types_nothing', async () => {
  // The first step exits with 1, so the chain asks whether to go on; the vaults lock and unlock while it asks; Continue.
  const w = folderWorld([needing('a', 'd1', 'd2')], { ...MANUAL, outside: [step('d1'), step('d2')], exitCodes: { 'do-d1': 1 }, holdDialogs: /exited with code 1/ });
  const { done } = await open(w);
  w.panels[0].send({ type: 'run', rows: [0], closing: false });
  const question = await modalNumber(w, 1);
  w.lock();
  w.unlock();
  choose(question, 'first');
  await done;

  const chain = w.terminals.filter((t) => t.name === chainTerminalTitle(FOLDER));
  assert.deepEqual(chain.map((t) => t.executed), [['do-d1']], 'the step already typed is the shell\'s; the next one never starts');
  assert.deepEqual(named(w, 'a'), []);
  assert.match(last(w.warnings), /Nothing was typed in ".*": the vaults were locked\./);
});

test('a_lock_while_the_memory_is_written_at_run_types_nothing', async () => {
  // L1: Run was pressed, then the vaults locked during the await; what follows the await types nothing.
  const state: { w?: FolderWorld; armed: boolean } = { armed: false };
  const w = folderWorld([session('a')], { ...MANUAL, duringPicksWrite: () => (state.armed ? state.w?.lock() : undefined) });
  state.w = w;
  const { done } = await open(w);
  await settled();
  state.armed = true;

  await run(w, done, [0]);

  assert.deepEqual(pairRows(w), { a: 1 }, 'Run was read and its ticks written');
  assert.deepEqual(w.terminals, []);
  assert.equal(isCommandTrusted(w.trust, 'a', L('a')), false);
});

test('a_lock_after_run_and_before_the_lines_are_typed_types_nothing', async () => {
  const state: { w?: FolderWorld; armed: boolean } = { armed: false };
  const w = folderWorld([session('a'), session('b')], { ...MANUAL, duringTrustWrite: () => (state.armed ? state.w?.lock() : undefined) });
  state.w = w;
  const { done } = await open(w);
  await settled();
  state.armed = true;

  await run(w, done, [0, 1]);

  assert.deepEqual(w.terminals, []);
  assert.match(last(w.warnings), /Nothing was typed in ".*": the vaults were locked\./);
});

// The CodeRabbit review of #469: a lock and an unlock while Run waits still ends the run, before the dependencies start too.
test('a_lock_and_an_unlock_while_run_waits_runs_no_dependency_and_types_nothing', async () => {
  for (const during of ['duringPicksWrite', 'duringTrustWrite'] as const) {
    const state: { w?: FolderWorld; armed: boolean } = { armed: false };
    const flicker = (): void => {
      if (state.armed) {
        state.w?.lock();
        state.w?.unlock();
      }
    };
    const w = folderWorld([needing('a', 'dep'), session('b')], { ...MANUAL, outside: [step('dep')], [during]: flicker });
    state.w = w;
    const { done } = await open(w);
    await settled();
    state.armed = true;

    await run(w, done, [0, 1]);

    assert.deepEqual(w.terminals, [], `${during}: no chain step and no line`);
    assert.match(last(w.warnings), /Nothing was typed in ".*": the vaults were locked\./, during);
  }
});

test('a_sign_out_or_a_trashed_folder_after_run_and_before_typing_types_nothing_and_says_why', async () => {
  const cases: [string, (w: FolderWorld) => void][] = [
    ['sign out', (w) => w.signOut()],
    ['folder to the Trash', (w) => replace(w, 'f', { parentId: 'trash' })],
  ];
  for (const [what, change] of cases) {
    const state: { w?: FolderWorld; armed: boolean } = { armed: false };
    const w = folderWorld([session('a')], { ...MANUAL, trash: true, duringTrustWrite: () => (state.armed && state.w !== undefined ? change(state.w) : undefined) });
    state.w = w;
    const { done } = await open(w);
    await settled();
    state.armed = true;

    await run(w, done, [0]);

    assert.deepEqual(w.terminals, [], what);
    assert.match(last(w.warnings), /Nothing was typed in ".*": since Run, its account was signed out or the folder was deleted, put in the Trash or changed\./, what);
  }
});

test('a_sign_out_closes_the_picker_and_a_message_after_it_types_nothing', async () => {
  // L5: Sign Out / Remove Account locks nothing, so the picker also closes on the account's removal.
  const w = folderWorld([session('a')], MANUAL);
  const { done } = await open(w);

  w.signOut();
  await done;
  w.panels[0].send({ type: 'run', rows: [0], closing: false });
  await settled();

  assert.equal(w.panels[0].disposed, true);
  assert.deepEqual(w.terminals, []);
});

test('a_line_changed_after_a_run_comes_back_unticked_and_marked_not_approved', async () => {
  // L7, D10 on the road: a remembered tick is not restored for a line this machine has not approved.
  const w = folderWorld([session('a'), session('b')], MANUAL);
  const first = await open(w);
  await run(w, first.done, [0, 1]);
  w.exit(w.live[T('a')]);
  w.exit(w.live[T('b')]);
  replace(w, 'a', { details: session('a', { command: 'tmux new' }) });

  await open(w, 2);
  const html = w.panels[1].html;
  const ticked = [...html.matchAll(/data-row="(\d+)" aria-labelledby="name\d+" checked/g)].map((m) => Number(m[1]));
  assert.deepEqual(ticked, [1], 'only the unchanged line keeps its tick');
  assert.match(between(html, 'data-row="0"', '</li>'), /data-approved="0"[\s\S]*not approved/);
  assert.deepEqual(pairRows(w), { a: 1, b: 1 }, 'the memory still holds the tick: it waits for the approval');
});

const between = (html: string, open: string, close: string): string => html.slice(html.indexOf(open), html.indexOf(close, html.indexOf(open)));
