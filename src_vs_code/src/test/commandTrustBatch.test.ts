import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TrustStore, isCommandTrusted } from '../commandTrust';
import { trustCommands } from '../commandTrustBatch';

/** #430: a folder of 100 sessions approves 100 lines; the store is read once and written once, not rewritten per line. */

function countingStore(initial: string[] = []): TrustStore & { writes: number; saved: string[] } {
  const state = { value: [...initial], writes: 0 };
  return {
    get writes() {
      return state.writes;
    },
    get saved() {
      return state.value;
    },
    get: () => state.value,
    update: (_key, value) => {
      state.value = value;
      state.writes += 1;
      return Promise.resolve();
    },
  };
}

const lines = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `e${i}`, line: `ssh host${i}` }));

test('a hundred approved lines are one write of the list', async () => {
  const store = countingStore();

  await trustCommands(store, lines(100));

  assert.equal(store.writes, 1);
  assert.equal(store.saved.length, 100);
});

test('every line of the batch is trusted afterwards, and only those', async () => {
  const store = countingStore();

  await trustCommands(store, lines(3));

  assert.equal(isCommandTrusted(store, 'e0', 'ssh host0'), true);
  assert.equal(isCommandTrusted(store, 'e2', 'ssh host2'), true);
  assert.equal(isCommandTrusted(store, 'e2', 'ssh host0'), false, 'the line is part of the fingerprint');
  assert.equal(isCommandTrusted(store, 'e3', 'ssh host3'), false);
});

test('lines already trusted, or repeated in the batch, are not written again', async () => {
  const store = countingStore();
  await trustCommands(store, lines(2));

  await trustCommands(store, [...lines(2), ...lines(2)]);

  assert.equal(store.writes, 1, 'nothing new, so no second write');
  assert.equal(store.saved.length, 2);
});

test('new lines are added to the ones already stored, not over them', async () => {
  const store = countingStore();
  await trustCommands(store, [{ id: 'old', line: 'ls' }]);

  await trustCommands(store, lines(2));

  assert.equal(store.writes, 2);
  assert.equal(isCommandTrusted(store, 'old', 'ls'), true);
  assert.equal(isCommandTrusted(store, 'e1', 'ssh host1'), true);
});

test('an empty batch writes nothing', async () => {
  const store = countingStore();

  await trustCommands(store, []);

  assert.equal(store.writes, 0);
});
