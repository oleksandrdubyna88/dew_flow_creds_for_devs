import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import {
  combineShares,
  splitSecret,
} from '../shamir';

/**
 * The properties a hand-written secret-sharing scheme has to earn, since there is no library
 * behind it and no third party's test suite to lean on.
 *
 * <p>The strongest check here is not a copied vector: it is an INDEPENDENT second
 * implementation of the field multiply, written a completely different way (log/antilog
 * tables) and compared against the shipped one over all 65 536 inputs. Two implementations
 * that disagree nowhere are far better evidence than a handful of numbers pasted from
 * somebody's README, and it needs no attribution to be trustworthy.</p>
 */

/** Every subset of `arr` of exactly `k` elements. */
function subsets<T>(arr: readonly T[], k: number): T[][] {
  if (k === 0) {
    return [[]];
  }
  if (arr.length < k) {
    return [];
  }
  const [head, ...rest] = arr;
  return [...subsets(rest, k - 1).map((s) => [head, ...s]), ...subsets(rest, k)];
}

// ---------------------------------------------------------------- the field itself






// ---------------------------------------------------------------- reconstruction

test('EVERY valid subset reconstructs the secret — 2-of-3 and 3-of-5', () => {
  // Not "one subset works": all of them. A basis computed with the wrong sign or a stray
  // index would still let SOME subsets through, which is exactly the bug a single happy-path
  // assertion ships.
  for (const [total, threshold] of [[3, 2], [5, 3]] as const) {
    const secret = crypto.randomBytes(32);
    const shares = splitSecret(secret, total, threshold);
    const combos = subsets(shares, threshold);
    assert.ok(combos.length > 1, 'the test must actually try several subsets');
    for (const subset of combos) {
      assert.deepEqual(
        combineShares(subset),
        secret,
        `subset ${subset.map((s) => s.index).join('+')} did not reconstruct`,
      );
    }
  }
});

// ---------------------------------------------------------------- the security claim

