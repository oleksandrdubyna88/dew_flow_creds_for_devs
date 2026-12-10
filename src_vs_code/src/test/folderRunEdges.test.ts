import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { chainTerminalTitle } from '../terminalTitles';
import { CLOSE_AND_RUN } from '../folderRun';
import { pageText } from './fakePicker';
import { FOLDER, FolderWorld, L, T, choose, clickAndWait, everyText, folderModals, folderWorld, held, modalNumber, named, needing, session, step } from './folderWorld';
import { hostOs } from './vpnWorld';

/**
 * The folder run where it meets the rest of the window (parent `PLAN_terminal_folder_run.md` §3, story S5): names that try to draw
 * rows, the character bound, what the closing button types, a terminal a flow creates, and the in-flight mark. The world is
 * `folderWorld.ts`, as for `folderRunCommand.test.ts`, which this file was split from at the 800-line limit.
 */

const BEFORE = chainTerminalTitle(FOLDER);
const BUSY_QUESTION = /was not typed/;

// ---- Names that try to draw rows --------------------------------------------------------------------------

test('a_name_with_a_newline_is_not_run_and_cannot_draw_a_row_in_the_folder_modal', async () => {
  const forged = 'a\n2. (new) b';
  const entry = session('forged', { name: forged, command: 'ls', commandArgs: [] });
  const w = folderWorld([entry, session('ok')]);

  await w.click();

  const page = w.panels[0].html;
  assert.equal([...page.matchAll(/<li class="row/g)].length, 2, 'two rows, and the name drew none');
  assert.equal([...page.matchAll(/type="checkbox"/g)].length, 1, 'only the clean row can be ticked');
  assert.ok(page.includes('a\\u000a2. (new) b'), 'the name is shown with its escape');
  assert.ok(pageText(page).includes('cannot run its name holds a control character'), pageText(page));
  assert.equal(named(w, forged).length, 0);
  assert.equal(isCommandTrusted(w.trust, 'forged', 'ls'), false);
  assert.deepEqual(w.infos, [`Typed 1 of 1 in "${FOLDER}". Typed: ok.`], 'the report counts the ticked rows; the refused one was on the page');
});

test('a_line_with_a_control_character_is_shown_escaped_and_typed_unchanged', async () => {
  const line = 'echo hi\r\nrm -rf ~';
  const w = folderWorld([session('e', { command: line, commandArgs: [] })]);

  await w.click();

  assert.ok(w.panels[0].html.includes('<pre class="line">echo hi\\u000d\\u000arm -rf ~</pre>'), w.panels[0].html);
  assert.deepEqual(named(w, 'e').map((t) => t.sent), [[line]], 'what is typed is the approved string, unchanged');
  assert.equal(isCommandTrusted(w.trust, 'e', line), true);
});

test('a_name_with_a_middle_dot_runs_and_stays_readable', async () => {
  const name = 'a\u00b7b';
  const w = folderWorld([session('e', { name, command: 'ls', commandArgs: [] })]);

  await w.click();

  assert.ok(w.panels[0].html.includes(`<span class="name">${name}</span>`), w.panels[0].html);
  assert.deepEqual(named(w, name).map((t) => t.sent), [['ls']]);
  assert.deepEqual(w.infos, [`Typed 1 of 1 in "${FOLDER}". Typed: ${name}.`]);
});

test('a_step_name_with_a_newline_cannot_draw_a_row_in_the_chain_modal', async () => {
  const w = folderWorld([needing('a', 'dep')], { outside: [{ ...step('dep'), name: 'dep\n2. evil', command: 'do\r\nit' }] });

  await w.click();

  const chain = w.warnings.find((text) => text.startsWith('Before '));
  assert.ok(chain !== undefined, 'the chain modal was asked');
  assert.deepEqual(chain.split('\n').filter((text) => /^\d+\. /.test(text)), ['1. dep\\u000a2. evil: do\\u000d\\u000ait']);
});

test('the_chain_modal_of_the_arrow_escapes_too', async () => {
  const w = folderWorld([needing('a', 'dep')], { outside: [{ ...step('dep'), name: 'dep\n2. evil' }], trusted: [['a', L('a')]] });

  await w.arrow('a');

  const chain = w.warnings.find((text) => text.startsWith('Before '));
  assert.ok(chain !== undefined, 'the chain modal was asked');
  assert.deepEqual(chain.split('\n').filter((text) => /^\d+\. /.test(text)), ['1. dep\\u000a2. evil: do-dep']);
});

// The character bound of the native question went with it (#463, D15): the picker's own bounds are folderRunList.test.ts's
// and folderRunPicker.test.ts's (a_list_over_a_bound_opens_no_picker_and_says_how_many), and a line is shown whole however long
// (folderRunPickerPage.test.ts, a_line_of_five_thousand_characters_is_on_the_page_whole).

// ---- The closing button types the open rows ------------------------------------------------------------------

test('under_the_closing_button_the_open_rows_are_typed_in_row_order_trusted_and_roots', async () => {
  const typed: string[] = [];
  const w: FolderWorld = folderWorld([session('a'), needing('o', 'dep'), session('z')], {
    preopened: [T('o')],
    outside: [step('dep')],
    modal: 'last',
    onSend: (name) => {
      assert.equal(isCommandTrusted(w.trust, 'o', L('o')), true, `trusted before ${name} was typed`);
      typed.push(name);
    },
  });

  await w.click();

  assert.deepEqual(typed, [T('a'), T('o'), T('z')]);
  assert.deepEqual(w.terminals.filter((t) => t.name === BEFORE).map((t) => t.executed), [['do-dep']], 'the open row is a root of the chain');
  assert.deepEqual(named(w, 'o').map((t) => [t.disposed, t.sent]), [[1, []], [0, [L('o')]]]);
  assert.deepEqual(w.infos, [`Typed 3 of 3 in "${FOLDER}". Typed: a, o, z.`]);
});

test('a_closed_terminal_with_no_replacement_says_it_was_closed', async () => {
  const w = folderWorld([session('a'), session('o')], { preopened: [T('o')], modal: 'last', failCreate: / \/ o$/ });

  await w.click();

  assert.equal(named(w, 'o')[0].disposed, 1);
  assert.equal(w.warnings[w.warnings.length - 1], `Typed 1 of 2 in "${FOLDER}". Not run: o — its terminal was closed, and its line was not typed: no terminal for ${T('o')}. Typed: a.`);
  assert.deepEqual(w.infos, []);
});

test('a_closed_terminal_whose_replacement_took_no_line_says_it_was_closed', async () => {
  const w = folderWorld([session('o')], { preopened: [T('o')], failSend: / \/ o$/ });

  await w.click();

  assert.deepEqual(named(w, 'o').map((t) => [t.disposed, t.sent]), [[1, []], [0, []]]);
  assert.equal(w.warnings[w.warnings.length - 1], `Typed 0 of 1 in "${FOLDER}". Not run: o — its terminal was closed, and its line was not typed: no line for ${T('o')}.`);
});

test('a_closed_terminal_whose_replacement_was_refused_says_it_was_closed', async () => {
  const other = hostOs === 'windows' ? 'linux' : 'windows';
  const w = held([needing('o', 'dep'), session('o2')].map((e) => ({ ...e, terminalOs: other })).slice(0, 1), {
    preopened: [T('o')],
    outside: [step('dep')],
    holdDialogs: /^(Run the entries|Before )/,
  });
  const env = w.vscode.env as { remoteName?: string };
  env.remoteName = 'ssh-remote'; // that computer's OS is not ours to know, so the plan (and Run's fresh one) lets the row through
  const done = w.click();
  choose(await modalNumber(w, 1), 'last');
  const chain = await modalNumber(w, 2);

  env.remoteName = undefined; // and by the time it is typed, after the chain, this window can refuse it
  choose(chain, 'first');
  await done;

  assert.equal(named(w, 'o')[0].disposed, 1);
  assert.match(w.warnings[w.warnings.length - 1], /^Typed 0 of 1 in ".*"\. Not run: o — its terminal was closed, and its line was not typed: "o" /);
});

test('a_failure_with_nothing_closed_claims_no_close', async () => {
  const w = held([session('o')], { preopened: [T('o')], failCreate: / \/ o$/ });
  const { done, modal } = await clickAndWait(w);

  w.exit(w.live[T('o')]);
  choose(modal, 'last');
  await done;

  assert.equal(named(w, 'o')[0].disposed, 0);
  assert.equal(w.warnings[w.warnings.length - 1], `Typed 0 of 1 in "${FOLDER}". Not run: o — no terminal for ${T('o')}.`);
});

// ---- What a flow creates is listed at once ---------------------------------------------------------------------

test('a_second_folder_click_reads_what_the_first_typed_into_as_open', async () => {
  const w = held([session('a')]);
  const first = await clickAndWait(w);
  choose(first.modal, 'first');
  await first.done;

  const second = w.click();
  const modal = await modalNumber(w, 2);

  assert.match(w.panels[1].html, /<details class="item" data-row="0" data-approved="1" data-open="1">/);
  assert.ok(w.panels[1].html.includes('>terminal open<'), 'the row says its terminal is open');
  assert.deepEqual(modal.buttons, [CLOSE_AND_RUN]);
  modal.answer(undefined);
  await second;
  assert.deepEqual(named(w, 'a').map((t) => [t.sent, t.disposed]), [[[L('a')], 0]]);
});

test('the_arrow_reads_the_object_the_folder_run_typed_into_and_types_silently_once_its_command_is_seen_finished', async () => {
  const w = folderWorld([session('a')], { holdDialogs: BUSY_QUESTION });
  await w.click();
  const t = w.live[T('a')];

  const armed = w.arrow('a');
  const first = await modalNumber(w, 1);
  assert.match(first.text, /cannot tell/, 'the folder run typed, and no start has been seen');
  first.answer(undefined);
  await armed;

  const c = w.shell.start(t);
  const running = w.arrow('a');
  const second = await modalNumber(w, 2);
  assert.match(second.text, /is still running a command/, 'the object the folder run typed into');
  second.answer(undefined);
  await running;

  w.shell.end(t, c, 0);
  await w.arrow('a');

  assert.equal(w.held.length, 2, 'no third question');
  assert.deepEqual(named(w, 'a').map((n) => n.sent), [[L('a'), L('a')]], 'one terminal, typed into twice');
});

test('after_a_split_name_the_folder_run_and_the_arrow_find_the_same_terminal', async () => {
  const w = folderWorld([session('alert')]);
  const node = w.nodes.find((n) => n.id === 'alert');
  assert.ok(node !== undefined, 'the entry is in the tree');
  node.name = 'other';
  await w.click();

  await w.arrow('alert');

  assert.deepEqual(w.terminals.map((t) => t.name), [T('alert')], 'the arrow found it, and opened none under the node name');
  assert.ok(w.warnings.some((text) => text.includes(`cannot tell whether "${T('alert')}"`)), w.warnings.join('\n'));
});

test('after_a_split_name_the_folder_run_reads_the_terminal_the_arrow_opened_as_open', async () => {
  const w = folderWorld([session('alert')], { trusted: [['alert', L('alert')]], modal: 'dismiss' });
  const node = w.nodes.find((n) => n.id === 'alert');
  assert.ok(node !== undefined, 'the entry is in the tree');
  node.name = 'other';
  await w.arrow('alert');

  await w.click();

  assert.deepEqual(w.terminals.map((t) => t.name), [T('alert')]);
  assert.match(w.panels[0].html, /data-row="0" data-approved="1" data-open="1"/, 'alert is listed with its terminal open');
  assert.ok(pageText(w.panels[0].html).includes(L('alert')), 'its line is on the page');
});

// ---- The in-flight mark --------------------------------------------------------------------------------------

test('the_in_flight_mark_is_released_on_a_throw', async () => {
  const w = folderWorld([session('a')], { failTrust: true });

  await assert.rejects(w.click(), /the store is down/);
  await assert.rejects(w.click(), /the store is down/, 'the second click reached the modal, and went on to the same store');

  assert.equal(folderModals(w).length, 2);
  assert.equal(w.terminals.length, 0);
  assert.doesNotMatch(everyText(w), /already waiting/);
});
