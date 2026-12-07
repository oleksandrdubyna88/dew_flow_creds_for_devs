import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAME_REFUSAL } from '../commandName';
import {
  FolderFacts,
  FolderNotice,
  FolderOutcome,
  FolderRow,
  LineRow,
  NO_FOLDER_TARGET,
  chainStopped,
  failedAfterClosing,
  folderReport,
  folderTarget,
  linesToType,
  nothingToPick,
  overBound,
  planFolderRun,
  reportNotice,
  settleRow,
} from '../folderRun';
import { CommandArg, EntityMetadata, TreeNode } from '../types';

/**
 * The pure half of the folder run. Importing `../folderRun` directly, with no `vscode` stub, is the proof that it holds none.
 */

const FACTS: FolderFacts = { shellRefusal: () => undefined, isOpen: () => false, lookup: () => undefined };

const ARGS: CommandArg[] = [{ value: '-t {name}' }];

/** A Terminal entry as a node of the tree; `extra` overrides the details (and so the id, when it holds one). */
function term(name: string, command = 'tmux attach', args: CommandArg[] | undefined = ARGS, extra: Partial<EntityMetadata> = {}): TreeNode {
  const details: EntityMetadata = { id: name, name, isSshEnabled: false, isTerminal: true, command, commandArgs: args, ...extra };
  return { id: details.id, name, type: 'entity', details };
}

function subfolder(name: string): TreeNode {
  return { id: `sub-${name}`, name, type: 'folder', folderType: 'terminal' };
}

function many(count: number, prefix = 'e'): TreeNode[] {
  return Array.from({ length: count }, (_, i) => term(`${prefix}${i}`));
}

/** A row reduced to what a test compares. */
function summary(row: FolderRow): string {
  return row.kind === 'notRun' ? `notRun ${row.name}: ${row.reason}` : `${row.kind} ${row.name}: ${row.line}`;
}

const never = (): boolean => false;

const CONTROL_REASON = 'its name holds a control character: rename it to run it here';

function textOf(notice: FolderNotice | undefined): string {
  return notice?.text ?? '';
}

test('every_reason_in_order_first_match_wins', () => {
  const children: TreeNode[] = [
    term('pw', 'x', [], { isTerminal: false }),
    term('empty', '  ', []),
    term('a b'),
    term('c\nd', 'ls', []),
    term('cfg', 'openvpn {config}', []),
    term('os', 'ls', [], { terminalOs: 'plan9' }),
    term('dup', 'tmux attach', ARGS, { id: 'dup1' }),
    term('dup', 'tmux attach', ARGS, { id: 'dup2' }),
    term('ok'),
  ];
  const facts: FolderFacts = { ...FACTS, shellRefusal: (name, os) => (os === 'plan9' ? `"${name}" is written for plan9.` : undefined) };

  const plan = planFolderRun(children, facts);

  assert.deepEqual(plan.rows.map(summary), [
    'notRun pw: not a Terminal entry',
    'notRun empty: no command',
    `notRun a b: ${NAME_REFUSAL}`,
    `notRun c\nd: ${CONTROL_REASON}`,
    'notRun cfg: uses {config}, which only a VPN\'s "Started by" fills in',
    'notRun os: "os" is written for plan9.',
    'notRun dup: another direct entry has the same name, and they would share one terminal',
    'notRun dup: another direct entry has the same name, and they would share one terminal',
    'run ok: tmux attach -t ok',
  ]);
});

test('an_earlier_reason_beats_open', () => {
  const plan = planFolderRun([term('a b')], { ...FACTS, isOpen: () => true });

  assert.deepEqual(plan.rows.map((row) => row.kind), ['notRun']);
});

test('a_duplicate_is_only_among_rows_that_could_run', () => {
  const plan = planFolderRun(
    [term('x', 'p', [], { id: 'i1', isTerminal: false }), term('x', '', [], { id: 'i2' }), term('x', 'tmux attach', ARGS, { id: 'i3' })],
    FACTS,
  );

  assert.deepEqual(plan.rows.map((row) => row.kind), ['notRun', 'notRun', 'run']);
  assert.equal((plan.rows[2] as LineRow).line, 'tmux attach -t x', 'the first two would have no terminal to share');
});

test('both_duplicates_open_stay_not_run', () => {
  const plan = planFolderRun([term('dup', 'ls', [], { id: 'd1' }), term('dup', 'ls', [], { id: 'd2' })], { ...FACTS, isOpen: () => true });

  assert.deepEqual(plan.rows.map((row) => row.kind), ['notRun', 'notRun']);
});

test('open_comes_from_the_fact_and_only_there', () => {
  const plan = planFolderRun([term('a'), term('b')], { ...FACTS, isOpen: (name) => name === 'a' });

  assert.deepEqual(plan.rows.map((row) => row.kind), ['open', 'run']);
});

test('names_and_lines_come_from_details_name', () => {
  const node = { ...term('alert', 'x {name}', []), name: 'other' };

  const plan = planFolderRun([node], FACTS);

  assert.deepEqual(plan.rows.map(summary), ['run alert: x alert']);
});

test('no_details_is_named_by_the_node', () => {
  const plan = planFolderRun([{ id: 'bare', name: 'bare', type: 'entity' }], FACTS);

  assert.deepEqual(plan.rows.map(summary), ['notRun bare: not a Terminal entry']);
});

test('display_order_is_kept_and_subfolders_are_named_not_rows', () => {
  const plan = planFolderRun([subfolder('sub'), term('b'), term('a')], FACTS);

  assert.deepEqual(plan.rows.map((row) => row.name), ['b', 'a']);
  assert.deepEqual(plan.subfolders, ['sub']);
  assert.deepEqual([...plan.directIds], ['b', 'a']);
});

test('a_disabled_row_cannot_refuse', () => {
  const plan = planFolderRun([term('a b', 'ls', [{ value: '-t {name}', disabled: true }])], FACTS);

  assert.deepEqual(plan.rows.map(summary), ['run a b: ls']);
});

test('run_types_run_rows_and_close_types_open_rows_too', () => {
  const plan = planFolderRun([term('a'), term('b'), term('a b')], { ...FACTS, isOpen: (name) => name === 'b' });

  assert.deepEqual(linesToType(plan, false).map((row) => row.name), ['a']);
  assert.deepEqual(linesToType(plan, true).map((row) => row.name), ['a', 'b']);
});

test('a_list_with_a_row_that_can_run_opens_the_picker_whatever_its_size', () => {
  const plan = planFolderRun([...Array.from({ length: 40 }, (_, i) => term(`a b${i}`)), ...many(60), term('long', 'x'.repeat(5000), [])], FACTS);

  assert.equal(plan.rows.filter((row) => row.kind === 'notRun').length, 40);
  assert.equal(nothingToPick('F', plan.rows, plan.rows.length), undefined, 'no cap per question: the picker scrolls (the bounds are the list\'s, folderRunList.ts)');
});

test('nothing_to_pick_says_why_with_no_picker', () => {
  const none = planFolderRun([term('x', '', [])], FACTS);

  assert.deepEqual(nothingToPick('F', none.rows, 1), { text: 'Typed 0 of 1 in "F". Not run: x — no command.', warning: true });
  assert.deepEqual(nothingToPick('F', [], 0), {
    text: '"F" holds no Terminal entry to run, in itself or in its subfolders (a folder named skip is left out).',
    warning: false,
  });
  assert.deepEqual(nothingToPick('F', [], 3), {
    text: 'No Terminal entry of "F" or of its subfolders matches the search, so there is nothing to pick. Clear the search to see them all.',
    warning: false,
  });
});

test('a_row_below_a_subfolder_is_named_by_its_path_when_nothing_can_run', () => {
  const row: FolderRow = { kind: 'notRun', id: 'x', name: 'x', label: 'sub / x', reason: 'no command' };

  assert.equal(nothingToPick('F', [row], 1)?.text, 'Typed 0 of 1 in "F". Not run: sub / x — no command.');
});

test('a_list_over_a_bound_says_how_many_and_what_to_do', () => {
  assert.equal(overBound('F', 'rows', 2001, 2000), '"F" lists more than 2,000 entries (the count stopped at 2,001), too many for one picker, so none was opened. Narrow the search, or run a subfolder.');
  assert.match(overBound('F\nG', 'characters', 12, 1_000_000), /^"F\\u000aG" lists more than 1,000,000 characters of names and lines within its first 12 entries/);
});

test('the_report_is_the_exact_sentence', () => {
  const outcomes: FolderOutcome[] = [
    { kind: 'typed', name: 'a' },
    { kind: 'typed', name: 'b' },
    { kind: 'typed', name: 'c' },
    { kind: 'open', name: 'd' },
    { kind: 'notRun', name: 'e', reason: 'reason' },
  ];

  assert.equal(folderReport('claude sessions', outcomes), 'Typed 3 of 5 in "claude sessions". Not run: e — reason. Left alone, terminal already open: d. Typed: a, b, c.');
});

test('the_report_groups_reasons_and_trims_a_full_stop_and_never_says_started', () => {
  const outcomes: FolderOutcome[] = [
    { kind: 'notRun', name: 'e', reason: 'same.' },
    { kind: 'failed', name: 'f', reason: 'other' },
    { kind: 'notRun', name: 'g', reason: 'same.' },
  ];

  const text = folderReport('F', outcomes);

  assert.equal(text, 'Typed 0 of 3 in "F". Not run: e, g — same; f — other.');
  assert.doesNotMatch(text, /started/i);
});

test('the_channel_follows_the_outcome', () => {
  const typed: FolderOutcome = { kind: 'typed', name: 'a' };
  const open: FolderOutcome = { kind: 'open', name: 'b' };
  const notRun: FolderOutcome = { kind: 'notRun', name: 'c', reason: 'r' };
  const failed: FolderOutcome = { kind: 'failed', name: 'd', reason: 'r' };

  assert.equal(reportNotice('F', [typed, open, notRun]).warning, false);
  assert.equal(reportNotice('F', [open]).warning, true);
  assert.equal(reportNotice('F', [typed, failed]).warning, true);
});

test('settle_follows_the_button_and_what_is_live_now', () => {
  const plan = planFolderRun([term('a'), term('b'), term('x', '', [])], { ...FACTS, isOpen: (name) => name === 'b' });
  const kinds = (closing: boolean, appeared: boolean): string[] => plan.rows.map((row) => settleRow(row, closing, () => appeared).kind);

  assert.deepEqual(kinds(false, true), ['open', 'open', 'notRun'], 'Run: a live terminal is left alone');
  assert.deepEqual(kinds(false, false), ['type', 'notRun', 'notRun'], 'Run: an open row with nothing live any more types nothing');
  assert.deepEqual(kinds(true, false), ['type', 'type', 'notRun'], 'the closing button types the open rows too');
  assert.deepEqual(kinds(true, true), ['open', 'open', 'notRun'], 'an unauthorised newcomer leaves its row alone, whichever button');
});

test('an_open_row_closed_under_run_says_so_and_never_says_already_open', () => {
  const plan = planFolderRun([term('b')], { ...FACTS, isOpen: () => true });

  const settled = settleRow(plan.rows[0], false, never);

  assert.equal(settled.kind, 'notRun');
  const report = folderReport('F', [settled as FolderOutcome]);
  assert.equal(report, 'Typed 0 of 1 in "F". Not run: b — its terminal closed while the picker was open, and Run approved no line for it.');
  assert.doesNotMatch(report, /already open/);
});

test('the_target_is_refused_in_code', () => {
  const folder: TreeNode = { id: 'f', name: 'F', type: 'folder', folderType: 'terminal', parentId: null };
  const trash: TreeNode = { id: 'trash', name: 'Trash', type: 'folder', parentId: null, isTrash: true };
  const inTrash: TreeNode = { ...folder, id: 'g', name: 'G', parentId: 'trash' };
  const byId = (id: string): TreeNode | undefined => [folder, trash, inTrash].find((n) => n.id === id);

  assert.deepEqual(folderTarget(folder, byId), { ok: true, node: folder });
  assert.deepEqual(folderTarget(undefined, byId), { ok: false, reason: 'That folder no longer exists, so nothing was run.' });
  assert.deepEqual(folderTarget({ ...folder, type: 'entity' }, byId), { ok: false, reason: '"F" is not a folder, so Run in Folder has nothing to run.' });
  assert.deepEqual(folderTarget({ ...folder, folderType: 'any' }, byId), { ok: false, reason: '"F" is not a Terminal folder, so Run in Folder does not run it.' });
  assert.deepEqual(folderTarget(inTrash, byId), { ok: false, reason: '"G" is in the Trash, so nothing in it runs. Restore it first.' });
  assert.equal(NO_FOLDER_TARGET, 'Run in Folder needs a folder. Use the green arrow on a Terminal folder in the tree.');
});

test('a_name_or_a_line_with_a_control_character_is_escaped_in_the_report_and_the_notices', () => {
  // The page's own escaping is folderRunPickerPage.test.ts's (a_line_break_or_a_bidi_control_..._is_drawn_as_a_visible_escape).
  const forged = 'a\n2. (new) b';
  const plan = planFolderRun([term('ok', 'echo hi\r\nrm -rf ~', [], { id: 'line' }), term(forged, 'ls', [], { id: 'forged' })], FACTS);

  const report = folderReport('F\n9. fake', [{ kind: 'typed', name: forged }, { kind: 'failed', name: 'p\nq', reason: 'no\nline' }]);

  assert.ok(!report.includes('\n'), report);
  assert.equal(report, 'Typed 1 of 2 in "F\\u000a9. fake". Not run: p\\u000aq — no\\u000aline. Typed: a\\u000a2. (new) b.');
  assert.ok(!textOf(nothingToPick('F\nG', planFolderRun([term('x\ny', '', [])], FACTS).rows, 1)).includes('\n'));
  assert.ok(!textOf(nothingToPick('F\nG', [], 0)).includes('\n'));
  assert.equal((plan.rows[0] as LineRow).line, 'echo hi\r\nrm -rf ~', 'the row keeps the string that is typed, unescaped');
  assert.equal((plan.rows[1] as { reason: string }).reason, CONTROL_REASON);
});

test('every_control_character_class_in_a_name_is_not_run_and_a_clean_name_runs', () => {
  for (const name of ['a\nb', 'a\tb', 'a\u007fb', 'a\u0085b', 'a\u009fb', 'a\u2028b', 'a\u061cb', 'a\u200eb', 'a\u200fb', 'a\u202eb', 'a\u2066b']) {
    const plan = planFolderRun([term(name, 'ls', [])], FACTS);
    assert.deepEqual(plan.rows.map(summary), [`notRun ${name}: ${CONTROL_REASON}`], JSON.stringify(name));
  }
  for (const name of ['alert', 'a b', 'a\u00b7b', 'a\u00a0b', '\u0416']) {
    const plan = planFolderRun([term(name, 'ls', [])], FACTS);
    assert.deepEqual(plan.rows.map(summary), [`run ${name}: ls`], JSON.stringify(name));
  }
});

test('a_refused_name_comes_before_the_control_character_reason', () => {
  const plan = planFolderRun([term('a\nb')], FACTS);

  assert.deepEqual(plan.rows.map(summary), [`notRun a\nb: ${NAME_REFUSAL}`], 'the row holds {name}, so the allow-list answers first');
});

test('the_control_character_reason_comes_before_config_the_shell_open_and_a_duplicate', () => {
  const facts: FolderFacts = { shellRefusal: () => 'not this window', isOpen: () => true, lookup: () => undefined };
  const plan = planFolderRun(
    [term('a\nb', 'openvpn {config}', [], { id: '1' }), term('c\nd', 'ls', [], { id: '2' }), term('e\nf', 'ls', [], { id: '3' }), term('e\nf', 'ls', [], { id: '4' })],
    facts,
  );

  assert.deepEqual(plan.rows.map((row) => (row as { reason?: string }).reason), [CONTROL_REASON, CONTROL_REASON, CONTROL_REASON, CONTROL_REASON]);
});

test('a_name_with_a_control_character_is_no_duplicate_of_the_name_without_it', () => {
  const plan = planFolderRun([term('ab', 'ls', [], { id: '1' }), term('a\nb', 'ls', [], { id: '2' }), term('dup', 'ls', [], { id: '3' }), term('dup', 'ls', [], { id: '4' })], FACTS);

  assert.deepEqual(plan.rows.map((row) => row.kind), ['run', 'notRun', 'notRun', 'notRun']);
  assert.equal((plan.rows[1] as { reason: string }).reason, CONTROL_REASON);
  assert.match((plan.rows[2] as { reason: string }).reason, /same name/);
});

test('rows_with_no_line_open_no_picker_and_are_named_with_their_reason', () => {
  const plan = planFolderRun(Array.from({ length: 40 }, (_, i) => term(`${'x'.repeat(200)}${i}`, '', [])), FACTS);

  assert.match(textOf(nothingToPick('F', plan.rows, 40)), /^Typed 0 of 40 in "F"\. Not run: /);
});

test('the_report_says_what_must_not_be_lost_first', () => {
  const report = folderReport('F', [
    { kind: 'typed', name: 'a' },
    { kind: 'open', name: 'b' },
    { kind: 'notRun', name: 'c', reason: 'r' },
  ]);

  const order = ['Typed 1 of 3 in "F".', 'Not run: c', 'Left alone', 'Typed: a.'].map((clause) => report.indexOf(clause));
  assert.deepEqual([...order].sort((x, y) => x - y), order, report);
  assert.ok(!order.includes(-1), report);
});

test('the_report_drops_what_did_not_happen', () => {
  assert.equal(folderReport('F', [{ kind: 'typed', name: 'a' }]), 'Typed 1 of 1 in "F". Typed: a.');
  assert.equal(folderReport('F', [{ kind: 'open', name: 'a' }]), 'Typed 0 of 1 in "F". Left alone, terminal already open: a.');
});

test('a_failure_after_closing_says_what_was_closed', () => {
  assert.equal(failedAfterClosing('no terminal', 0), 'no terminal');
  assert.equal(failedAfterClosing('no terminal', 1), 'its terminal was closed, and its line was not typed: no terminal');
  assert.equal(failedAfterClosing('no terminal', 2), 'its 2 terminals were closed, and its line was not typed: no terminal');
});

test('a_stopped_chain_says_nothing_was_typed_and_no_entrys_terminal_was_closed', () => {
  assert.equal(chainStopped('F\nG'), 'Nothing was typed in "F\\u000aG" and no entry\'s terminal was closed: the dependencies did not finish.');
});

test('a_middle_dot_in_a_name_stays_readable_in_the_report', () => {
  const name = 'a\u00b7b';
  const plan = planFolderRun([term(name, 'ls \u00b7', [])], FACTS);

  assert.equal((plan.rows[0] as LineRow).line, 'ls \u00b7');
  assert.equal(folderReport('F\u00b7', [{ kind: 'typed', name }]), `Typed 1 of 1 in "F\u00b7". Typed: ${name}.`);
});
