import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMPTY_PICKS,
  ListedFact,
  PairKey,
  Picks,
  afterRun,
  openState,
  pairOf,
  searchKeyOf,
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




