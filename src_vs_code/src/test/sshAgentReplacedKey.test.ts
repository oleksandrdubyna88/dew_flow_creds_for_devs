import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_WINDOW } from '../agentConsent';
import { stored } from '../storedSecret';
import { realPrivateKey, unanswered } from './sshAgentWorld';
import { ACCOUNT, marked, promptShown, rig, signs, slotOf, startUpSweep, windowOpen } from './unloadRig';

/**
 * #257, the gap between a key being retired and its replacement being read — what a person or a lock can do in it.
 * The key is out of the served list the moment its slot is written (F0); these are the things that happen next.
 */

test('M1 a lock in the gap leaves no window behind: the replaced key starts with none, however alike the bytes', async () => {
  const r = await rig();
  const pem = realPrivateKey();
  await r.serve('k', pem);
  await r.openWindow('k');
  const held = r.keychain.hold(slotOf('k'));

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(pem)); // the same key again
  await held.reached;
  r.agent.endAllWindows('the vault was locked');
  held.release();
  await r.settled();

  assert.equal(signs(r.served('k')), true, 'the key is served again');
  assert.equal(windowOpen(r, 'k'), false, 'no window was brought back across the lock');
});

test('M1b a window opened on the old key never reaches the new one, the same fingerprint or not', async () => {
  const r = await rig();
  const pem = realPrivateKey();
  await r.serve('k', pem);
  await r.openWindow('k');

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(pem));
  await r.settled();

  assert.equal(windowOpen(r, 'k'), false);
  r.w.answers.length = 0;
  assert.equal(await r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' }), false, 'the next signature asks (nobody answers)');
  assert.equal(r.w.dialogs.length > 0, true, 'a prompt was shown for the new key');
});

test('S2 three writes to OTHER keys while a key is read do not make that read stale', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  for (const id of ['a', 'b', 'c']) {
    await r.add(id); // each writes another entry's key slot — and the keychain tells this window of it, as VS Code does
  }
  held.release();

  const result = await loading;
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  assert.equal(r.agent.isLoaded('k'), true);
});

test('S2b a write of the SAME slot while it is read still makes the read stale', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(r.agent.isLoaded('k'), false);
});

test('S2c a read of an UNUSABLE value whose slot was replaced by a valid key meanwhile is stale too: read again, never refused as final', async () => {
  const r = await rig();
  const details = await r.add('k');
  r.keychain.set(slotOf('k'), 'this is not a key'); // what the slot holds when the read starts
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // the person pastes a real key meanwhile
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.changed, true, 'the refusal says the read is out of date, so the reconciliation reads again');
  assert.equal((await r.agent.load(ACCOUNT, details)).ok, true, 'and the key that is there now is served');
});

test('M3 the mark cleared for a Trash move waits behind the key\'s read, and never clears a mark the person gave again meanwhile', async () => {
  const r = await rig();
  await r.serve('k');
  const held = r.keychain.hold(slotOf('k'));
  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // the key is read again; the chain of 'k' is busy
  await held.reached;

  await r.storage.moveToTrash(ACCOUNT, 'k'); // its mark-clearing write now waits behind that read
  await r.storage.restoreFromTrash(ACCOUNT, 'k');
  const details = r.storage.getNode(ACCOUNT, 'k')?.details;
  assert.ok(details);
  assert.equal((await r.agent.load(ACCOUNT, details)).ok, true); // the person chooses Add to SSH Agent: the key is served again ...
  await r.storage.updateDetailsFields(ACCOUNT, 'k', { sshAgent: true }); // ... and marked
  held.release();
  await r.settled();

  assert.equal(marked(r, 'k'), true, 'the old removal does not clear the new mark of a key that is served again');
  assert.equal(r.agent.isLoaded('k'), true);
});

test('M3b a Trash move followed by Restore, with no Add: the deferred clear still runs, so the key is not served again after a restart', async () => {
  const r = await rig();
  await r.serve('k');
  const held = r.keychain.hold(slotOf('k'));
  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  await held.reached;

  await r.storage.moveToTrash(ACCOUNT, 'k');
  await r.storage.restoreFromTrash(ACCOUNT, 'k'); // restored before the queued clear ran; nobody chose Add
  held.release();
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(marked(r, 'k'), undefined, 'the mark goes, as for a Trash move with no restore');
  assert.deepEqual(await startUpSweep(r), { served: 0, slotReads: [] }, 'and nothing is served at the next start');
});

test('S5 a signature held at its prompt while the key is replaced is refused when answered, and opens no window on the new key', async () => {
  const r = await rig();
  await r.serve('k');
  const modal = unanswered();
  r.w.answers.push(modal.answer);
  const asking = r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' });
  await promptShown(r, asking);

  const bundle = await r.storage.exportBundle(ACCOUNT);
  await r.storage.importBundle(ACCOUNT, { ...bundle, privateKeys: { ...bundle.privateKeys, k: realPrivateKey() } }); // an apply replaces the key mid-prompt
  await r.settled();
  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await asking, false, 'the answer given to the OLD key signs nothing');
  assert.equal(windowOpen(r, 'k'), false, 'and opens no window on the new one');
  assert.equal(signs(r.served('k')), true, 'the new key is served, asking afresh');
});

test('D1 a read that answers after the window closed serves nothing', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  r.agent.dispose(); // the window is closing
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(r.agent.isLoaded('k'), false, 'no key was served by a manager that is gone');
  assert.equal(r.w.server(), undefined, 'and no agent was started for it');
});

test('D2 the window closing while a replaced key is read again is a cancellation: the mark stays, so the key is served at the next start', async () => {
  const r = await rig();
  await r.serve('k');
  const held = r.keychain.hold(slotOf('k'));

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // a good key: the re-read would serve it
  await held.reached;
  r.agent.dispose(); // the window is closing
  held.release();
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false, 'nothing is served by a manager that is gone');
  assert.equal(marked(r, 'k'), true, 'a closed agent is no verdict on the key: its mark is not cleared');
});

test('M2 Remove from SSH Agent in the gap is not undone by the read that was under way', async () => {
  const r = await rig();
  await r.serve('k');
  const held = r.keychain.hold(slotOf('k'));

  await r.storage.setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey()));
  await held.reached; // the new value is being read
  r.agent.unload('k'); // the person removes the key now
  held.release();
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false, 'the removal stands');
  assert.equal(r.served('k'), undefined);
  assert.deepEqual(r.w.infos, [], 'and nothing says the key was replaced or could not be served');
});
