import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { CHANGED_ROW, CLOSE_AND_RUN, MAX_FOLDER_LINES, RUN } from '../folderRun';
import { MAX_PARTS, NEXT } from '../folderRunPages';
import type { EntityMetadata, TreeNode } from '../types';
import { FOLDER, FolderWorld, L, T, everyText, folderModals, folderWorld, held, modalNumber, named, session } from './folderWorld';
import { fakeRoad, sshNode } from './sshRoadWorld';

/**
 * #430: a folder run too big for one question is asked in parts. Every part is a modal of its own; the run is chosen on the
 * last one; Cancel on any part types nothing. The snapshot of open terminals is taken before the first part.
 */

const sessions = (count: number, prefix = 'e'): EntityMetadata[] => Array.from({ length: count }, (_, i) => session(`${prefix}${i}`));

const typedCount = (w: FolderWorld): number => w.terminals.filter((t) => t.sent.length > 0).length;

test('forty_entries_are_asked_in_two_parts_and_all_forty_are_typed', async () => {
  const w = held(sessions(40));
  const done = w.click();

  const first = await modalNumber(w, 1);
  assert.deepEqual(first.buttons, [NEXT]);
  assert.ok(first.text.startsWith(`Run the entries of "${FOLDER}"? (part 1 of 2)`), first.text.slice(0, 80));
  assert.equal(typedCount(w), 0, 'nothing is typed on the first part');
  first.answer(NEXT);

  const second = await modalNumber(w, 2);
  assert.deepEqual(second.buttons, [RUN]);
  assert.ok(second.text.startsWith(`Run the entries of "${FOLDER}"? (part 2 of 2)`));
  assert.equal(typedCount(w), 0, 'nor before the last part is answered');
  second.answer(RUN);
  await done;

  assert.equal(typedCount(w), 40);
  assert.deepEqual(named(w, 'e39').map((t) => t.sent), [[L('e39')]]);
  assert.equal(w.infos.length, 1);
  assert.match(w.infos[0], new RegExp(`^Typed 40 of 40 in "${FOLDER}"\\. Typed: `));
});

test('ten_long_lines_like_the_wsl_folder_are_asked_in_parts_and_all_run', async () => {
  const entries = Array.from({ length: 10 }, (_, i) => session(`s${i}`, { command: `claude --name s${i} ${'--flag value '.repeat(50)}`, commandArgs: [] }));
  const w = folderWorld(entries);

  await w.click();

  assert.ok(folderModals(w).length >= 2, `${folderModals(w).length} questions`);
  assert.ok(folderModals(w).every((text) => text.length <= 4000));
  assert.equal(typedCount(w), 10);
  assert.doesNotMatch(everyText(w), /a folder run shows at most/);
});

test('a_hundred_entries_all_start_when_every_part_is_accepted', async () => {
  const w = folderWorld(sessions(100));

  await w.click();

  assert.equal(folderModals(w).length, 4);
  assert.equal(typedCount(w), 100);
});

test('cancel_on_the_last_part_after_two_nexts_types_nothing_and_trusts_nothing', async () => {
  const w = held(sessions(70));
  const done = w.click();
  (await modalNumber(w, 1)).answer(NEXT);
  (await modalNumber(w, 2)).answer(NEXT);
  const third = await modalNumber(w, 3);
  assert.ok(third.text.includes('(part 3 of 3)'));

  third.answer(undefined);
  await done;

  assert.equal(w.terminals.length, 0);
  assert.equal(isCommandTrusted(w.trust, 'e0', L('e0')), false, 'no line was trusted');
  assert.deepEqual(w.infos, []);
  assert.equal(folderModals(w).length, 3);
});

test('cancel_on_a_middle_part_types_nothing_trusts_nothing_and_asks_no_next_part', async () => {
  const w = held(sessions(70));
  const done = w.click();
  (await modalNumber(w, 1)).answer(NEXT);
  const second = await modalNumber(w, 2);
  assert.ok(second.text.includes('(part 2 of 3)'));

  second.answer(undefined);
  await done;

  assert.equal(w.terminals.length, 0);
  assert.equal(isCommandTrusted(w.trust, 'e0', L('e0')), false, 'no line was trusted');
  assert.deepEqual(w.infos, []);
  assert.equal(folderModals(w).length, 2, 'the third part is never asked');
});

test('a_folder_that_needs_more_than_the_most_parts_is_refused_with_no_question_and_nothing_typed', async () => {
  const count = MAX_PARTS * MAX_FOLDER_LINES + 200;
  const w = folderWorld(sessions(count));

  await w.click();

  assert.equal(folderModals(w).length, 0, 'no question is asked');
  assert.equal(w.terminals.length, 0);
  assert.equal(w.warnings.length, 1);
  assert.match(w.warnings[0], new RegExp(`${count} entries.*${MAX_PARTS} questions.*move some into a subfolder`, 's'));
  assert.equal(isCommandTrusted(w.trust, 'e0', L('e0')), false);
});

test('a_hundred_approved_lines_are_one_write_of_the_trust_list', async () => {
  const w = folderWorld(sessions(100));
  const update = w.trust.update;
  let writes = 0;
  w.trust.update = (key, value) => {
    writes += 1;
    return update(key, value);
  };

  await w.click();

  assert.equal(typedCount(w), 100);
  assert.equal(writes, 1);
});

test('cancel_on_the_first_part_asks_no_second', async () => {
  const w = folderWorld(sessions(40), { modal: 'dismiss' });

  await w.click();

  assert.equal(folderModals(w).length, 1);
  assert.equal(w.terminals.length, 0);
  assert.equal(isCommandTrusted(w.trust, 'e39', L('e39')), false);
});

test('a_part_that_is_not_the_last_never_runs_anything_whatever_it_is_answered', async () => {
  const w = held(sessions(40));
  const done = w.click();
  const first = await modalNumber(w, 1);

  first.answer(RUN); // not a button of this part: a stray answer must not start the run
  await done;

  assert.equal(w.terminals.length, 0);
  assert.equal(folderModals(w).length, 1, 'the click ended; no second part was asked');
  assert.equal(isCommandTrusted(w.trust, 'e0', L('e0')), false);
});

test('a_terminal_opened_while_the_second_part_sat_is_left_alone_and_not_typed', async () => {
  const w = held(sessions(40));
  const done = w.click();
  (await modalNumber(w, 1)).answer(NEXT);
  const second = await modalNumber(w, 2);

  w.list(w.open(T('e5')));
  second.answer(RUN);
  await done;

  assert.deepEqual(named(w, 'e5').map((t) => t.sent), [[]], 'the newcomer was never authorised and got no line');
  assert.equal(typedCount(w), 39);
  assert.match(w.infos[0], /^Typed 39 of 40 in "claude sessions"\. Left alone, terminal already open: e5\./);
});

test('the_closing_button_on_the_last_part_closes_the_terminals_listed_on_every_part', async () => {
  const opened = sessions(36, 'o').map((s) => T(s.name));
  const w = held([...sessions(3), ...sessions(36, 'o')], { preopened: opened });
  const done = w.click();
  const first = await modalNumber(w, 1);
  assert.ok(first.text.includes('Terminal already open:'), 'part 1 lists some of the open rows');
  first.answer(NEXT);
  const last = await modalNumber(w, 2);

  assert.deepEqual(last.buttons, [RUN, CLOSE_AND_RUN]);
  assert.ok(last.text.includes('Terminal already open:'), 'part 2 lists the rest');
  last.answer(CLOSE_AND_RUN);
  await done;

  assert.equal(typedCount(w), 39);
  assert.deepEqual(named(w, 'o0').map((t) => t.disposed), [1, 0], 'listed on part 1: closed and replaced');
  assert.deepEqual(named(w, 'o35').map((t) => t.disposed), [1, 0], 'listed on part 2: closed and replaced');
});

test('a_terminal_opened_while_the_first_part_sat_is_not_closed_by_the_closing_button_and_its_row_is_left_alone', async () => {
  const w = held([...sessions(3), ...sessions(36, 'o')], { preopened: sessions(36, 'o').map((s) => T(s.name)) });
  const done = w.click();
  const first = await modalNumber(w, 1);

  w.list(w.open(T('o0'))); // a newcomer of the name, while the FIRST part sat: the snapshot was taken before it was shown
  first.answer(NEXT);
  (await modalNumber(w, 2)).answer(CLOSE_AND_RUN);
  await done;

  assert.ok(named(w, 'o0').every((t) => t.disposed === 0 && t.sent.length === 0), 'neither terminal of o0 was closed or typed into');
  assert.match(w.infos[0], /Left alone, terminal already open: o0\b/);
  assert.equal(typedCount(w), 38);
});

test('a_second_click_while_any_part_is_open_does_nothing', async () => {
  const w = held(sessions(40));
  const done = w.click();
  const first = await modalNumber(w, 1);
  first.answer(NEXT);
  const second = await modalNumber(w, 2);

  await w.click();

  assert.equal(w.infos[0], `A run of "${FOLDER}" is already waiting for you or for its dependencies, so this click did nothing.`);
  assert.equal(folderModals(w).length, 2);
  second.answer(undefined);
  await done;
});

test('a_linked_row_on_the_second_part_whose_ssh_entry_changed_during_the_first_is_not_typed', async () => {
  const entries = [...sessions(40), session('z', { sshEntityId: 's1' })];
  const outside: TreeNode[] = [sshNode('s1')];
  const events: string[] = [];
  // the same seam as sshRoadFolder.test.ts: a fake road over the vault as the world holds it
  const box: { w?: FolderWorld } = {};
  const road = fakeRoad(undefined, (id) => box.w?.nodes.find((n) => n.id === id), events);
  const w = held(entries, { outside: outside.map((n) => n.details as EntityMetadata), sshRoad: road });
  box.w = w;
  const done = w.click();
  const first = await modalNumber(w, 1);

  const at = w.nodes.findIndex((n) => n.id === 's1');
  w.nodes[at] = sshNode('s1', { host: 'moved.example' });
  first.answer(NEXT);
  (await modalNumber(w, 2)).answer(RUN);
  await done;

  assert.deepEqual(named(w, 'z').flatMap((t) => t.sent), []);
  assert.ok(everyText(w).includes(CHANGED_ROW), everyText(w));
  assert.equal(typedCount(w), 40);
});

test('every_line_too_long_is_told_with_the_names_and_no_modal_and_nothing_is_typed', async () => {
  const entries = [session('one', { command: 'x'.repeat(4500), commandArgs: [] }), session('two', { command: 'y'.repeat(4600), commandArgs: [] })];
  const w = folderWorld(entries);

  await w.click();

  assert.equal(folderModals(w).length, 0);
  assert.equal(w.terminals.length, 0);
  assert.equal(w.warnings.length, 1);
  assert.match(w.warnings[0], /^Typed 0 of 2 in "claude sessions"\. Not run: one — its line is 4500 characters, too long to show in one question.*; two — its line is 4600 characters/);
});

test('one_line_too_long_does_not_stop_the_others_and_is_reported_after_the_run', async () => {
  const entries = [...sessions(40), session('long', { command: 'x'.repeat(4500), commandArgs: [] })];
  const w = folderWorld(entries);

  await w.click();

  assert.equal(typedCount(w), 40);
  assert.match(w.infos[0] ?? w.warnings[0], /Not run: long — its line is 4500 characters/);
});
