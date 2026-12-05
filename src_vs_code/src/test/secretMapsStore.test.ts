import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropVanishedSecrets, emptySecretMaps, SecretChest, storeSecretMaps } from '../secretMaps';
import { privateKeySecretKey, secretKey } from '../secretKeys';
import { SlotStamps } from '../slotStamps';

/**
 * #257: the apply of a bundle compares a value with the keychain only where it matters — a private-key slot, whose change the
 * SSH agent has to hear of. Every other kind is stored as it always was, with no read before the write.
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

test('P1 an apply of N password slots reads nothing from the keychain, and stores every one', async () => {
  const c = chest();
  const maps = emptySecretMaps();
  for (let i = 0; i < 25; i += 1) {
    maps.passwords[`e${i}`] = `p${i}`;
  }

  await storeSecretMaps(c, 'a1', maps, () => assert.fail('a password slot is no key slot'));

  assert.deepEqual(c.reads, [], 'no read before a write of a kind the agent does not serve');
  assert.equal(c.stored.size, 25);
  assert.equal(c.stored.get(secretKey('a1', 'e3')), 'p3');
});

test('P2 a private-key slot is still compared: an unchanged one is not written and not told, a changed one is both', async () => {
  const c = chest();
  c.stored.set(privateKeySecretKey('a1', 'same'), 'K1');
  c.stored.set(privateKeySecretKey('a1', 'changed'), 'K1');
  const maps = emptySecretMaps();
  maps.privateKeys = { same: 'K1', changed: 'K2', fresh: 'K3' };
  const told: string[] = [];

  await storeSecretMaps(c, 'a1', maps, (entityId) => void told.push(entityId));

  assert.deepEqual(told.sort(), ['changed', 'fresh']);
  assert.deepEqual(c.reads.sort(), [privateKeySecretKey('a1', 'changed'), privateKeySecretKey('a1', 'fresh'), privateKeySecretKey('a1', 'same')].sort(), 'only the three key slots were read');
});

test('P3 an apply that drops nothing anyone holds reads no private-key slot: 25 entities, zero key reads, every key slot deleted', async () => {
  const c = chest();
  const ids = Array.from({ length: 25 }, (_, i) => `e${i}`);
  const slots = ids.map((id) => privateKeySecretKey('a1', id));
  slots.forEach((slot) => c.stored.set(slot, 'K'));

  await dropVanishedSecrets(c, 'a1', ids, emptySecretMaps(), () => undefined, () => false);

  assert.deepEqual(c.reads.filter((key) => slots.includes(key)), [], 'no read of any of the 25 slots');
  assert.deepEqual(slots.filter((slot) => c.stored.has(slot)), [], 'and every one of them is deleted all the same');
});

test('P5 every deletion of a private-key slot is told AFTER it has completed, whether or not anyone held the slot', async () => {
  const c = chest();
  const ids = ['x', 'y'];
  ids.forEach((id) => c.stored.set(privateKeySecretKey('a1', id), 'K'));
  const stateWhenTold: Array<[string, boolean]> = [];

  await dropVanishedSecrets(c, 'a1', ids, emptySecretMaps(), (entityId) => void stateWhenTold.push([entityId, c.stored.has(privateKeySecretKey('a1', entityId))]), () => false);

  assert.deepEqual(stateWhenTold, [['x', false], ['y', false]], 'each told once, with the slot already gone');
});

test('P6 a read of the old value that began before a drop landed ends stale, though nobody held the slot when the apply looked', async () => {
  const c = chest();
  const slot = privateKeySecretKey('a1', 'x');
  c.stored.set(slot, 'OLD');
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const slow = { ...c, delete: async (key: string) => (await gate, c.delete(key)) };
  const stamps = new SlotStamps();

  const dropping = dropVanishedSecrets(slow, 'a1', ['x'], emptySecretMaps(), (entityId) => stamps.note({ accountId: 'a1', entityId }), () => false);
  const stamp = stamps.begin('a1', 'x'); // an Add to SSH Agent starts now: the slot still holds the old value
  assert.equal(await c.get(slot), 'OLD');
  open();
  await dropping;

  assert.notEqual(stamps.end('a1', 'x'), stamp, 'the delete moved the stamp, so the load does not serve the key it read');
});

test('P4 a slot someone holds is read and, when it held a key, told; one that held nothing is not told', async () => {
  const c = chest();
  c.stored.set(privateKeySecretKey('a1', 'held'), 'K');
  const told: string[] = [];

  await dropVanishedSecrets(c, 'a1', ['held', 'empty'], emptySecretMaps(), (entityId) => void told.push(entityId), () => true);

  assert.deepEqual(told, ['held']);
  assert.equal(c.stored.has(privateKeySecretKey('a1', 'held')), false);
});
