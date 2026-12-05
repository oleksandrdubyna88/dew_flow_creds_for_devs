import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { stored } from '../storedSecret';
import { realPrivateKey } from './sshAgentWorld';
import { ACCOUNT, rig, signs, slotOf, windowOpen } from './unloadRig';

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
