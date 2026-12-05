import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_WINDOW } from '../agentConsent';
import { realPrivateKey, unanswered } from './sshAgentWorld';
import { ACCOUNT, fingerprintOf, marked, promptShown, rig, signs, slotOf, windowOpen } from './unloadRig';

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
  const named: Array<{ entityId?: string; apply?: string; nameThen?: string }> = [];
  r.watch((change) => named.push({ entityId: change.entityId, apply: change.apply, nameThen: r.storage.getNode(ACCOUNT, 'k')?.name }));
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
  assert.equal(last.apply, 'ended', 'which says the apply has ended');
  assert.equal(last.nameThen, 'renamed', 'seen after the tree was saved');
});

test('S3b an apply that fails still ends with a tree event — the edge that lets the keys it retired be read again', async () => {
  const r = await rig();
  await r.serve('k');
  const events: string[] = [];
  r.watch((change) => events.push(change.apply ?? change.entityId ?? 'tree'));
  const bundle = await r.storage.exportBundle(ACCOUNT);
  r.keychain.failNext(slotOf('k')); // the read that compares the stored value with the incoming one fails

  await assert.rejects(() => r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: { ...bundle.privateKeys, k: realPrivateKey() } }));

  assert.deepEqual(events, ['begins', 'ended'], 'the apply told the agent it began and that it had ended, however it ended');
});

test('S3e an apply that fails AFTER it wrote a key\'s slot still has that key read again at its end, with the entry as the apply left it', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const pem = realPrivateKey();
  const bundle = await r.storage.exportBundle(ACCOUNT);
  const update = r.memento.update.bind(r.memento);
  r.memento.update = (key: string, value: unknown) => (key === PENDING_KEY ? Promise.reject(new Error('the memento could not be written')) : update(key, value));

  await assert.rejects(() => r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: { ...bundle.privateKeys, k: pem } }));
  r.memento.update = update;
  await r.settled();

  assert.equal(signs(old), false, 'the old key went when its slot was written');
  const now = r.served('k');
  assert.ok(now !== undefined, 'the key the failed apply wrote is read again and served: the deferred read was not stranded');
  assert.equal(now.fingerprint, fingerprintOf(pem));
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

test('S6 a Trash move another window makes while the prompt is open: the answer signs nothing and never opens a window, not even for an instant', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  const rows: boolean[] = []; // at every repaint of the row: is a window open on the key served then?
  const repaint = r.agent.onWindowsChanged;
  r.agent.onWindowsChanged = () => {
    rows.push(windowOpen(r, 'k'));
    repaint();
  };
  const modal = unanswered();
  r.w.answers.push(modal.answer);
  const asking = r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' });
  await promptShown(r, asking);

  await r.otherWindow().moveToTrash(ACCOUNT, 'k'); // no event reaches this window
  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await asking, false, 'the key was in the Trash when the answer came');
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
  assert.deepEqual(rows.filter((open) => open), [], 'the observer never saw a window open on the trashed key\'s generation');

  // The same answer for an entry that IS in the vault opens its window — and the dead answer's window did not carry to it.
  await r.storage.restoreFromTrash(ACCOUNT, 'k');
  const details = r.storage.getNode(ACCOUNT, 'k')?.details;
  assert.ok(details);
  assert.equal((await r.agent.load(ACCOUNT, details)).ok, true);
  const asked = r.w.dialogs.length;
  r.w.answers.push(ALLOW_WINDOW);
  assert.equal(await r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' }), true);
  assert.equal(r.w.dialogs.length, asked + 1, 'the new generation asks: no window covers it');
  assert.equal(windowOpen(r, 'k'), true, 'a reachable entry still opens the window it was answered');
  assert.equal(rows[rows.length - 1], true, 'and the observer saw it (companion: the observer is live)');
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
