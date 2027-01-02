import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropVanishedSecrets, emptySecretMaps, SecretChest, storeSecretMaps } from '../secretMaps';
import { privateKeySecretKey } from '../secretKeys';
import { SlotStamps } from '../slotStamps';

/**
 * #257: the apply of a bundle stores only the values that differ, and tells the SSH agent of each private key it stored; every value is
 * read before the first one is stored (#582). Every private-key slot it DELETES is told after the delete has completed, with no read of
 * it first.
 */

function chest(): SecretChest & { reads: string[]; stored: Map<string, string> } {
  const stored = new Map<string, string>();
  const reads: string[] = [];
  return {
    reads,
    stored,
    get: (key) => (reads.push(key), Promise.resolve(stored.get(key))),
    store: (key, value) => (stored.set(key, value), Promise.resolve()),
    delete: (key) => (stored.delete(key), Promise.resolve()),
  };
}

test('P2 a private-key slot is still compared: an unchanged one is not written and not told, a changed one is both', async () => {
  const c = chest();
  c.stored.set(privateKeySecretKey('a1', 'same'), 'K1');
  c.stored.set(privateKeySecretKey('a1', 'changed'), 'K1');
  const maps = emptySecretMaps();
  maps.privateKeys = { same: 'K1', changed: 'K2', fresh: 'K3' };
  maps.passwords = { one: 'P' };
  const readBefore: number[] = [];
  const store = c.store;
  c.store = (key, value) => (readBefore.push(c.reads.length), store(key, value));
  const told: string[] = [];

  await storeSecretMaps(c, 'a1', maps, (entityId) => void told.push(entityId));

  assert.deepEqual(told.sort(), ['changed', 'fresh']);
  assert.deepEqual(readBefore, [4, 4, 4], 'nothing is read after the first store');
});

test('P3 an apply that drops private-key slots reads none of them: 25 entities, exact slot names, zero reads, every slot deleted and told', async () => {
  const c = chest();
  const ids = Array.from({ length: 25 }, (_, i) => `e${i}`);
  const slots = ids.map((id) => privateKeySecretKey('a1', id));
  slots.forEach((slot) => c.stored.set(slot, 'K'));
  const told: string[] = [];

  await dropVanishedSecrets(c, 'a1', ids, emptySecretMaps(), (entityId) => void told.push(entityId));

  assert.deepEqual(c.reads.filter((key) => slots.includes(key)), [], 'no read of any of the 25 slots');
  assert.deepEqual(slots.filter((slot) => c.stored.has(slot)), [], 'and every one of them is deleted');
  assert.deepEqual(told, ids, 'and every deletion is told, a slot that held nothing included');
});

test('P6 a read of the old value that began before a drop landed ends stale', async () => {
  const c = chest();
  const slot = privateKeySecretKey('a1', 'x');
  c.stored.set(slot, 'OLD');
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const slow = { ...c, delete: async (key: string) => (await gate, c.delete(key)) };
  const stamps = new SlotStamps();

  const dropping = dropVanishedSecrets(slow, 'a1', ['x'], emptySecretMaps(), (entityId) => stamps.note({ accountId: 'a1', entityId }));
  const stamp = stamps.of('a1', 'x'); // an Add to SSH Agent starts now: the slot still holds the old value
  assert.equal(await c.get(slot), 'OLD');
  open();
  await dropping;

  assert.notEqual(stamps.of('a1', 'x'), stamp, 'the delete moved the stamp, so the load does not serve the key it read');
});
