import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT, rig, signs } from './unloadRig';




test('X9 window A otherwise idle: ANOTHER window removes the whole account; the next key listing does not list its key, which goes with one notice', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  r.keychain.mute(); // the tree road alone: no keychain word of the removal's deletes reaches this window
  await r.otherWindow().removeAccount(ACCOUNT);
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), true, 'the guard: nothing told this window yet');
  r.w.infos.length = 0;

  const listed = r.gate().keys() as Array<{ entityId: string }>;
  await r.settled();

  assert.deepEqual(listed.map((key) => key.entityId), [], 'the key of the removed account is not listed');
  assert.equal(signs(old), false);
  assert.equal(r.w.infos.length, 1, `one notice: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], /^1 key is no longer served by the SSH agent: the account it belongs to was removed \("k"\)\.$/);
  r.gate().keys(); // the next look says nothing more
  await r.settled();
  assert.equal(r.w.infos.length, 1);
});
