import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { realPrivateKey, unanswered } from './sshAgentWorld';
import { ACCOUNT, marked, rig, signs, slotOf } from './unloadRig';

/**
 * #257, security review S3: the agent must hear of a change when it HAPPENS, not only when the write that made it ends —
 * a slot written in the middle of a long apply, an apply that fails, a removal a killed window left half-done — and a
 * signature must not rest on an event that never came (a Trash move another window made).
 */

const PENDING_KEY = 'credSshManager.pendingCleanup';
const ACCOUNTS_KEY = 'credSshManager.accounts';

test('S3a an apply tells the agent of a key slot the moment it is written — before the tree is saved — and ends with a tree event', async () => {
  const r = await rig();
  await r.serve('k');
  const named: Array<{ entityId?: string; nameThen?: string }> = [];
  r.watch((change) => named.push({ entityId: change.entityId, nameThen: r.storage.getNode(ACCOUNT, 'k')?.name }));
  const bundle = await r.storage.exportBundle(ACCOUNT);

  await r.storage.importBundle(ACCOUNT, {
    ...bundle,
    nodes: bundle.nodes.map((n) => (n.id === 'k' ? { ...n, name: 'renamed' } : n)),
    privateKeys: { ...bundle.privateKeys, k: realPrivateKey() },
  });

  const first = named.find((event) => event.entityId === 'k');
  assert.equal(first?.nameThen, 'k', 'the slot was announced while the tree still held the old entry');
  const last = named[named.length - 1];
  assert.equal(last.entityId, undefined, 'the apply ends with a tree event');
  assert.equal(last.nameThen, 'renamed', 'seen after the tree was saved');
});

test('S3b an apply that fails still ends with a tree event', async () => {
  const r = await rig();
  await r.serve('k');
  const events: string[] = [];
  r.watch((change) => events.push(change.entityId ?? 'tree'));
  const bundle = await r.storage.exportBundle(ACCOUNT);
  r.keychain.failNext(slotOf('k')); // the read that compares the stored value with the incoming one fails

  await assert.rejects(() => r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: { ...bundle.privateKeys, k: realPrivateKey() } }));

  assert.deepEqual(events, ['tree'], 'the apply told the agent it had ended, however it ended');
});

test('S3c a removal a killed window left half-done tells the agent when a later sweep finishes it — with no keychain event to say so', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  r.keychain.mute(); // nothing but the storage's own word may unload the key
  await r.memento.update(PENDING_KEY, { accounts: [ACCOUNT], secrets: {} });
  await r.memento.update(ACCOUNTS_KEY, []);

  await r.storage.resumeAccountRemovals();
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
});

test('S6 a Trash move another window makes while the prompt is open: the answer signs nothing, and opens no window', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const modal = unanswered();
  r.w.answers.push(modal.answer);
  const asking = r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' });
  while (r.w.dialogs.length === 0) {
    await new Promise((done) => setImmediate(done)); // the prompt is on screen
  }

  await r.otherWindow().moveToTrash(ACCOUNT, 'k'); // no event reaches this window
  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await asking, false, 'the key was in the Trash when the answer came');
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);

  // What can fail here: the window the dead answer asked for must not reach the key when it is served again.
  await r.storage.restoreFromTrash(ACCOUNT, 'k');
  const details = r.storage.getNode(ACCOUNT, 'k')?.details;
  assert.ok(details);
  assert.equal((await r.agent.load(ACCOUNT, details)).ok, true);
  const asked = r.w.dialogs.length;
  r.w.answers.push(ALLOW_ONCE);
  assert.equal(await r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' }), true);
  assert.equal(r.w.dialogs.length, asked + 1, 'the new generation asks: no window covers it');
});

test('N1 removing an account says so ONCE for all its keys, and never "its key changed" for each', async () => {
  const r = await rig();
  await r.serve('one');
  await r.serve('two');
  r.w.infos.length = 0;

  await r.storage.removeAccount(ACCOUNT);
  await r.settled();

  assert.equal(r.agent.isLoaded('one') || r.agent.isLoaded('two'), false);
  assert.equal(r.w.infos.length, 1, `one notice for the event: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], /2 keys are no longer served by the SSH agent: the account they belong to was removed/);
  assert.doesNotMatch(r.w.infos.join('\n'), /its key changed/);
});

test('N2 a folder deleted with several keys says so once; a single key deleted says nothing', async () => {
  const r = await rig();
  await r.storage.addNode(ACCOUNT, { id: 'f', name: 'f', type: 'folder', parentId: null });
  await r.serve('a');
  await r.serve('b');
  await r.serve('solo');
  await r.storage.updateNodeFields(ACCOUNT, 'a', { parentId: 'f' });
  await r.storage.updateNodeFields(ACCOUNT, 'b', { parentId: 'f' });
  r.w.infos.length = 0;

  await r.storage.deleteNodeRecursive(ACCOUNT, 'solo');
  assert.deepEqual(r.w.infos, [], 'one entry deleted is the person\'s own act: no notice');
  await r.storage.deleteNodeRecursive(ACCOUNT, 'f');
  await r.settled();

  assert.equal(r.w.infos.length, 1);
  assert.match(r.w.infos[0], /2 keys are no longer served by the SSH agent: their entries were deleted or moved to the Trash/);
});

test('S3d a signature after ANOTHER window moved the key to the Trash is refused without a prompt, and the key goes', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  await r.otherWindow().moveToTrash(ACCOUNT, 'k'); // no event reaches this window (F2)
  assert.equal(r.agent.isLoaded('k'), true, 'the guard that nothing told this window yet');

  const answered = await r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' });
  await r.settled();

  assert.equal(answered, false);
  assert.deepEqual(r.w.dialogs, [], 'nobody is asked to sign with a key that is in the Trash');
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
  assert.equal(marked(r, 'k'), undefined, 'and its mark goes, as for a Trash move made here');
});
