import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { stored } from '../storedSecret';
import { realPrivateKey } from './sshAgentWorld';
import { ACCOUNT, marked, rig, serveUnderPin, signs, slotOf, windowOpen } from './unloadRig';

/**
 * #257, security review S1: a sync that did not change a key must not touch it. The apply used to rewrite every slot and
 * say "the whole profile changed", so every sync re-read every served key through the automatic opener — which refuses a
 * PIN-protected key — and let it go, with its mark. Now the apply stores only the values that differ and names each
 * private-key slot it really wrote.
 */

test('S1 a sync that did not change a key leaves it served — a PIN-protected one too — and names only the slots it wrote', async () => {
  const r = await rig();
  await serveUnderPin(r, 'k'); // the automatic opener would refuse it, so any re-read would let it go
  await r.add('other');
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

test('S1c an apply over 20 other entries reads no private-key slot of them, and still unloads a served key it drops', async () => {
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

test('S1d an apply that replaces the key with one in the clear AND puts the entry under a PIN never serves it without the PIN', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const bundle = await r.storage.exportBundle(ACCOUNT);

  await r.storage.importBundle(ACCOUNT, {
    ...bundle,
    nodes: bundle.nodes.map((n) => (n.id === 'k' && n.details !== undefined ? { ...n, details: { ...n.details, pinProtected: true } } : n)),
    privateKeys: { ...bundle.privateKeys, k: realPrivateKey() }, // K2, in the clear, under an entry that now claims a PIN
  });
  await r.settled();

  assert.equal(r.storage.getNode(ACCOUNT, 'k')?.details?.pinProtected, true, 'the apply really protected the entry');
  assert.equal(signs(old), false, 'K1 was revoked when its slot was written');
  assert.equal(r.agent.isLoaded('k'), false, 'K2 is not served: the entry now asks for its PIN, and an automatic read never asks');
  assert.deepEqual(r.w.dialogs, [], 'nothing prompted');
  assert.match(r.w.logs.join('\n'), /protected with its own PIN/, 'the reason is the PIN, read with the entry as the apply left it');
});

test('S1f ANOTHER window writes a key in the clear and then puts the entry under a PIN: this window lets the key go at its next tree event', async () => {
  // The apply's begins/ended brackets are this window's own; the other window's apply reaches this one as the keychain word
  // of the slot, read here with the tree as this window still has it, and later as a tree change found by the sync poll.
  const r = await rig();
  await r.serve('k');
  const elsewhere = r.otherWindow();
  r.storage.changeToken(ACCOUNT); // this window's poll has seen the tree as it is

  await elsewhere.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // K2, in the clear; only the keychain word comes here
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), true, 'the gap: read with the details this window had, before the PIN arrived');

  await elsewhere.updateDetailsFields(ACCOUNT, 'k', { pinProtected: true });
  r.storage.changeToken(ACCOUNT); // the next sync poll: a tree change only
  await r.settled();

  assert.equal(r.storage.getNode(ACCOUNT, 'k')?.details?.pinProtected, true, 'this window now sees the entry under a PIN');
  assert.equal(r.agent.isLoaded('k'), false, 'K2 does not stay served once the entry asks for its PIN');
  assert.deepEqual(r.w.dialogs, [], 'nothing prompted');
  assert.match(r.w.logs.join('\n'), /protected with its own PIN/, 'let go for its PIN, read with the details as they now are');
});

test('S1e an apply that ends with an unchanged key re-reads nothing: the key keeps its object and its window', async () => {
  const r = await rig();
  await r.serve('k');
  await r.openWindow('k');
  const old = r.served('k');
  const bundle = await r.storage.exportBundle(ACCOUNT);
  r.keychain.reads.length = 0;

  await r.storage.importBundle(ACCOUNT, { ...bundle, nodes: bundle.nodes.map((n) => (n.id === 'k' ? { ...n, name: 'renamed' } : n)) });
  await r.settled();

  assert.equal(r.served('k'), old, 'the very object');
  assert.equal(windowOpen(r, 'k'), true, 'and its window');
  assert.equal(r.keychain.reads.filter((key) => key === slotOf('k')).length, 1, 'the apply\'s own compare read the slot, and nothing read it again');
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
