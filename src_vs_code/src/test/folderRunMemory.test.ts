import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMPTY_PICKS,
  ListedFact,
  MAX_PAIRS,
  MAX_REMEMBERED_ROWS,
  PICKS_KEY,
  PairKey,
  Picks,
  PicksStore,
  afterRun,
  openState,
  pairOf,
  parsePicks,
  pruned,
  searchKeyOf,
  writePicks,
} from '../folderRunMemory';
import { searchTerms } from '../treeSearch';

/**
 * What the folder run picker remembers per (account, folder, search) on this computer (#463, S2: D8, D9, D10, the growth budget).
 */

const key = (query = '', f = 'f1', a = 'a1'): PairKey => ({ a, f, s: searchKeyOf(searchTerms(query)) });
const row = (id: string, approved = true, canRun = true): ListedFact => ({ id, canRun, approved });

/** The picks after one open and one Run with `ticked`: showing the page writes nothing, Run is the one write. */
function ranWith(listed: readonly ListedFact[], ticked: readonly string[], k = key(), picks: Picks = EMPTY_PICKS): Picks {
  return afterRun(picks, k, listed, new Set(ticked));
}

test('the_first_open_of_a_pair_ticks_nothing_and_marks_nothing_new', () => {
  assert.deepEqual(openState(pairOf(EMPTY_PICKS, key()), [row('a'), row('b')]), [
    { ticked: false, isNew: false },
    { ticked: false, isNew: false },
  ]);
});

test('a_kept_row_keeps_its_tick_a_new_row_is_green_and_unticked_and_a_gone_row_drops', () => {
  const picks = ranWith([row('a'), row('b'), row('gone')], ['a', 'gone']);
  const state = openState(pairOf(picks, key()), [row('a'), row('b'), row('new')]);
  assert.deepEqual(state, [
    { ticked: true, isNew: false },
    { ticked: false, isNew: false },
    { ticked: false, isNew: true },
  ]);
  const ran = afterRun(picks, key(), [row('a'), row('b'), row('new')], new Set(['a']));
  assert.deepEqual(pairOf(ran, key())?.rows, { a: 1, b: 0, new: 0 }, 'the gone row drops at the next Run');
});

test('a_new_row_is_green_until_a_run_and_plain_after_it', () => {
  const picks = ranWith([row('a')], ['a']);
  // Opening and cancelling writes nothing: the memory is still `picks`, and `n` is still new.
  assert.equal(openState(pairOf(picks, key()), [row('a'), row('n')])[1].isNew, true);
  const ran = afterRun(picks, key(), [row('a'), row('n')], new Set(['a']));
  assert.equal(openState(pairOf(ran, key()), [row('a'), row('n')])[1].isNew, false);
});

test('a_remembered_tick_is_not_restored_while_the_line_is_not_approved_and_is_restored_once_it_is', () => {
  const picks = ranWith([row('a')], ['a']);
  assert.equal(openState(pairOf(picks, key()), [row('a', false)])[0].ticked, false);
  assert.equal(openState(pairOf(picks, key()), [row('a', true)])[0].ticked, true);
});

/** The default pair's rows. */
const rowsOf = (picks: Picks): Readonly<Record<string, 0 | 1>> | undefined => pairOf(picks, key())?.rows;

// The CodeRabbit review of #469: an unapproved line is shown unticked; a Run of other rows must not forget its tick.
test('a_runnable_row_shown_unticked_because_its_line_is_not_approved_keeps_its_tick_through_a_run_unless_ticked_on_the_page', () => {
  const picks = ranWith([row('a'), row('b')], ['a', 'b'], key());
  const others = afterRun(picks, key(), [row('a'), row('b', false)], new Set(['a']));
  assert.deepEqual(rowsOf(others), { a: 1, b: 1 }, 'b was not touched: its tick waits for the approval');
  assert.equal(openState(pairOf(others, key()), [row('a'), row('b', true)])[1].ticked, true, 'and comes back once b is approved');
  const forgotten = afterRun(EMPTY_PICKS, key(), [row('b', false)], new Set());
  assert.deepEqual(rowsOf(forgotten), { b: 0 }, 'with no remembered tick it starts unticked');
  const ticked = afterRun(picks, key(), [row('a'), row('b', false)], new Set(['a', 'b']));
  assert.deepEqual(rowsOf(ticked), { a: 1, b: 1 }, 'ticked on the page');
  const approvedUnticked = afterRun(picks, key(), [row('a'), row('b')], new Set(['a']));
  assert.deepEqual(rowsOf(approvedUnticked), { a: 1, b: 0 }, 'an approved row shown ticked and unticked by the person is 0');
});

test('a_listed_row_that_cannot_run_keeps_its_remembered_tick_through_a_run', () => {
  const picks = ranWith([row('a'), row('b')], ['a', 'b']);
  const again = ranWith([row('a'), row('b', true, false)], ['a'], key(), picks);
  assert.deepEqual(pairOf(again, key())?.rows, { a: 1, b: 1 });
  assert.equal(openState(pairOf(again, key()), [row('a'), row('b', true, false)])[1].ticked, false, 'a row that cannot run is never shown ticked');
});


test('no_search_and_a_search_are_two_pairs_and_case_or_spacing_alone_is_one_pair', () => {
  assert.notDeepEqual(key(''), key('prod'));
  assert.deepEqual(key('Prod  API'), key(' prod api '));
  assert.equal(key('   ').s, '', 'white space only is no search');
  const picks = ranWith([row('a')], ['a'], key('Prod  API'));
  assert.equal(pairOf(picks, key('prod api'))?.rows.a, 1);
  assert.equal(pairOf(picks, key('')), undefined);
});

test('one_folder_id_in_two_accounts_is_two_pairs', () => {
  const picks = ranWith([row('a')], ['a'], key('', 'f1', 'a1'));
  assert.equal(pairOf(picks, key('', 'f1', 'a1'))?.rows.a, 1, 'the pair that was written is found');
  assert.equal(pairOf(picks, key('', 'f1', 'a2')), undefined);
});

test('the_stored_value_holds_ids_and_one_hash_and_no_search_text', () => {
  const sentinel = 'zq-sentinel-search-7731';
  const json = JSON.stringify(ranWith([row('a')], ['a'], key(sentinel)));
  assert.ok(!json.includes(sentinel), json);
  assert.ok(json.includes(searchKeyOf([sentinel])), 'the hash is what is kept');
  assert.notEqual(searchKeyOf([sentinel]), '');
});

const live = (accounts: readonly string[] = ['a1'], folders?: readonly string[]) => ({
  accounts: new Set(accounts),
  folderExists: (id: string) => folders === undefined || folders.includes(id),
});

test('past_two_hundred_pairs_or_five_thousand_rows_the_oldest_pairs_go_and_the_written_pair_stays', () => {
  let picks: Picks = EMPTY_PICKS;
  for (let i = 0; i < MAX_PAIRS + 3; i += 1) {
    picks = pruned(ranWith([row('a')], ['a'], key('', `f${i}`), picks), key('', `f${i}`), live());
  }
  assert.equal(picks.pairs.length, MAX_PAIRS);
  assert.equal(picks.pairs[0].f, 'f3', 'the three oldest went');
  assert.equal(picks.pairs.at(-1)?.f, `f${MAX_PAIRS + 2}`);

  const wide = Array.from({ length: MAX_REMEMBERED_ROWS - 10 }, (_v, i) => row(`r${i}`));
  const big = pruned(ranWith(wide, []), key(), live());
  const next = pruned(ranWith([row('x'), ...wide.slice(0, 20)], [], key('', 'f2'), big), key('', 'f2'), live());
  assert.deepEqual(next.pairs.map((p) => p.f), ['f2'], 'the oldest pair went to keep the rows under the bound');

  const alone = Array.from({ length: MAX_REMEMBERED_ROWS + 1 }, (_v, i) => row(`r${i}`));
  assert.deepEqual(pruned(ranWith(alone, []), key(), live()).pairs.map((p) => p.f), ['f1'], 'the written pair is never dropped');
});

test('pairs_of_an_account_that_is_no_longer_listed_go_at_the_next_write', () => {
  const picks = ranWith([row('a')], ['a'], key('', 'f1', 'gone'));
  const next = pruned(ranWith([row('b')], ['b'], key('', 'f2', 'a1'), picks), key('', 'f2', 'a1'), live(['a1']));
  assert.deepEqual(next.pairs.map((p) => p.a), ['a1']);
});

test('pairs_of_a_folder_that_no_longer_exists_go_at_the_next_write_of_that_account', () => {
  let picks = ranWith([row('a')], ['a'], key('', 'deleted', 'a1'));
  picks = ranWith([row('a')], ['a'], key('', 'other-account-folder', 'a2'), picks);
  const next = pruned(ranWith([row('b')], ['b'], key('', 'f2', 'a1'), picks), key('', 'f2', 'a1'), live(['a1', 'a2'], ['f2']));
  assert.deepEqual(next.pairs.map((p) => p.f), ['other-account-folder', 'f2'], "another account's folders are not judged by this account's tree");
});

test('a_stored_value_of_a_wrong_shape_is_an_empty_memory', () => {
  const good = { v: 1, pairs: [{ a: 'a1', f: 'f1', s: '', rows: { x: 1 } }] };
  assert.equal(parsePicks(good).pairs.length, 1, 'the good shape is read: the table below is about its breakages');
  const bad: readonly unknown[] = [
    null,
    undefined,
    'text',
    [],
    { v: 2, pairs: [] },
    { v: 1, pairs: {} },
    { v: 1, pairs: [{ a: 'a1', f: 'f1', rows: {} }] },
    { v: 1, pairs: [{ a: 'a1', f: 'f1', s: '', rows: { x: 2 } }] },
    { v: 1, pairs: [{ a: 'a1', f: 'f1', s: '', rows: { x: '1' } }] },
    { v: 1, pairs: [{ a: 1, f: 'f1', s: '', rows: {} }] },
    { v: 1, pairs: [null] },
  ];
  for (const raw of bad) {
    assert.deepEqual(parsePicks(raw), EMPTY_PICKS, JSON.stringify(raw) ?? 'undefined');
  }
});

function memoryStore(initial?: unknown): PicksStore & { writes: unknown[] } {
  let value = initial;
  const writes: unknown[] = [];
  return {
    writes,
    get: () => value,
    update: (_k, v) => {
      writes.push(v);
      value = v;
      return Promise.resolve();
    },
  };
}

test('nothing_is_written_when_nothing_changed', async () => {
  const picks = ranWith([row('a')], ['a']);
  const store = memoryStore(picks);
  assert.equal(await writePicks(store, picks, afterRun(picks, key(), [row('a')], new Set(['a']))), false);
  assert.equal(store.writes.length, 0);
  const more = afterRun(picks, key(), [row('a'), row('b')], new Set(['a']));
  assert.equal(await writePicks(store, picks, more), true);
  assert.equal(store.writes.length, 1);
  assert.deepEqual(parsePicks(store.get(PICKS_KEY)), more);
});

/** The ticks of the default pair, in stored order. */
const ticksOf = (picks: Picks): unknown[] => Object.values(pairOf(picks, key())?.rows ?? {});

test('an_id_that_names_an_object_property_is_read_as_an_id_only', () => {
  // L6 of the security review: ids arrive by sync; `rows[id]` on a plain object finds `constructor` on its prototype.
  const ids = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];
  const k = key();
  // Not approved, so the remembered tick is read: a new id starts unticked, never as a function.
  const listed = afterRun(ranWith([row('a')], ['a'], k), k, ids.map((id) => row(id, false)), new Set());
  assert.deepEqual(ticksOf(listed), [0, 0, 0, 0], 'a new id starts unticked, never as a function');
  assert.deepEqual(openState(pairOf(ranWith([row('a')], ['a'], k), k), ids.map((id) => row(id))), ids.map(() => ({ ticked: false, isNew: true })));
  const ran = afterRun(EMPTY_PICKS, k, ids.map((id) => row(id, true, false)), new Set());
  assert.deepEqual(ticksOf(ran), [0, 0, 0, 0], 'a row with no checkbox keeps 0, not a prototype member');
  assert.equal(JSON.stringify(parsePicks(JSON.parse(JSON.stringify(ran)))), JSON.stringify(ran), 'it survives the store');
});
