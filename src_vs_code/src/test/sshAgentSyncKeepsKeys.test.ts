import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { realPrivateKey } from './sshAgentWorld';
import { ACCOUNT, marked, rig, signs, slotOf, windowOpen } from './unloadRig';

/**
 * #257, security review S1: a sync that did not change a key must not touch it. The apply used to rewrite every slot and
 * say "the whole profile changed", so every sync re-read every served key through the automatic opener — which refuses a
 * PIN-protected key — and let it go, with its mark. Now the apply stores only the values that differ and names each
 * private-key slot it really wrote.
 */

test('S1 a sync that did not change a key leaves it served — a PIN-protected one too — and names only the slots it wrote', async () => {
  const r = await rig();
  await r.serve('k');
  await r.add('other');
  await r.storage.updateDetailsFields(ACCOUNT, 'k', { pinProtected: true }); // served after a PIN: the automatic opener would refuse it
  await r.openWindow('k');
  const old = r.served('k');
  const named: string[] = [];
  r.watch((change) => change.entityId !== undefined && named.push(change.entityId));

  const bundle = await r.storage.exportBundle(ACCOUNT);
  await r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: { ...bundle.privateKeys, other: realPrivateKey() } });
  await r.settled();

  assert.equal(r.served('k'), old, 'the very object is still served');
  assert.equal(signs(old), true);
  assert.equal(windowOpen(r, 'k'), true, 'and its window');
  assert.equal(marked(r, 'k'), true, 'and its mark');
  assert.deepEqual(named, ['other'], 'the apply named the one slot it wrote, and no other');
});

test('S1c an apply over password-only entries reads no private-key slot of them, and still unloads a served key it drops', async () => {
  const r = await rig();
  await r.serve('k');
  const ids = Array.from({ length: 20 }, (_, i) => `pw${i}`);
  for (const id of ids) {
    await r.storage.addNode(ACCOUNT, { id, name: id, type: 'entity', parentId: null, details: { id, name: id, kind: 'credential', isSshEnabled: false } });
  }
  const bundle = await r.storage.exportBundle(ACCOUNT);
  const { k: _dropped, ...others } = bundle.privateKeys ?? {};
  r.keychain.reads.length = 0;

  await r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: others });
  await r.settled();

  assert.deepEqual(r.keychain.reads.filter((key) => ids.some((id) => key === slotOf(id))), [], 'no read of a slot nobody holds');
  assert.equal(r.agent.isLoaded('k'), false, 'the slot somebody holds was read, and its drop was told');
});

test('S1 a sync that drops a key from an entry that stays unloads it', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const bundle = await r.storage.exportBundle(ACCOUNT);
  const { k: _dropped, ...others } = bundle.privateKeys ?? {};

  await r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: others });
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
});
