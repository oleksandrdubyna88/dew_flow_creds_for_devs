import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trustTextOf } from '../commandTrust';
import { FolderRow, LineRow } from '../folderRun';
import { ScopedRow } from '../folderRunList';
import { READ_EACH_LINE } from '../dependencyRun';
import {
  PICKER_DOM,
  PICKER_NOT_AWAITED,
  PickerPageState,
  PickerRowView,
  pickerPageScript,
  readPickerMessage,
  renderPickerPage,
  rowView,
} from '../folderRunPickerPage';
import { TreeNode } from '../types';
import { MiniDocument, MiniElement, MiniWindow, runFragment } from './miniDom';

/**
 * The folder run picker's page and its messages (#463, S3: D3, D4, D11). The page is the person's consent for the typed lines,
 * so what it shows is escaped once, whole, and the page holds no entry id; what it sends back is read as untrusted input.
 */

const view = (over: Partial<PickerRowView> = {}): PickerRowView => ({
  path: [],
  name: 'a',
  text: 'tmux attach -t a',
  kind: 'run',
  ticked: false,
  isNew: false,
  approved: true,
  ssh: false,
  ...over,
});

const state = (rows: readonly PickerRowView[], over: Partial<PickerPageState> = {}): PickerPageState => ({
  folderName: 'sessions',
  search: '',
  skipped: 0,
  uiScale: 0,
  rows,
  ...over,
});

const tags = (html: string): string[] => [...html.matchAll(/<\/?[a-zA-Z][^\s>/]*/g)].map((m) => m[0]);
const between = (html: string, open: string, close: string): string => html.slice(html.indexOf(open), html.indexOf(close, html.indexOf(open)));

// L4 of the security review: no inline style either, no <base>, no form target; the style and the script share the nonce.
const POLICY =
  /<meta http-equiv="Content-Security-Policy"\s+content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'nonce-([A-Za-z0-9_-]+)'; script-src 'nonce-\1';">/;

/** The page's nonce, read from its policy; a page without that policy fails here. */
function nonceOf(html: string): string {
  const found = POLICY.exec(html);
  assert.ok(found !== null, 'the policy');
  return found[1];
}

test('the_page_has_no_inline_style_and_its_one_style_element_carries_the_nonce', () => {
  const page = renderPickerPage(state([view(), view({ kind: 'notRun', name: 'b', text: 'no command' })], { uiScale: 2 }));
  const nonce = nonceOf(page);
  assert.ok(!page.includes('unsafe-inline'));
  assert.ok(!/\sstyle=/.test(page), 'no style attribute: the policy would refuse it');
  assert.equal([...page.matchAll(/<style/g)].length, 1);
  assert.ok(page.includes(`<style nonce="${nonce}">`));
  assert.match(between(page, '<style', '</style>'), /body \{ font-size: [\d.]+px; \}/, 'the zoom of the page moved into the style');
});

// M1 of the security review: text that is invisible, or a space that is not U+0020, is drawn as an escape.
const INVISIBLE: readonly [string, string][] = [
  ['​', '\\u200b'],
  ['﻿', '\\ufeff'],
  [' ', '\\u00a0'],
  ['\u{e0020}', '\\ue0020'],
  ['­', '\\u00ad'],
  ['⁠', '\\u2060'],
  ['　', '\\u3000'],
  ['ㅤ', '\\u3164'],
  ['️', '\\ufe0f'],
  ['\u{e0100}', '\\ue0100'],
  ['ᅟ', '\\u115f'],
];

test('an_invisible_or_space_like_character_in_a_name_a_path_a_line_or_the_folder_is_drawn_as_a_visible_escape', () => {
  for (const [character, escape] of INVISIBLE) {
    const page = renderPickerPage(
      state([view({ name: `a${character}b`, path: [`skip${character}`], text: `echo ${character}x` }), view({ kind: 'notRun', name: 'n', text: `why${character}` })], {
        folderName: `f${character}`,
        search: `q${character}`,
      }),
    );
    assert.ok(!page.includes(character), `${escape} reached the page raw`);
    for (const drawn of [`a${escape}b`, `skip${escape} / `, `echo ${escape}x`, `why${escape}`, `f${escape}`, `q${escape}`]) {
      assert.ok(page.includes(drawn), `${escape}: ${drawn}`);
    }
  }
  assert.ok(renderPickerPage(state([view({ text: 'a b' })])).includes('a b'), 'an ordinary space stays a space');
});

// The CodeRabbit review of #469: the picked folder is listed even when it is named skip, so the page may not say that nothing in
// a folder named skip runs; it says which skip folders are left out, and that no dependency in one, or in the Trash, runs.
test('the_not_awaited_sentence_says_which_skip_folders_are_left_out_and_that_no_dependency_there_runs', () => {
  assert.match(PICKER_NOT_AWAITED, /A folder named skip below this one is left out with everything in it/);
  assert.match(PICKER_NOT_AWAITED, /this folder itself is listed even when it is named skip/);
  assert.match(PICKER_NOT_AWAITED, /No dependency in a folder named skip, or in the Trash, runs from here: an entry whose dependencies reach one cannot be ticked/);
  assert.doesNotMatch(PICKER_NOT_AWAITED, /Nothing in a folder named skip runs/);
});

test('the_page_allows_only_its_own_nonced_script_and_loads_nothing', () => {
  const one = renderPickerPage(state([view()]));
  const n1 = nonceOf(one);
  assert.notEqual(n1, nonceOf(renderPickerPage(state([view()]))), 'a fresh nonce per page');
  assert.ok(one.includes(`<script nonce="${n1}">`));
  assert.equal([...one.matchAll(/<script/g)].length, 1, 'one script, the nonced one');
  for (const absent of ['src=', 'href=', '<link', '<img', '<iframe']) {
    assert.ok(!one.includes(absent), absent);
  }
});

const HOSTILE = ['<img src=x onerror=alert(1)>', '</script><script>alert(1)</script>', '</pre><b>x</b>', `"'`, '&lt;'];

test('a_hostile_folder_name_entry_name_line_or_reason_adds_no_tag_to_the_page', () => {
  const plain = renderPickerPage(state([view({ path: ['p'] }), view({ kind: 'notRun', text: 'no command' })], { folderName: 'f', search: 'q' }));
  for (const bad of HOSTILE) {
    const page = renderPickerPage(state([view({ name: bad, text: bad, path: [bad] }), view({ kind: 'notRun', name: bad, text: bad })], { folderName: bad, search: bad }));
    assert.deepEqual(tags(page), tags(plain), bad);
  }
  assert.ok(tags(plain).includes('<details') && tags(plain).includes('<pre'), 'the plain page is a page: the comparison has something to compare');
  assert.ok(renderPickerPage(state([view({ text: HOSTILE[0] })])).includes('&lt;img src=x onerror=alert(1)&gt;'), 'the hostile text is on the page, as text');
});

test('a_line_break_or_a_bidi_control_in_a_name_or_a_line_is_drawn_as_a_visible_escape', () => {
  const page = renderPickerPage(state([view({ name: 'a\nb', text: 'echo hi\r\nrm -rf ~ \u202e' })]));
  assert.ok(page.includes('a\\u000ab'), 'the name');
  assert.ok(page.includes('echo hi\\u000d\\u000arm -rf ~ \\u202e'), 'the line');
  assert.ok(!page.includes('\u202e'));
});

test('a_line_of_five_thousand_characters_is_on_the_page_whole', () => {
  const line = `run ${'x'.repeat(5000)} end`;
  assert.ok(renderPickerPage(state([view({ text: line })])).includes(line));
});

const scoped = (id: string, name: string, row: Partial<FolderRow> = {}): ScopedRow => ({
  row: { kind: 'run', id, name, line: `tmux attach -t ${name}`, details: { id, name, isSshEnabled: false }, ...row } as FolderRow,
  parent: { id: 'f', name: 'sessions', type: 'folder', parentId: null } as TreeNode,
  path: [],
});

test('two_different_lists_give_the_same_script_and_the_page_holds_no_entry_id', () => {
  const script = (html: string): string => between(html, '<script', '</script>').replace(/nonce="[^"]+"/, '');
  const a = renderPickerPage(state([rowView(scoped('ENTRY-ID-SENTINEL-1', 'one'), { ticked: true, isNew: false }, true)]));
  const b = renderPickerPage(state([rowView(scoped('ENTRY-ID-SENTINEL-2', 'two'), { ticked: false, isNew: true }, false), view({ name: 'three' })]));
  assert.equal(script(a), script(b));
  assert.ok(a.includes('tmux attach -t one'), 'the row did reach the page');
  assert.ok(!a.includes('ENTRY-ID-SENTINEL') && !b.includes('ENTRY-ID-SENTINEL'));
});

test('every_row_is_collapsed_at_first_and_a_row_that_cannot_run_has_no_checkbox_and_shows_its_reason', () => {
  const page = renderPickerPage(state([view({ ticked: true, approved: false }), view({ kind: 'notRun', name: 'b', text: 'no command' })]));
  assert.ok(page.includes('<details '), 'the rows are details blocks');
  assert.ok(!/<details[^>]*\sopen[\s>=]/.test(page), 'no row is open when the page is made');
  assert.equal(page.match(/type="checkbox"/g)?.length, 1);
  assert.ok(page.includes('no command'));
});

test('a_new_row_carries_the_word_new_and_the_arrival_colour', () => {
  const page = renderPickerPage(state([view({ isNew: true }), view({ name: 'b' })]));
  assert.ok(page.includes('var(--vscode-credSshManager-newArrival'));
  assert.equal(page.match(/class="row isNew"/g)?.length, 1);
  assert.equal(page.match(/>new</g)?.length, 1);
});

test('the_page_says_what_the_folder_question_said_and_drops_what_does_not_apply', () => {
  // The native question's sentences that still hold moved here (D15): reading each line, what is not awaited, what closing does.
  const plain = renderPickerPage(state([view({ approved: true })]));
  const open = renderPickerPage(state([view({ kind: 'open', approved: false }), view({ path: ['sub'], name: 'x' })], { search: 'cl', skipped: 2 }));

  for (const sentence of [READ_EACH_LINE, PICKER_NOT_AWAITED, 'No search: every Terminal entry']) {
    assert.ok(plain.includes(sentence), `missing: ${sentence}`);
  }
  for (const absent of ['Close Open Terminals and Run closes', 'not approved', 'named skip is left out', 'named skip are left out']) {
    assert.ok(!plain.includes(absent), `"${absent}" on a page it does not apply to`);
  }
  for (const sentence of ['Close Open Terminals and Run closes the terminals that were open for the TICKED entries', 'the terminal of an unticked entry stays open', 'a tmux client only detaches', 'A line marked "not approved"', '2 folders named skip are left out', 'match the search <b>cl</b>', '<span class="path">sub / </span>']) {
    assert.ok(open.includes(sentence), `missing: ${sentence}`);
  }
});

test('the_closing_button_is_on_the_page_only_when_a_listed_row_has_a_terminal_open', () => {
  assert.ok(!renderPickerPage(state([view()])).includes(`id="${PICKER_DOM.closeRun}"`));
  assert.ok(renderPickerPage(state([view(), view({ kind: 'open', name: 'b' })])).includes(`id="${PICKER_DOM.closeRun}"`));
});

test('the_rendered_page_holds_every_id_and_class_the_script_asks_for', () => {
  const page = renderPickerPage(state([view(), view({ kind: 'open', name: 'b' })]));
  const script = pickerPageScript();
  for (const [key, value] of Object.entries(PICKER_DOM)) {
    assert.ok(script.includes(value), `the script reads ${key}`);
    const held = key.endsWith('Class') ? new RegExp(`class="[^"]*\\b${value}\\b`) : new RegExp(`id="${value}"`);
    assert.match(page, held, key);
  }
});

// ---- the script, RUN over a document built from PICKER_DOM ------------------------------------------------------------

interface Page {
  readonly document: MiniDocument;
  readonly window: MiniWindow;
  readonly posted: unknown[];
  readonly ticks: MiniElement[];
  readonly items: MiniElement[];
  readonly heads: MiniElement[];
  readonly button: (id: string) => MiniElement;
}

/** `rows`: one per row, `undefined` for a row that cannot run (no checkbox, no details). */
function scriptPage(rows: readonly ({ approved: boolean; open?: boolean; ticked?: boolean } | undefined)[], withClosing = true): Page {
  const document = new MiniDocument();
  Object.assign(document, { body: document.root });
  const root = document.place(PICKER_DOM.root, 'main');
  const ticks: MiniElement[] = [];
  const items: MiniElement[] = [];
  const heads: MiniElement[] = [];
  rows.forEach((row, i) => {
    if (row === undefined) {
      return;
    }
    const tick = document.place('', 'input', root);
    tick.className = PICKER_DOM.tickClass;
    tick.dataset.row = String(i);
    tick.checked = row.ticked === true;
    const item = document.place('', 'details', root);
    item.className = PICKER_DOM.itemClass;
    item.dataset.row = String(i);
    item.dataset.approved = row.approved ? '1' : '0';
    item.dataset.open = row.open === true ? '1' : '0';
    const head = document.place('', 'summary', item);
    head.className = PICKER_DOM.headClass;
    head.dataset.row = String(i);
    ticks.push(tick);
    items.push(item);
    heads.push(head);
  });
  const ids = [PICKER_DOM.run, PICKER_DOM.cancel, PICKER_DOM.checkAll, PICKER_DOM.uncheckAll, PICKER_DOM.expandAll, PICKER_DOM.collapseAll];
  ids.forEach((id) => document.place(id, 'button', root));
  if (withClosing) {
    document.place(PICKER_DOM.closeRun, 'button', root);
  }
  document.place(PICKER_DOM.count, 'span', root);
  const posted: unknown[] = [];
  const window = new MiniWindow();
  runFragment(pickerPageScript(), document, [], posted, window);
  const button = (id: string): MiniElement => document.getElementById(id) as MiniElement;
  return { document, window, posted, ticks, items, heads, button };
}

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const key = (name: string, extra: object = {}) => ({ key: name, preventDefault: () => undefined, ...extra });

test('run_posts_the_indices_of_the_ticked_rows_in_order_and_which_button_was_pressed', () => {
  const page = scriptPage([{ approved: true }, undefined, { approved: true, ticked: true }, { approved: true, open: true }]);
  // `ticks` holds the rows that have a checkbox: rows 0, 2 (ticked by the page) and 3.
  page.ticks[0].checked = true;
  page.ticks[0].fire('change');
  page.button(PICKER_DOM.run).fire('click');
  assert.deepEqual(plain(page.posted), [{ type: 'run', rows: [0, 2], closing: false }]);
  const closing = scriptPage([{ approved: true, open: true, ticked: true }]);
  closing.button(PICKER_DOM.closeRun).fire('click');
  assert.deepEqual(plain(closing.posted), [{ type: 'run', rows: [0], closing: true }]);
});

test('ticking_a_row_whose_line_is_not_approved_opens_it_and_it_cannot_be_closed_while_it_is_ticked', () => {
  const page = scriptPage([{ approved: false }, { approved: true }]);
  page.ticks[0].checked = true;
  page.ticks[0].fire('change');
  assert.equal(page.items[0].open, true, 'a line not approved opens when its row is ticked');
  page.items[0].open = false;
  page.items[0].fire('toggle');
  assert.equal(page.items[0].open, true, 'and it reopens while ticked');
  page.ticks[1].checked = true;
  page.ticks[1].fire('change');
  assert.equal(page.items[1].open, false, 'an approved line stays collapsed');
  page.ticks[0].checked = false;
  page.ticks[0].fire('change');
  page.items[0].open = false;
  page.items[0].fire('toggle');
  assert.equal(page.items[0].open, false, 'unticked, it may close');
  page.ticks[0].checked = true;
  page.ticks[0].fire('change');
  page.button(PICKER_DOM.collapseAll).fire('click');
  assert.equal(page.items[0].open, true, 'Collapse all keeps it open');
});

test('check_all_ticks_every_row_that_has_a_checkbox_and_opens_the_ones_not_approved', () => {
  const page = scriptPage([{ approved: true }, undefined, { approved: false }]);
  page.button(PICKER_DOM.checkAll).fire('click');
  assert.deepEqual(page.ticks.map((t) => t.checked), [true, true]);
  assert.deepEqual(page.items.map((i) => i.open), [false, true]);
  page.button(PICKER_DOM.uncheckAll).fire('click');
  assert.deepEqual(page.ticks.map((t) => t.checked), [false, false]);
  page.button(PICKER_DOM.expandAll).fire('click');
  assert.deepEqual(page.items.map((i) => i.open), [true, true]);
});

test('run_is_off_with_nothing_ticked_and_the_closing_button_is_off_without_a_ticked_open_row', () => {
  const page = scriptPage([{ approved: true }, { approved: true, open: true }]);
  assert.equal(page.button(PICKER_DOM.run).disabled, true);
  assert.equal(page.button(PICKER_DOM.closeRun).disabled, true);
  page.ticks[0].checked = true;
  page.ticks[0].fire('change');
  assert.equal(page.button(PICKER_DOM.run).disabled, false);
  assert.equal(page.button(PICKER_DOM.closeRun).disabled, true);
  page.ticks[1].checked = true;
  page.ticks[1].fire('change');
  assert.equal(page.button(PICKER_DOM.closeRun).disabled, false);
  assert.match(page.button(PICKER_DOM.count).textContent, /2 of 2/);
  page.button(PICKER_DOM.run).fire('click');
  page.button(PICKER_DOM.run).fire('click');
  assert.equal(page.posted.length, 1, 'a second press sends nothing');
  assert.equal(page.button(PICKER_DOM.run).disabled, true);
});

test('escape_posts_cancel_and_ctrl_enter_does_what_run_does', () => {
  const page = scriptPage([{ approved: true, ticked: true }]);
  page.document.getElementById(PICKER_DOM.root)?.fire('keydown', key('Enter', { ctrlKey: true }));
  assert.deepEqual(plain(page.posted), [{ type: 'run', rows: [0], closing: false }]);
  const other = scriptPage([{ approved: true, ticked: true }]);
  other.document.getElementById(PICKER_DOM.root)?.fire('keydown', key('Escape'));
  assert.deepEqual(plain(other.posted), [{ type: 'cancel' }]);
  other.button(PICKER_DOM.cancel).fire('click');
  assert.equal(other.posted.length, 1);
});

test('the_arrow_keys_move_between_rows_and_open_and_close_one', () => {
  const page = scriptPage([{ approved: true }, { approved: true }]);
  const root = page.document.getElementById(PICKER_DOM.root) as MiniElement;
  root.fire('keydown', key('ArrowDown', { target: page.heads[0] }));
  assert.equal(page.heads[1].focused, true);
  root.fire('keydown', key('ArrowUp', { target: page.heads[1] }));
  assert.equal(page.heads[0].focused, true);
  root.fire('keydown', key('ArrowRight', { target: page.heads[0] }));
  assert.equal(page.items[0].open, true);
  root.fire('keydown', key('ArrowLeft', { target: page.heads[0] }));
  assert.equal(page.items[0].open, false);
});

test('the_only_message_listener_takes_a_finite_ui_scale_and_ignores_every_other_message', () => {
  const page = scriptPage([{ approved: true }]);
  const body = page.document.root;
  page.window.deliver({ type: 'run', rows: [0], closing: false });
  page.window.deliver({ type: 'uiScale', px: Number.NaN, label: 'x' });
  page.window.deliver('text');
  assert.equal(body.style.fontSize, undefined);
  assert.equal(page.posted.length, 0, 'a message from outside starts nothing');
  assert.equal(page.ticks[0].checked, false);
  page.window.deliver({ type: 'uiScale', px: 15, label: '+2' });
  assert.equal(body.style.fontSize, '15px');
});

// ---- the message reader -------------------------------------------------------------------------------------------

const CAN_RUN = [true, false, true];

test('a_run_message_is_read_only_with_exactly_its_keys_and_valid_indices', () => {
  assert.deepEqual(readPickerMessage({ type: 'run', rows: [2, 0], closing: true }, CAN_RUN), { type: 'run', rows: [0, 2], closing: true });
  const refused: readonly unknown[] = [
    { type: 'run', rows: [0], closing: false, line: 'x' },
    { type: 'run', rows: [], closing: false },
    { type: 'run', rows: [-1], closing: false },
    { type: 'run', rows: [3], closing: false },
    { type: 'run', rows: [0, 0], closing: false },
    { type: 'run', rows: [0.5], closing: false },
    { type: 'run', rows: ['0'], closing: false },
    { type: 'run', rows: [1], closing: false },
    { type: 'run', rows: [0, 2, 0, 2], closing: false },
    { type: 'run', rows: [0], closing: 'yes' },
    { type: 'run', rows: [0] },
    { type: 'run', rows: '0', closing: false },
  ];
  for (const message of refused) {
    assert.equal(readPickerMessage(message, CAN_RUN), undefined, JSON.stringify(message));
  }
});

test('cancel_and_zoom_are_read_and_any_other_type_null_or_a_string_is_refused', () => {
  assert.deepEqual(readPickerMessage({ type: 'cancel' }, CAN_RUN), { type: 'cancel' });
  assert.deepEqual(readPickerMessage({ type: 'zoom', delta: 1, field: '' }, CAN_RUN), { type: 'zoom', delta: 1 });
  assert.deepEqual(readPickerMessage({ type: 'zoom', delta: -1 }, CAN_RUN), { type: 'zoom', delta: -1 });
  for (const message of [null, undefined, 'run', [], { type: 'cancel', rows: [0] }, { type: 'zoom', delta: 1, field: '', x: 1 }, { type: 'zoom', delta: 1, field: 2 }, { type: 'open' }, {}]) {
    assert.equal(readPickerMessage(message, CAN_RUN), undefined, JSON.stringify(message) ?? 'undefined');
  }
});

test('a_remembered_tick_is_rendered_only_for_an_approved_line', () => {
  // L3 of the security review: rowView never hands the page a ticked row whose line is not approved here.
  const notApproved = rowView(scoped('x', 'x'), { ticked: true, isNew: false }, false);
  assert.equal(notApproved.ticked, false);
  assert.equal(rowView(scoped('y', 'y'), { ticked: true, isNew: false }, true).ticked, true);
  assert.ok(!/aria-labelledby="name\d+" checked/.test(renderPickerPage(state([notApproved]))));
});

test('a_row_ticked_when_the_page_opens_whose_line_is_not_approved_is_open_from_the_start', () => {
  // L3: the script holds D11 from its first line, not from the first change.
  const page = scriptPage([{ approved: false, ticked: true }, { approved: true, ticked: true }]);
  assert.equal(page.items[0].open, true);
  assert.equal(page.items[1].open, false);
});

// ---- code review of PR #467, third batch (CodeRabbit thread CVGIm) -----------------------------------------------------------------

test('T43 the picker shows the system a local line is approved for: what Run records is what the person read', () => {
  const entryOn = (terminalOs: string | undefined): ScopedRow => scoped('os', 'on-windows', { line: 'psql -h db', details: { id: 'os', name: 'on-windows', isSshEnabled: false, terminalOs } });
  const shown = rowView(entryOn('windows'), { ticked: false, isNew: false }, false).text;
  assert.equal(shown, trustTextOf({ line: 'psql -h db', terminalOs: 'windows' }), 'the picker shows exactly the text Run approves');
  assert.match(shown, /^psql -h db\n\n--- creds: runs on: Windows$/);
  assert.equal(rowView(entryOn(undefined), { ticked: false, isNew: false }, false).text, 'psql -h db', 'an entry that records no system shows its line as it always did');
  assert.equal((entryOn('windows').row as LineRow).line, 'psql -h db', 'what is typed stays the line alone');
});
