import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { stored } from '../storedSecret';
import { realPrivateKey } from './sshAgentWorld';
import { ACCOUNT, rig, signs } from './unloadRig';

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
