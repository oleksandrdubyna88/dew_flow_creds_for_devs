import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { stored } from '../storedSecret';
import { assertNoKeyMaterialLogged, realPrivateKey } from './sshAgentWorld';
import { ACCOUNT, fingerprintOf, marked, rig, serveUnderPin, servedFingerprint, signs, slotOf, startUpSweep, windowOpen } from './unloadRig';

/**
 * #257: a key whose entry is deleted, trashed or given another key leaves the SSH agent, and a replacement is read again
 * as a NEW generation. The REAL storage and the REAL manager, joined by `wireSshAgent` as the extension joins them, so
 * every test drives a road a person or a door really takes (`research/module_extension.md`, the SSH agent table).
 *
 * <p>"Signs nothing" always means the key OBJECT the server held before the write: a holder that kept the object (a
 * prompt open meanwhile) must not be able to sign with it, whatever happens to the entry.</p>
 */

test('U1 deleting a served key entry unloads it: its object signs nothing, and the agent stops with the last key', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  assert.equal(signs(old), true, 'the rig serves a key that signs');

  await r.storage.deleteNodeRecursive(ACCOUNT, 'k');

  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false, 'the old object kept by a holder signs nothing');
  assert.equal(r.w.env.SSH_AUTH_SOCK, undefined, 'the last key went, so the agent stopped');
});

test('U2 a folder deleted with its children unloads the keys inside it, and only those', async () => {
  const r = await rig();
  await r.storage.addNode(ACCOUNT, { id: 'f', name: 'f', type: 'folder', parentId: null });
  await r.serve('inside');
  await r.serve('outside');
  await r.storage.updateNodeFields(ACCOUNT, 'inside', { parentId: 'f' });

  await r.storage.deleteNodeRecursive(ACCOUNT, 'f');

  assert.equal(r.agent.isLoaded('inside'), false);
  assert.equal(r.agent.isLoaded('outside'), true, 'a sibling outside the folder is served still');
});

test('U3 moving to the Trash unloads and clears the mark; Restore re-serves nothing; a trashed marked entry is not loaded at start', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');

  await r.storage.moveToTrash(ACCOUNT, 'k');
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
  assert.equal(marked(r, 'k'), undefined, 'the same as Remove from SSH Agent: the mark goes with the key');
  await r.storage.restoreFromTrash(ACCOUNT, 'k');
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), false, 'restoring is the person\'s move; serving again is a click');
  await r.storage.moveToTrash(ACCOUNT, 'k');
  await r.settled();
  await r.storage.updateDetailsFields(ACCOUNT, 'k', { sshAgent: true }); // another machine trashed it with the mark on, and it synced here
  assert.deepEqual(await startUpSweep(r), { served: 0, slotReads: [] }, 'the start-up sweep skips the Trash: it does not even read the key');
  assert.equal(r.agent.isLoaded('k'), false);
});

test('U4 pasting another key serves the NEW key as a new generation with no window, and the old object signs nothing', async () => {
  const r = await rig();
  await r.serve('k');
  await r.openWindow('k');
  assert.equal(windowOpen(r, 'k'), true, 'the guard that a window was open');
  const old = r.served('k');

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  await r.settled();

  const now = r.served('k');
  assert.ok(now !== undefined && now !== old, 'a new object is served');
  assert.notEqual(now.fingerprint, old?.fingerprint, 'it is the other key');
  assert.equal(signs(old), false);
  assert.equal(signs(now), true);
  assert.equal(windowOpen(r, 'k'), false, 'the allow window of the old key did not carry over');
  assert.match(r.w.infos.join('\n'), /was replaced in the SSH agent/);
});

test('U5 saving the same key again serves a new object with NO window, even for the same fingerprint, and says the window ended', async () => {
  const r = await rig();
  const pem = realPrivateKey();
  await r.serve('k', pem);
  await r.openWindow('k');
  const old = r.served('k');

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(pem));
  await r.settled();

  const now = r.served('k');
  assert.ok(now !== undefined && now !== old);
  assert.equal(now.fingerprint, old?.fingerprint);
  assert.equal(signs(old), false, 'the old object is revoked even for identical bytes');
  assert.equal(signs(now), true);
  assert.equal(windowOpen(r, 'k'), false, 'a replaced key is a new generation: it inherits no window, however alike the bytes');
  assert.match(r.w.infos.join('\n'), /allow window ended/);
});

test('U5b saving the same key again when no window was open says nothing', async () => {
  const r = await rig();
  const pem = realPrivateKey();
  await r.serve('k', pem);

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(pem));
  await r.settled();

  assert.equal(signs(r.served('k')), true);
  assert.deepEqual(r.w.infos, [], 'the same key with nothing to end is not news');
});

test('U6 clearing the key unloads it, clears the mark and says why', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');

  await r.storage.deletePrivateKey(ACCOUNT, 'k');
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
  assert.equal(marked(r, 'k'), undefined);
  assert.match(r.w.infos.join('\n'), /no longer served by the SSH agent/);
  assert.match(r.w.logs.join('\n'), /no private key stored/);
});

test('U7 text that is not a key unloads the key, and no key text is logged', async () => {
  const r = await rig();
  await r.serve('k');

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored('this is not a key'));
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.match(r.w.logs.join('\n'), /cannot be served/);
  assert.equal(r.w.logs.some((line) => line.includes('this is not a key')), false, 'the stored value itself never reaches the log, key or not');
  assertNoKeyMaterialLogged();
});

test('U8 a key written under an entry PIN is let go without a prompt', async () => {
  const r = await rig();
  await serveUnderPin(r, 'k'); // its mark is a tree write of an entry the key was loaded under its PIN
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), true, 'a tree change of the entry is not a write of the key');

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.match(r.w.logs.join('\n'), /protected with its own PIN/);
  assert.deepEqual(r.w.dialogs, [], 'an automatic path never prompts');
  const notice = r.w.infos.join('\n');
  assert.match(notice, /needs its PIN/, 'the person is told the key is fine and needs its PIN');
  assert.match(notice, /Add to SSH Agent/, 'and where to give it');
  assert.doesNotMatch(notice, /Fix the key/, 'a PIN-protected key is not broken');
});

test('U9 a rename, a field, a move or the mark itself changes nothing: same object, same window, no key read', async () => {
  const r = await rig();
  await r.storage.addNode(ACCOUNT, { id: 'f', name: 'f', type: 'folder', parentId: null });
  await r.serve('k');
  await r.openWindow('k');
  const old = r.served('k');
  const reads = r.keychain.reads.length;

  await r.storage.updateNodeFields(ACCOUNT, 'k', { name: 'renamed' });
  await r.storage.updateDetailsFields(ACCOUNT, 'k', { host: 'h.example' } as never);
  await r.storage.updateNodeFields(ACCOUNT, 'k', { parentId: 'f' });
  await r.storage.updateDetailsFields(ACCOUNT, 'k', { sshAgent: true });
  await r.settled();

  assert.equal(r.served('k'), old, 'the very object still served');
  assert.equal(signs(old), true);
  assert.equal(windowOpen(r, 'k'), true);
  assert.equal(r.keychain.reads.length, reads, 'no secret was read');
});

test('U10 a sync that deletes the entry unloads it; one that swaps the key replaces it; one that touches only another entry keeps the key and its window', async () => {
  const r = await rig();
  await r.serve('k');
  await r.add('other');
  await r.openWindow('k');
  const fingerprint = r.served('k')?.fingerprint;

  const unrelated = await r.storage.exportBundle(ACCOUNT);
  await r.storage.importBundle(ACCOUNT, { ...unrelated, nodes: unrelated.nodes.map((n) => (n.id === 'other' ? { ...n, name: 'changed' } : n)) });
  await r.settled();
  assert.equal(r.served('k')?.fingerprint, fingerprint, 'still the same key');
  assert.equal(windowOpen(r, 'k'), true, 'and its window');

  const swapped = await r.storage.exportBundle(ACCOUNT);
  const pulled = realPrivateKey();
  await r.storage.importBundle(ACCOUNT, { ...swapped, privateKeys: { ...swapped.privateKeys, k: pulled } });
  await r.settled();
  assert.equal(servedFingerprint(r, 'k'), fingerprintOf(pulled), 'the pulled key is the one served');
  assert.notEqual(fingerprintOf(pulled), fingerprint);
  assert.equal(windowOpen(r, 'k'), false);

  const without = await r.storage.exportBundle(ACCOUNT);
  await r.storage.applySnapshot(ACCOUNT, { ...without, nodes: without.nodes.filter((n) => n.id !== 'k') });
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), false, 'the entry the sync deleted is not served');
});

test('U11 restoring a backup that lacks the entry unloads it', async () => {
  const r = await rig();
  await r.serve('k');
  const backup = await r.storage.exportBundle(ACCOUNT);

  await r.storage.importBundle(ACCOUNT, { ...backup, nodes: [] });

  assert.equal(r.agent.isLoaded('k'), false);
});

test('U12 removing an account unloads its keys and leaves another account\'s key served', async () => {
  const r = await rig();
  await r.serve('k1');
  await r.storage.upsertAccount({ accountId: 'a2', email: 'two@example.com', provider: 'google' });
  await r.storage.addNode('a2', { id: 'k2', name: 'k2', type: 'entity', parentId: null, details: { id: 'k2', name: 'k2', kind: 'sshkey', isSshEnabled: false } as never });
  await r.storage.setPrivateKey('a2', 'k2', stored(realPrivateKey()));
  const second = r.storage.getNode('a2', 'k2')?.details;
  assert.equal((await r.agent.load('a2', second as never)).ok, true);

  await r.storage.removeAccount(ACCOUNT);
  await r.settled();

  assert.equal(r.agent.isLoaded('k1'), false);
  assert.equal(r.agent.isLoaded('k2'), true);
});

test('U13 another window deleting or changing the key is heard through the keychain event, and an unrelated slot is not', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');

  r.keychain.foreignWrite(slotOf('someone-else'));
  await r.settled();
  assert.equal(r.served('k'), old, 'a slot of another entry changes nothing');

  r.keychain.set(slotOf('k'), undefined);
  r.keychain.foreignWrite(slotOf('k'));
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
});

test('U14 a load that read the key while the entry was deleted serves nothing', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  await r.storage.deleteNodeRecursive(ACCOUNT, 'k');
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(r.agent.isLoaded('k'), false);
});

test('F0 while the new key is read, the old one signs nothing and no key answers a request; the replacement is served after', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const held = r.keychain.hold(slotOf('k'));

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  await held.reached; // the reconciliation is reading the stored key, held

  assert.equal(signs(old), false, 'the old key signs nothing during the read');
  assert.equal(r.served('k'), undefined, 'and is not offered by the agent');
  assert.equal(await r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' }), false, 'a request in the gap is refused');
  assert.deepEqual(r.w.dialogs, [], 'without a prompt for a key that is not served');
  held.release();
  await r.settled();
  assert.equal(signs(r.served('k')), true, 'the replacement is served once it is read');
});

test('F1 a load that read key A while the slot became B does not serve A', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached; // it read A
  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // the slot is B
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(result.ok ? undefined : result.changed, true, 'the refusal says the read was stale');
  assert.equal(r.agent.isLoaded('k'), false, 'A was never served');
});

test('F3 a read that fails lets that key go, and the next event still runs', async () => {
  const r = await rig();
  await r.serve('bad');
  await r.serve('good');
  r.keychain.failNext(slotOf('bad'));

  await r.storage.setPrivateKey(ACCOUNT, 'bad', stored(realPrivateKey()));
  await r.settled();

  assert.equal(r.agent.isLoaded('bad'), false, 'a key whose stored value cannot be verified is not served');
  assert.equal(marked(r, 'bad'), undefined);
  assert.match(r.w.logs.join('\n'), /could not be verified/);
  const before = r.served('good')?.fingerprint;
  await r.storage.setPrivateKey(ACCOUNT, 'good', stored(realPrivateKey()));
  await r.settled();
  assert.ok(r.served('good') !== undefined && r.served('good')?.fingerprint !== before, 'the chain was not broken: the later event replaced the key');
});

test('U15 a listener that throws, and comes BEFORE the agent\'s, fails neither the write nor the unload — and its fault is reported', async () => {
  const faults: unknown[] = [];
  const r = await rig({
    beforeWiring: (storage) =>
      void storage.onDidChangeProfile(
        () => {
          throw new Error('a subscriber\'s fault');
        },
        (error) => faults.push(error),
      ),
  });
  await r.serve('k');
  faults.length = 0;

  await assert.doesNotReject(() => r.storage.deleteNodeRecursive(ACCOUNT, 'k'));

  assert.equal(r.agent.isLoaded('k'), false, 'the subscriber after the thrower still heard of the delete');
  assert.ok(faults.length > 0, 'the failure was reported, not swallowed');
  assert.match(String(faults[0]), /a subscriber's fault/);
});


test('U16 the agent hears the storage through the wiring: disposing that link leaves the key served', async () => {
  const r = await rig();
  await r.serve('k');
  r.context.subscriptions[r.context.subscriptions.length - 1].dispose();

  await r.storage.deleteNodeRecursive(ACCOUNT, 'k');

  assert.equal(r.agent.isLoaded('k'), true, 'the guard that the link is what unloads — without it the old bug is back');
});

test('U17 the storage names what a write touched: the key slot of one entry (an apply names each one it wrote), the keychain\'s own word, or only the tree', async () => {
  const r = await rig();
  await r.add('k');
  const seen: string[] = [];
  r.watch((c) => seen.push(`${c.entityId ?? ''}|${c.whole === true ? 'whole' : ''}|${c.secretKey ?? ''}`));

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  await r.storage.updateNodeFields(ACCOUNT, 'k', { name: 'n' });
  const bundle = await r.storage.exportBundle(ACCOUNT);
  await r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: { ...bundle.privateKeys, k: realPrivateKey() } });
  r.keychain.foreignWrite('x:sshPrivateKey');

  assert.equal(seen.filter((line) => line === 'k||').length, 2, `the slot write and the apply that changed it name the entry: ${seen.join(' ; ')}`);
  assert.ok(seen.includes('||'), 'a tree write names nothing');
  assert.ok(!seen.includes('|whole|'), 'an apply names the slots it wrote, never the whole profile');
  assert.ok(seen.includes('||x:sshPrivateKey'), 'a foreign keychain write names its key');
});

test('U18 an event that cannot be decided lets the account\'s keys go', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const storageBroken = r.storage as unknown as { getNode: () => never };
  storageBroken.getNode = () => {
    throw new Error('the tree could not be read');
  };

  r.agent.reconciler.onChange({ accountId: ACCOUNT });

  assert.equal(r.agent.isLoaded('k'), false, 'what cannot be checked is not served');
  assert.equal(signs(old), false);
  assert.match(r.w.logs.join('\n'), /none stays served/);
});

test('U19 an event that cannot be decided also ends the keys waiting to be read again: a read already under way serves nothing', async () => {
  const r = await rig();
  await r.serve('k');
  const held = r.keychain.hold(slotOf('k'));
  await r.otherWindow().setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // ONE event reaches this window: the keychain's word
  await held.reached; // the new value is being read: 'k' waits to be served again
  const storageBroken = r.storage as unknown as { getNode: unknown };
  const working = storageBroken.getNode;
  storageBroken.getNode = () => {
    throw new Error('the tree could not be read');
  };

  r.agent.reconciler.onChange({ accountId: ACCOUNT });
  storageBroken.getNode = working; // the tree reads again: only the guard against the late read is left
  held.release();
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false, 'a read begun before the failure does not serve the key after it');
});

test('F2 a Trash move in ANOTHER window is a known gap with no channel of its own: it is heard at the next sync poll, and never re-served at the next start', async () => {
  // There is no cross-window event for the tree (the memento has none; #270 is the recorded channel for the locks). What
  // exists is a look: `changeToken` here, and *Refresh* and the start of every sync cycle (#439, `sshAgentOtherWindow.test.ts`).
  const r = await rig();
  await r.serve('k');
  const elsewhere = r.otherWindow();
  r.storage.changeToken(ACCOUNT); // this window's poll has seen the tree as it is

  await elsewhere.moveToTrash(ACCOUNT, 'k');
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), true, 'the gap: nothing told this window yet');

  r.storage.changeToken(ACCOUNT); // the next sync poll
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), false, 'the poll found the foreign write and the key went');
  assert.deepEqual(await startUpSweep(r), { served: 0, slotReads: [] }, 'and a start-up sweep never serves it');
});

test('F3b a reconciliation task that rejects is logged and the next one still runs', async () => {
  const r = await rig();
  await r.serve('trashed');
  await r.serve('good');
  const storage = r.storage as unknown as { updateDetailsFields: () => Promise<never> };
  const real = r.storage.updateDetailsFields.bind(r.storage);
  storage.updateDetailsFields = () => Promise.reject(new Error('the mark could not be written'));

  await r.storage.moveToTrash(ACCOUNT, 'trashed'); // its mark-clearing task rejects
  await r.settled();
  assert.match(r.w.logs.join('\n'), /could not reconcile the agent's keys: Error: the mark could not be written/);
  assert.equal(r.agent.isLoaded('trashed'), false, 'the key went before the task that failed');
  storage.updateDetailsFields = real as never;

  const before = servedFingerprint(r, 'good');
  const goodNext = realPrivateKey();
  await r.storage.setPrivateKey(ACCOUNT, 'good', stored(goodNext));
  await r.settled();
  assert.equal(servedFingerprint(r, 'good'), fingerprintOf(goodNext), 'an independent chain ran');
  assert.notEqual(fingerprintOf(goodNext), before);

  // The chain that REJECTED is the one that must still run: the same entry, restored, served again and given a new key.
  await r.storage.restoreFromTrash(ACCOUNT, 'trashed');
  const details = r.storage.getNode(ACCOUNT, 'trashed')?.details;
  assert.ok(details);
  assert.equal((await r.agent.load(ACCOUNT, details)).ok, true);
  const trashedNext = realPrivateKey();
  await r.storage.setPrivateKey(ACCOUNT, 'trashed', stored(trashedNext));
  await r.settled();
  assert.equal(servedFingerprint(r, 'trashed'), fingerprintOf(trashedNext), 'its chain was not broken by the rejection: the new key is read again and served');
});

test('the keys the suite logged never contained key text', () => {
  assertNoKeyMaterialLogged();
});
