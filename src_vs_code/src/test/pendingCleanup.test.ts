import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CleanupPort,
  EMPTY_PENDING,
  PendingCleanup,
  finishBeforeReuse,
  isEmptyPending,
  markAccountRemoving,
  removeWithIntent,
  resumePending,
} from '../pendingCleanup';

/** A port that records the sequence, so intent-before-work can be watched rather than trusted. */
function port(initial: PendingCleanup, live: readonly string[] = [], listed: readonly string[] = []): {
  port: CleanupPort;
  order: string[];
  saved: PendingCleanup;
} {
  const state = { current: initial };
  const order: string[] = [];
  const made: CleanupPort = {
    read: () => state.current,
    write: (next) => {
      order.push(`write:${next.accounts.join(',')}|${Object.keys(next.secrets).join(',')}`);
      state.current = next;
      return Promise.resolve();
    },
    wipeAccount: (accountId) => {
      order.push(`wipe:${accountId}`);
      return Promise.resolve();
    },
    liveIds: () => live,
    isListed: (accountId) => listed.includes(accountId),
    forgetSecrets: (_a, entityId) => {
      order.push(`forget:${entityId}`);
      return Promise.resolve();
    },
  };
  return { port: made, order, get saved() { return state.current; } };
}

test('a removal records its intent BEFORE it unlists, and clears it only after the wipe', async () => {
  const p = port(EMPTY_PENDING);

  await removeWithIntent(p.port, 'a1', () => {
    p.order.push('unlist');
    return Promise.resolve();
  });

  assert.deepEqual(p.order, ['write:a1|', 'unlist', 'wipe:a1', 'write:|']);
  assert.equal(isEmptyPending(p.saved), true, 'and the record is gone once there is nothing to finish');
});

test('the resume deletes secrets ONLY for ids that really did leave the tree', async () => {
  // The trap, and the reason this is not a plain loop: interrupted BEFORE the tree was replaced,
  // those entities are still live and still hold their values. Deleting them then would be exactly
  // the data loss the whole invariant exists to prevent.
  const p = port({ accounts: [], secrets: { a1: ['gone', 'still-here'] } }, ['still-here']);

  await resumePending(p.port);

  assert.deepEqual(p.order, ['forget:gone', 'write:|'], 'the live entry keeps everything it has');
});

test('liveness is re-read per id, so an entity that arrives mid-sweep keeps its secrets', async () => {
  // There is an await between every delete and a sync apply can land in one. A liveness answer from
  // before the previous await is an answer about a tree that may no longer be the tree.
  const live: string[] = [];
  const order: string[] = [];
  const state = { current: { accounts: [], secrets: { a1: ['first', 'arrives-late'] } } as PendingCleanup };
  const p: CleanupPort = {
    read: () => state.current,
    write: (next) => {
      state.current = next;
      return Promise.resolve();
    },
    wipeAccount: () => Promise.resolve(),
    isListed: () => false,
    liveIds: () => [...live],
    forgetSecrets: (_a, entityId) => {
      order.push(entityId);
      // Between this delete and the next check, a sync apply lands the second entity.
      live.push('arrives-late');
      return Promise.resolve();
    },
  };

  await resumePending(p);

  assert.deepEqual(order, ['first'], 'the id that became live again was not touched');
});

test('re-adding an account with a pending removal FINISHES the removal first', async () => {
  // The state the round-4 guard created and the round-5 review caught: an interrupted wipe leaves
  // some entities deleted and some not, and skipping cleanup because the account is listed again
  // leaves that wreckage live. The person asked for the account back — they should get a clean
  // profile that can pull its vault, not the half-deleted remains of the deletion they ordered.
  const p = port({ accounts: ['a1'], secrets: {} });

  const finished = await finishBeforeReuse(p.port, 'a1');

  assert.equal(finished, true);
  assert.deepEqual(p.order, ['wipe:a1', 'write:|'], 'wiped, and the marker cannot outlive the re-add');
});

test('a pending removal for a DIFFERENT account is left alone by a re-add', async () => {
  const p = port({ accounts: ['a2'], secrets: {} });

  assert.equal(await finishBeforeReuse(p.port, 'a1'), false);
  assert.deepEqual(p.order, [], 'a2 is still pending, and still pending after this');
});

test('a cleanup that FAILS leaves the marker in place, so the next attempt finishes it', async () => {
  // Raised by the review as a lockout risk: if the wipe throws while re-adding, the account is not
  // listed and the person is stuck. It is not a lockout — the wipe is idempotent and the marker
  // survives — but that is only true if the marker is cleared AFTER the wipe, so it is asserted.
  const state = { current: markAccountRemoving(EMPTY_PENDING, 'a1') };
  let attempts = 0;
  const p: CleanupPort = {
    read: () => state.current,
    write: (next) => {
      state.current = next;
      return Promise.resolve();
    },
    wipeAccount: () => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new Error('the keychain is locked')) : Promise.resolve();
    },
    isListed: () => false,
    liveIds: () => [],
    forgetSecrets: () => Promise.resolve(),
  };

  await assert.rejects(() => finishBeforeReuse(p, 'a1'), /keychain is locked/);
  assert.deepEqual(state.current.accounts, ['a1'], 'the intent survives a failed attempt');

  assert.equal(await finishBeforeReuse(p, 'a1'), true, 'and the retry finishes it');
  assert.deepEqual(state.current.accounts, [], 'only then is the marker cleared');
});

test('the resume re-reads the listing between accounts, not once at the top', async () => {
  // `finishBeforeReuse` can list an account while this loop is between two wipes, and a wipe is a long
  // run of awaited deletes. A listing decided before the previous await is a listing that may no
  // longer hold — so the second account here is re-added while the first is being wiped.
  const listed = new Set<string>();
  const wiped: string[] = [];
  const state = { current: { accounts: ['a1', 'a2'], secrets: {} } as PendingCleanup };

  await resumePending({
    read: () => state.current,
    write: (next) => {
      state.current = next;
      return Promise.resolve();
    },
    wipeAccount: (accountId) => {
      wiped.push(accountId);
      listed.add('a2'); // somebody signs back into a2 while a1 is being wiped
      return Promise.resolve();
    },
    isListed: (accountId) => listed.has(accountId),
    liveIds: () => [],
    forgetSecrets: () => Promise.resolve(),
  });

  assert.deepEqual(wiped, ['a1'], 'a2 was listed again by the time its turn came, and was spared');
});

test('a removal killed BEFORE it unlisted is forgotten, not carried out later', async () => {
  // The hole the review found from the other side: the same record cannot mean two things. A marker
  // whose account is still LISTED belongs to a removal that never destroyed anything — and skipping it
  // left the marker forever, so the next upsert of that account would wipe a live profile nobody asked
  // to remove. Still listed means forget the intent.
  const state = { current: markAccountRemoving(EMPTY_PENDING, 'a1') };
  let wiped = false;
  const p: CleanupPort = {
    read: () => state.current,
    write: (next) => {
      state.current = next;
      return Promise.resolve();
    },
    wipeAccount: () => {
      wiped = true;
      return Promise.resolve();
    },
    isListed: () => true,
    liveIds: () => [],
    forgetSecrets: () => Promise.resolve(),
  };

  assert.equal(await finishBeforeReuse(p, 'a1'), false, 'nothing was finished, because nothing had begun');
  assert.equal(wiped, false, 'the live profile is untouched');
  assert.deepEqual(state.current.accounts, [], 'and the abandoned intent is gone, not left to fire later');
});

test('a removal killed between its mark and its unlist leaves the account whole', async () => {
  // The one crash point the fault-injection tests did not cover, accepted from the last round. It is
  // the cheapest of the three to reason about and the easiest to get wrong: nothing has been destroyed
  // yet, so the ONLY correct outcome is that the account survives intact and the intent is dropped.
  const state = { current: EMPTY_PENDING as PendingCleanup };
  const listed = new Set(['a1']);
  let wiped = 0;
  const p: CleanupPort = {
    read: () => state.current,
    write: (next) => {
      state.current = next;
      return Promise.resolve();
    },
    wipeAccount: () => {
      wiped += 1;
      return Promise.resolve();
    },
    isListed: (accountId) => listed.has(accountId),
    liveIds: () => [],
    forgetSecrets: () => Promise.resolve(),
  };

  // The dying window: the marker lands, and then nothing else does.
  await removeWithIntent(p, 'a1', () => Promise.reject(new Error('killed before the unlist'))).catch(
    () => undefined,
  );
  assert.deepEqual(state.current.accounts, ['a1'], 'the intent is on disk');
  assert.equal(wiped, 0, 'and not one secret was touched');

  // The next window.
  const finished = await resumePending(p);

  assert.deepEqual(finished, [], 'nothing to finish — the account is still listed and still whole');
  assert.equal(wiped, 0, 'above all, no wipe of a profile whose removal never began');
  assert.deepEqual(state.current.accounts, [], 'and the abandoned intent does not linger');
});
