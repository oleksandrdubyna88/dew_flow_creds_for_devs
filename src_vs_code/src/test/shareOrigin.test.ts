import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordOrigin, resolveOrigin } from '../shareOrigin';

/**
 * Which local entry a re-shared item is an update OF.
 *
 * The problem this solves: accepting a share always minted a fresh local id, so a
 * colleague who re-sent the same credential six months later gave you a second copy next
 * to the first, with nothing saying which was current.
 *
 * The problem it must NOT create: letting the sender name a local id would let them
 * address — and silently overwrite — an entry of yours they never sent. So the map is
 * ours, keyed by the pair (who sent it, what they called it), and a sender who never sent
 * you a thing can never match one.
 */

const empty: Record<string, string> = {};

test('a different sender with the same id of their own matches nothing', () => {
  const map = recordOrigin(empty, 'alice@corp', 'e1', 'local-1');

  assert.equal(resolveOrigin(map, 'bob@corp', 'e1', () => true), undefined);
});
