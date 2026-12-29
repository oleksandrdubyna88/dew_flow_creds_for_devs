import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { CHANGED_IN_PICKER, NO_LONGER_UNDER } from '../folderRun';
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

// ---- The memory ------------------------------------------------------------------------------------------------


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
