import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READ_EACH_LINE } from '../dependencyRun';
import {
  CLOSE_AND_RUN,
  Disclosure,
  FolderFacts,
  FolderPlan,
  LineRow,
  MAX_FOLDER_LINES,
  MAX_QUESTION_CHARACTERS,
  NEW_NOTE,
  NOT_AWAITED,
  RUN,
  beforeAsking,
  disclosureTexts,
  disclosures,
  folderButtons,
  folderQuestion,
  lineRows,
  planFolderRun,
} from '../folderRun';
import { FolderPage, MAX_PARTS, NEXT, fitRows, folderPages, partsRefusal } from '../folderRunPages';
import { EntityMetadata, TreeNode } from '../types';

/**
 * The pages of a folder run that is too big for one question (#430): the pure half, importing no `vscode`.
 *
 * <p>A page is measured as if its marker had the digits of the most parts a run takes ({@link MAX_PARTS}: `(part 99 of 99)`), so a
 * page of a run of at most nine parts stays {@link SLACK} characters under the cap: that makes a row's fit independent of how many
 * parts there are.</p>
 */

const FACTS: FolderFacts = { shellRefusal: () => undefined, isOpen: () => false, lookup: () => undefined };

const never = (): boolean => false;

/**
 * What a part of two leaves unused against the measure of the most parts: the marker `(part 1 of 2)` against `(part 99 of 99)`, and
 * the count in `This question has 2 parts.` against `99`.
 */
const SLACK = '(part 99 of 99)'.length - '(part 1 of 2)'.length + ('99'.length - '2'.length);

function term(name: string, command: string, extra: Partial<EntityMetadata> = {}): TreeNode {
  const details: EntityMetadata = { id: name, name, isSshEnabled: false, isTerminal: true, command, commandArgs: [], ...extra };
  return { id: name, name, type: 'entity', details };
}

function subfolder(name: string): TreeNode {
  return { id: `sub-${name}`, name, type: 'folder', folderType: 'terminal' };
}

function many(count: number, line = 'tmux attach', prefix = 'e'): TreeNode[] {
  return Array.from({ length: count }, (_, i) => term(`${prefix}${i}`, line));
}

interface Asked {
  readonly plan: FolderPlan;
  readonly pages: readonly FolderPage[];
}

function ask(children: readonly TreeNode[], folder = 'F', facts: FolderFacts = FACTS, isNew: (row: LineRow) => boolean = never): Asked {
  const plan = fitRows(folder, planFolderRun(children, facts), isNew);
  return { plan, pages: folderPages(folder, plan, isNew) };
}

const numberedLines = (text: string): number => (text.match(/^\d+\. /gm) ?? []).length;

function assertWithinBothCaps(pages: readonly FolderPage[]): void {
  pages.forEach((page, i) => {
    assert.ok(page.text.length <= MAX_QUESTION_CHARACTERS, `page ${i + 1} is ${page.text.length} characters`);
    assert.ok(numberedLines(page.text) <= MAX_FOLDER_LINES, `page ${i + 1} has ${numberedLines(page.text)} lines`);
  });
}

function occurrences(texts: readonly string[], needle: string): number {
  return texts.reduce((sum, text) => sum + text.split(needle).length - 1, 0);
}

test('a_question_that_fits_is_one_page_and_is_todays_text_and_buttons', () => {
  const children = [...many(3), term('o', 'ls'), term('a b', 'ls'), subfolder('sub')];
  const facts: FolderFacts = { ...FACTS, isOpen: (name) => name === 'o' };
  const raw = planFolderRun(children, facts);
  const asked = ask(children, 'F', facts, (row) => row.name === 'e1');

  assert.equal(fitRows('F', raw, never), raw, 'nothing is dropped from a question that fits');
  assert.equal(asked.pages.length, 1);
  assert.equal(asked.pages[0].text, folderQuestion('F', asked.plan, (row) => row.name === 'e1'));
  assert.deepEqual(asked.pages[0].buttons, folderButtons(asked.plan));
  assert.ok(!/part \d+ of/.test(asked.pages[0].text));
});

test('thirty_three_lines_are_two_pages_each_within_both_caps', () => {
  const { pages } = ask(many(MAX_FOLDER_LINES + 1));

  assert.equal(pages.length, 2);
  assert.ok(pages[0].text.startsWith('Run the entries of "F"? (part 1 of 2)'), pages[0].text.slice(0, 60));
  assert.ok(pages[1].text.startsWith('Run the entries of "F"? (part 2 of 2)'), pages[1].text.slice(0, 60));
  assert.deepEqual(pages.map((page) => numberedLines(page.text)), [32, 1]);
  assertWithinBothCaps(pages);
});

test('long_lines_split_by_characters_and_a_page_of_the_exact_bound_is_kept', () => {
  const two = (first: number): TreeNode[] => [term('a0', 'x'.repeat(first)), term('b0', 'x'.repeat(2000))];
  const overhead = ask(two(2000)).pages[0].text.length - 2000;
  const exact = 4000 - SLACK - overhead;

  const kept = ask(two(exact));
  const over = ask(two(exact + 1));

  assert.equal(kept.pages.length, 2);
  assert.equal(kept.pages[0].text.length, 4000 - SLACK, 'the first row alone fills its page to the bound');
  assert.equal(numberedLines(kept.pages[0].text), 1);
  assert.equal(lineRows(over.plan).length, 1, 'one character more and the row fits no page');
  assert.match(over.plan.rows[0].kind === 'notRun' ? over.plan.rows[0].reason : '', /^its name and line together are 3\d\d\d characters, too long to show in one question/);
});

test('a_row_skipped_for_its_name_and_not_its_line_says_so_and_advises_the_name_or_the_line', () => {
  const asked = ask([term('n'.repeat(4000), 'ls'), ...many(40)]);

  const dropped = asked.plan.rows.find((row) => row.kind === 'notRun');

  assert.ok(dropped && dropped.kind === 'notRun', 'the long-named row is not run');
  assert.match(dropped.reason, /^its name and line together are 4002 characters, too long to show in one question/);
  assert.match(dropped.reason, /shorten the name or the line to run it here$/);
  assert.ok(!dropped.reason.includes('its line is'), 'it does not blame a two-character line');
  assert.equal(lineRows(asked.plan).length, 40, 'the others are asked');
});

test('every_line_appears_whole_in_exactly_one_page_in_order_with_its_new_mark', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `run-${i}-${'x'.repeat(200)}`);
  const children = lines.map((line, i) => term(`e${i}`, line));
  const isNew = (row: LineRow): boolean => row.name.endsWith('7');

  const { pages } = ask(children, 'F', FACTS, isNew);

  assertWithinBothCaps(pages);
  assert.ok(pages.length > 3, 'the long lines need several parts');
  const texts = pages.map((page) => page.text);
  const joined = texts.join('\n');
  let from = 0;
  lines.forEach((line, i) => {
    const mark = i % 10 === 7 ? '(new) ' : '';
    const shown = `${mark}e${i}: ${line}`;
    assert.equal(occurrences(texts, shown), 1, `${shown.slice(0, 20)} appears once, whole`);
    const at = joined.indexOf(shown);
    assert.ok(at >= from, `e${i} is in order`);
    from = at;
  });
});

test('numbering_continues_within_a_section_across_pages', () => {
  const facts: FolderFacts = { ...FACTS, isOpen: (name) => name.startsWith('o') };
  const { pages } = ask([...many(40), ...many(3, 'ls', 'o')], 'F', facts);

  const second = pages[1].text;
  assert.match(second, /^33\. e32: /m, 'the run section goes on from 33');
  assert.match(second, /Terminal already open:\n1\. o0: /, 'the open section has its own count');
  assert.ok(!/^1\. e0: /m.test(second));
});

test('an_escape_counts_as_what_it_shows_in_a_page', () => {
  const line = `${'a\n'.repeat(60)}end`;
  const { pages } = ask(many(40, line));

  assertWithinBothCaps(pages);
  assert.ok(pages[0].text.includes('\\u000a'), 'a newline is shown as an escape');
  assert.ok(pages.length >= 5, 'six characters each: the pages are counted as shown');
});

test('earlier_pages_offer_only_next_and_the_last_page_offers_todays_buttons', () => {
  const facts: FolderFacts = { ...FACTS, isOpen: (name) => name.startsWith('o') };
  const { plan, pages } = ask([...many(40), ...many(2, 'ls', 'o')], 'F', facts);

  assert.ok(pages.length >= 2);
  pages.slice(0, -1).forEach((page) => assert.deepEqual(page.buttons, [NEXT]));
  assert.deepEqual(pages[pages.length - 1].buttons, folderButtons(plan));
  assert.deepEqual(pages[pages.length - 1].buttons, [RUN, CLOSE_AND_RUN]);
});

test('the_run_is_explained_on_the_last_page_and_each_page_says_read_each_line', () => {
  const facts: FolderFacts = { ...FACTS, isOpen: (name) => name.startsWith('o') };
  const { pages } = ask([...many(40), ...many(2, 'ls', 'o')], 'F', facts);
  const last = pages.length - 1;

  pages.forEach((page, i) => {
    assert.ok(page.text.includes(READ_EACH_LINE), `page ${i + 1} vouches for its own lines`);
    assert.ok(page.text.includes('Nothing is typed until every part is accepted'), `page ${i + 1} says so`);
    assert.equal(page.text.includes('The lines do not wait for each other'), i === last, `page ${i + 1}: the sentence on what the run does is on the last page only`);
    assert.equal(page.text.includes('Close Open Terminals and Run closes every terminal'), i === last, `page ${i + 1}: so is the closing paragraph`);
  });
});

test('a_subfolder_list_spanning_pages_names_every_subfolder_once', () => {
  const names = Array.from({ length: 60 }, (_, i) => `sub${i}-${'s'.repeat(150)}`);
  const { pages } = ask([term('a', 'ls'), ...names.map(subfolder)]);

  assertWithinBothCaps(pages);
  assert.ok(pages.length >= 3, 'sixty long names do not fit two pages');
  names.forEach((name) => assert.equal(occurrences(pages.map((page) => page.text), name), 1, name.slice(0, 8)));
  assert.ok(pages.every((page) => page.text.includes('subfolder')), 'each page that holds names says what they are');
});

test('a_tail_that_does_not_fit_gets_a_page_of_its_own', () => {
  const two = (second: number): TreeNode[] => [term('a0', 'x'.repeat(2000)), term('b0', 'x'.repeat(second))];
  const overhead = ask(two(2000)).pages[0].text.length - 2000;
  const exact = 4000 - SLACK - overhead;

  const { pages } = ask(two(exact));

  assert.equal(pages.length, 3);
  assert.equal(numberedLines(pages[1].text), 1);
  assert.equal(numberedLines(pages[2].text), 0, 'the last page holds no line');
  assert.ok(pages[2].text.startsWith('Run the entries of "F"? (part 3 of 3)'));
  assert.ok(pages[2].text.includes('The lines do not wait for each other'));
  assert.deepEqual(pages[2].buttons, [RUN]);
  assertWithinBothCaps(pages);
});

test('a_row_that_fits_one_question_is_never_dropped', () => {
  const planOf = (length: number): FolderPlan => planFolderRun([term('a', 'x'.repeat(length))], FACTS);
  const overhead = folderQuestion('F', planOf(1), never).length - 1;
  const exact = planOf(MAX_QUESTION_CHARACTERS - overhead);

  assert.equal(fitRows('F', exact, never), exact);
  assert.equal(folderPages('F', exact, never).length, 1);
});

test('a_line_too_long_for_any_page_is_not_run_with_a_reason_and_the_rest_are_paged', () => {
  const children = [term('long', 'x'.repeat(4500)), ...many(40)];

  const { plan, pages } = ask(children);

  assert.equal(lineRows(plan).length, 40);
  const dropped = plan.rows[0];
  assert.equal(dropped.kind, 'notRun');
  assert.match(dropped.kind === 'notRun' ? dropped.reason : '', /^its line is 4500 characters, too long to show in one question \(a question holds at most 4000\): shorten it to run it here$/);
  assert.ok(pages.length >= 2);
  assert.ok(pages.some((page) => page.text.includes('long — its line is 4500 characters')), 'the not-run section names it');
  assert.equal(occurrences(pages.map((page) => page.text), 'x'.repeat(100)), 0, 'the long line is shown nowhere, cut or whole');
});

test('every_line_too_long_reports_every_skipped_entry_with_no_modal', () => {
  const { plan } = ask([term('one', 'x'.repeat(4500)), term('two', 'y'.repeat(5000)), subfolder('s')]);

  assert.equal(lineRows(plan).length, 0);
  const notice = beforeAsking('F', plan);
  assert.equal(notice?.warning, true);
  assert.match(notice?.text ?? '', /^Typed 0 of 2 in "F"\. Not run: one — its line is 4500 characters.*; two — its line is 5000 characters/);
});

test('not_run_rows_and_a_huge_name_never_make_a_page_too_long', () => {
  const names = Array.from({ length: 200 }, (_, i) => `n${i}`);
  const children = [term('ok', 'ls'), ...names.map((name) => term(name, '', { commandArgs: [] })), term('z'.repeat(5000), '')];

  const { pages } = ask(children);

  assertWithinBothCaps(pages);
  const texts = pages.map((page) => page.text);
  names.forEach((name) => assert.ok(occurrences(texts, `${name}, `) + occurrences(texts, `${name} —`) === 1, name));
  const cut = texts.filter((text) => /… \(\d+ more characters\)/.test(text));
  assert.equal(cut.length, 1, 'the one name that cannot fit alone is cut, said so, and cut once');
  assert.ok(!texts.join('').includes('z'.repeat(5000)));
});

test('an_oversized_folder_name_is_bounded_in_the_title_and_packing_ends', () => {
  const folder = `big-${'f'.repeat(10000)}`;

  const { pages } = ask(many(100), folder);

  assertWithinBothCaps(pages);
  assert.ok(pages.length >= 4);
  pages.forEach((page, i) => {
    const title = page.text.split('\n')[0];
    assert.ok(title.length < 120, `page ${i + 1} title is ${title.length} characters`);
    assert.ok(title.endsWith(`(part ${i + 1} of ${pages.length})`));
  });
  const withFull = pages.filter((page) => page.text.includes('The folder\'s full name'));
  assert.equal(withFull.length, 1);
  assert.equal(withFull[0], pages[pages.length - 1], 'the full name is on the last page');
  assert.match(withFull[0].text, /… \(\d+ more characters\)/, 'and it is cut with an explicit count');
  assert.equal(occurrences(pages.map((page) => page.text), 'tmux attach'), 100, 'no line is lost');
});

test('a_line_that_fits_no_page_reaching_the_pages_is_a_refusal_not_a_cut', () => {
  const plan = planFolderRun([term('long', 'x'.repeat(5000)), ...many(40)], FACTS);

  assert.throws(() => folderPages('F', plan, never), /fitRows/);
});

test('a_line_that_fits_as_number_one_but_not_as_number_ten_is_not_run_and_packing_never_throws', () => {
  const two = (first: number): TreeNode[] => [term('a0', 'x'.repeat(first)), term('b0', 'x'.repeat(2000))];
  const exactAsOne = 4000 - SLACK - (ask(two(2000)).pages[0].text.length - 2000);
  const nine = (): TreeNode[] => Array.from({ length: 9 }, (_, i) => term(`n${i}`, 'ls'));

  const asTen = ask([...nine(), term('k9', 'x'.repeat(exactAsOne))]);
  const fitsAsTen = ask([...nine(), term('k9', 'x'.repeat(exactAsOne - 1))]);

  const dropped = asTen.plan.rows[9];
  assert.equal(dropped.kind, 'notRun', 'one digit more and the row fits no part');
  assert.match(dropped.kind === 'notRun' ? dropped.reason : '', /^its name and line together are \d+ characters, too long to show in one question/);
  assertWithinBothCaps(asTen.pages);
  assert.equal(lineRows(asTen.plan).length, 9);
  assert.equal(fitsAsTen.plan.rows[9].kind, 'run', 'one character less and it fits as number ten');
  assertWithinBothCaps(fitsAsTen.pages);
  assert.equal(occurrences(fitsAsTen.pages.map((page) => page.text), 'x'.repeat(exactAsOne - 1)), 1);
});

test('a_line_that_fits_as_number_one_but_not_as_number_thirty_three_in_its_section_is_not_run', () => {
  const two = (first: number): TreeNode[] => [term('a0', 'x'.repeat(first)), term('b0', 'x'.repeat(2000))];
  const exactAsOne = 4000 - SLACK - (ask(two(2000)).pages[0].text.length - 2000);
  const facts: FolderFacts = { ...FACTS, isOpen: (name) => name.startsWith('o') };
  const runs = Array.from({ length: 9 }, (_, i) => term(`n${i}`, 'ls'));

  const asked = ask([...runs, term('o9', 'x'.repeat(exactAsOne))], 'F', facts);

  assert.equal(asked.plan.rows[9].kind, 'open', 'a row of the other section is numbered from 1 there: it fits as number one');
  assertWithinBothCaps(asked.pages);
});

test('a_run_that_needs_more_than_the_most_parts_is_refused_before_any_question_with_the_numbers_and_the_way_out', () => {
  const children = many(MAX_PARTS * MAX_FOLDER_LINES + 200);
  const plan = fitRows('F', planFolderRun(children, FACTS), never);

  const refusal = partsRefusal('F', plan, never);

  assert.ok(refusal, 'a refusal is given');
  assert.equal(refusal.warning, true);
  assert.ok(refusal.text.includes(`${children.length} entries`), refusal.text);
  assert.ok(refusal.text.includes(`${MAX_PARTS} questions`), refusal.text);
  assert.match(refusal.text, /Nothing ran/);
  assert.match(refusal.text, /move some into a subfolder/);
  assert.throws(() => folderPages('F', plan, never), /more parts than/, 'the pages are not made past the limit');
});

test('the_refusal_counts_what_the_questions_show_not_only_the_lines_and_advises_on_names_too', () => {
  const names = Array.from({ length: 3000 }, (_, i) => subfolder(`s${i}${'n'.repeat(130)}`));
  const plan = fitRows('F', planFolderRun([...many(40), ...names], FACTS), never);

  const refusal = partsRefusal('F', plan, never);

  assert.ok(refusal, 'subfolder names alone fill more than the most parts');
  assert.ok(refusal.text.includes('40 entries with a line'), refusal.text);
  assert.ok(refusal.text.includes('3000 subfolders'), refusal.text);
  assert.match(refusal.text, /everything the questions show/);
  assert.match(refusal.text, /fewer and shorter subfolder names/);
  assert.match(refusal.text, /move some into a subfolder/);
});

test('a_run_of_a_hundred_entries_is_far_from_the_limit_and_is_not_refused', () => {
  const plan = fitRows('F', planFolderRun(many(100), FACTS), never);

  assert.equal(partsRefusal('F', plan, never), undefined);
  assert.equal(folderPages('F', plan, never).length, 4);
});

test('a_question_that_fits_is_never_refused_for_parts', () => {
  const plan = fitRows('F', planFolderRun(many(3), FACTS), never);

  assert.equal(partsRefusal('F', plan, never), undefined);
});

test('a_run_at_the_most_parts_is_asked_and_every_page_is_measured_with_the_marker_of_the_most_parts', () => {
  const plan = fitRows('F', planFolderRun(many(MAX_PARTS * MAX_FOLDER_LINES - MAX_FOLDER_LINES), FACTS), never);

  assert.equal(partsRefusal('F', plan, never), undefined);
  const pages = folderPages('F', plan, never);
  assert.ok(pages.length <= MAX_PARTS, `${pages.length} parts`);
  assert.ok(pages[pages.length - 1].text.startsWith(`Run the entries of "F"? (part ${pages.length} of ${pages.length})`));
  assertWithinBothCaps(pages);
});

test('the_single_question_and_the_last_part_carry_the_same_disclosures', () => {
  const facts: FolderFacts = { ...FACTS, isOpen: (name) => name.startsWith('o') };
  const yes = (): boolean => true;
  const small = ask([term('a', 'ls'), term('o1', 'ls')], 'F', facts, yes);
  const big = ask([...many(40), ...many(2, 'ls', 'o')], 'F', facts, yes);
  const listOf = (plan: FolderPlan): readonly Disclosure[] => {
    const rows = lineRows(plan);
    return disclosures({ run: rows.filter((r) => r.kind === 'run'), open: rows.filter((r) => r.kind === 'open') }, rows, yes);
  };

  const single = disclosureTexts(listOf(small.plan), true);
  const lastPage = big.pages[big.pages.length - 1].text;

  [NOT_AWAITED, READ_EACH_LINE, NEW_NOTE].forEach((text) => assert.ok(single.includes(text), `the list holds: ${text.slice(0, 30)}`));
  assert.ok(single.some((text) => text.startsWith('Run leaves the open terminals alone.')), 'and the closing paragraph');
  single.forEach((text) => assert.ok(small.pages[0].text.includes(text), `the single question carries: ${text.slice(0, 40)}`));
  disclosureTexts(listOf(big.plan), true).forEach((text) => assert.ok(lastPage.includes(text), `the last part carries: ${text.slice(0, 40)}`));
  assert.deepEqual(disclosureTexts(listOf(small.plan), false), [NEW_NOTE, READ_EACH_LINE], 'an earlier part carries the every-part ones only');
  big.pages.slice(0, -1).forEach((page) => assert.ok(page.text.includes(READ_EACH_LINE) && !page.text.includes(NOT_AWAITED)));
});

test('a_large_input_that_is_refused_for_its_parts_is_judged_in_bounded_work', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => term(`e${i}`, `x${i}${'y'.repeat(3000)}`));
  const started = process.hrtime.bigint();

  const plan = fitRows('F', planFolderRun(rows, FACTS), never);
  const refusal = partsRefusal('F', plan, never);

  const milliseconds = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(refusal, 'one row on each part is a thousand parts: refused');
  assert.ok(milliseconds < 4000, `${Math.round(milliseconds)} ms for 1000 rows of 3000 characters`);
});

test('a_large_input_within_the_most_parts_is_packed_in_bounded_work', () => {
  const rows = Array.from({ length: 40 }, (_, i) => term(`e${i}`, `x${i}${'y'.repeat(3000)}`));
  const started = process.hrtime.bigint();

  const { pages } = ask([...rows, ...many(1500, 'ls', 'm')]);

  const milliseconds = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(pages.length > 80 && pages.length <= MAX_PARTS, `${pages.length} parts`);
  assertWithinBothCaps(pages);
  assert.ok(milliseconds < 4000, `${Math.round(milliseconds)} ms for ${pages.length} parts`);
});
