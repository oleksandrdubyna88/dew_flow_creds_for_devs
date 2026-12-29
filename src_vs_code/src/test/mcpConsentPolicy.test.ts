import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ASK_WINDOW_MS,
  ConsentStamp,
  ConsentStampStore,
  ConsentStamps,
  consentDue,
  STAMPS_KEY,
  stampKey,
} from '../mcpConsentPolicy';

/**
 * When an agent's use of an entry has to raise a dialog, and what this machine remembers.
 *
 * <p>Every guard here is a place where being wrong SILENCES a prompt, so each one is observed
 * rather than argued: the clock is an argument, the store is a fake, and nothing waits.</p>
 */

const NOW = 1_700_000_000_000;
const E1 = stampKey('a', 'e1');
const RUNGS = 'true,true,false,false,,false,false,';

/**
 * The `Memento` subset, keyed for real.
 *
 * <p>Keyed rather than single-valued because the code now writes two keys, and a store that ignored
 * the key would let a test assert against a record the code never wrote there — the same trap as
 * guessing a computed name. `stamps()` reads back through the constant the code uses.</p>
 *
 * <p>The counter lives in the closure rather than on the returned object, so the fake answers a
 * question without mutating itself to do it.</p>
 */
function fakeStore(initial: Record<string, unknown> = {}): ConsentStampStore & {
  writes: () => number;
  stamps: () => Record<string, ConsentStamp>;
} {
  const held = new Map<string, unknown>([[STAMPS_KEY, initial]]);
  let written = 0;
  return {
    get<T>(key: string): T | undefined {
      return held.get(key) as T | undefined;
    },
    update(key: string, value: unknown): Thenable<void> {
      written += 1;
      held.set(key, value);
      return Promise.resolve();
    },
    writes: () => written,
    stamps: () => (held.get(STAMPS_KEY) ?? {}) as Record<string, ConsentStamp>,
  };
}

test('ask-every-time asks, and never-ask never does', () => {
  assert.equal(consentDue('always', undefined, RUNGS, NOW), true);
  assert.equal(consentDue('always', { at: NOW, rungs: RUNGS }, RUNGS, NOW), true, 'a stamp cannot silence always');
  assert.equal(consentDue('never', undefined, RUNGS, NOW), false);
});

test('every-12h asks until a dialog is answered, and not again inside the window', () => {
  assert.equal(consentDue('every12h', undefined, RUNGS, NOW), true, 'no stamp, no window');
  assert.equal(consentDue('every12h', { at: NOW, rungs: RUNGS }, RUNGS, NOW), false);
  assert.equal(consentDue('every12h', { at: NOW, rungs: RUNGS }, RUNGS, NOW + ASK_WINDOW_MS - 1), false);
});

test('a stamp from the FUTURE opens no window', () => {
  // globalState is a plain file this user's own processes can write. A value ahead of now would
  // otherwise keep a credential usable unattended for as long as somebody cared to set it.
  assert.equal(consentDue('every12h', { at: NOW + 1, rungs: RUNGS }, RUNGS, NOW), true);
  assert.equal(consentDue('every12h', { at: NOW + ASK_WINDOW_MS * 10, rungs: RUNGS }, RUNGS, NOW), true);
});

test('a stamp still in the store after thirteen hours asks — expiry is arithmetic, not presence', () => {
  const store = fakeStore({ [E1]: { at: NOW - 13 * 60 * 60_000, rungs: RUNGS } });
  const stamps = new ConsentStamps(store);

  assert.equal(stamps.get(E1, NOW), undefined, 'a record that is present but expired is not an answer');
  assert.equal(consentDue('every12h', stamps.get(E1, NOW), RUNGS, NOW), true);
});

test('a stamp whose rungs differ from the ladder resolved NOW asks again', () => {
  // The dialog grants every action of the entry's kind. A rung turned on an hour after somebody
  // agreed was not in the sentence they read, so it does not ride in on their answer.
  const stamp = { at: NOW, rungs: RUNGS };
  assert.equal(consentDue('every12h', stamp, 'true,true,true,false,,false,false,', NOW), true);
  assert.equal(consentDue('every12h', stamp, RUNGS, NOW), false, 'and the unchanged ladder still does not');
});

test('the key names the account as well as the entry', () => {
  // An id is unique to a vault and a window holds several; two accounts must not share a window.
  assert.notEqual(E1, stampKey('b', 'e1'));
});

test('forgetting in one window is not undone by another window that was already open', async () => {
  // Two readers over one store, which is what two VS Code windows are. The failure this pins is
  // not an extra dialog: it is silent use AFTER an explicit revocation, and a stale in-memory map
  // would produce both halves of it — B suppressing a prompt with a forgotten stamp, and B's next
  // write restoring that stamp over the emptied store.
  const store = fakeStore();
  const windowA = new ConsentStamps(store);
  const windowB = new ConsentStamps(store);
  await windowA.remember(E1, RUNGS, NOW);
  assert.notEqual(windowB.get(E1, NOW), undefined, 'the fixture must start with something to forget');

  await windowA.forgetAll(NOW);

  assert.equal(windowB.get(E1, NOW), undefined, 'a forgotten consent still silenced the other window');
  assert.equal(consentDue('every12h', windowB.get(E1, NOW), RUNGS, NOW), true);

  // And B writing afterwards must not bring it back.
  await windowB.remember(stampKey('a', 'e2'), RUNGS, NOW);
  assert.equal(windowA.get(E1, NOW), undefined, 'a stale window resurrected a forgotten consent');
});

test('a window that was mid-write when Forget ran cannot put the stamp back', async () => {
  // The race the mark exists for, and the one clearing the map does not close: the other window's
  // READ happened before the revocation and its WRITE lands after it. Simulated by writing the map
  // that window had already composed, which is exactly what the store sees.
  const store = fakeStore();
  const stamps = new ConsentStamps(store);
  await stamps.remember(E1, RUNGS, NOW);
  const alreadyComposed = { ...store.stamps() };

  await stamps.forgetAll(NOW);
  await store.update(STAMPS_KEY, alreadyComposed);

  assert.equal(stamps.get(E1, NOW), undefined, 'a forgotten consent was resurrected');
  assert.equal(consentDue('every12h', stamps.get(E1, NOW), RUNGS, NOW), true);
});
