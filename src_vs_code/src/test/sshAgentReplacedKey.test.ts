import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_WINDOW } from '../agentConsent';
import { stored } from '../storedSecret';
import { realPrivateKey, unanswered } from './sshAgentWorld';
import { ACCOUNT, promptShown, rig, signs, slotOf, windowOpen } from './unloadRig';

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
