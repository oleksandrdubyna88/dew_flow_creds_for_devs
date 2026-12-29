import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trustTextOf } from '../commandTrust';
import { FolderRow, LineRow } from '../folderRun';
import { ScopedRow } from '../folderRunList';
import {
  PICKER_DOM,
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

// L4 of the security review: no inline style either, no <base>, no form target; the style and the script share the nonce.
const POLICY =
  /<meta http-equiv="Content-Security-Policy"\s+content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'nonce-([A-Za-z0-9_-]+)'; script-src 'nonce-\1';">/;

/** The page's nonce, read from its policy; a page without that policy fails here. */
function nonceOf(html: string): string {
  const found = POLICY.exec(html);
  assert.ok(found !== null, 'the policy');
  return found[1];
}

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

// ---- code review of PR #467, third batch (CodeRabbit thread CVGIm) -----------------------------------------------------------------

test('T43 the picker shows the system a local line is approved for: what Run records is what the person read', () => {
  const entryOn = (terminalOs: string | undefined): ScopedRow => scoped('os', 'on-windows', { line: 'psql -h db', details: { id: 'os', name: 'on-windows', isSshEnabled: false, terminalOs } });
  const shown = rowView(entryOn('windows'), { ticked: false, isNew: false }, false).text;
  assert.equal(shown, trustTextOf({ line: 'psql -h db', terminalOs: 'windows' }), 'the picker shows exactly the text Run approves');
  assert.match(shown, /^psql -h db\n\n--- creds: runs on: Windows$/);
  assert.equal(rowView(entryOn(undefined), { ticked: false, isNew: false }, false).text, 'psql -h db', 'an entry that records no system shows its line as it always did');
  assert.equal((entryOn('windows').row as LineRow).line, 'psql -h db', 'what is typed stays the line alone');
});
