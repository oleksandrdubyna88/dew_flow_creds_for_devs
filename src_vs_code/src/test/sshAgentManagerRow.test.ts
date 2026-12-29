import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import {
  FakeServer,
  KEY_ID,
  SIGNED_BYTES,
  keyEntity,
  manager,
  realPrivateKey,
  servedKey,
  world,
} from './sshAgentWorld';

const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
const login = { kind: 'ssh-login', user: 'me', service: 'ssh-connection' };


async function loaded(
  w: ReturnType<typeof world>,
  options: Parameters<typeof manager>[1] = {},
): Promise<{ instance: ReturnType<typeof manager>['instance']; gate: FakeServer }> {
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, ...options });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  return { instance, gate: w.server() as FakeServer };
}

test('Ask for Every Use Again ends the window and keeps the key loaded', async () => {
  // R8: only the WINDOW goes. The key object the server holds still signs, and the next signature asks.
  const w = world({ answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  const { instance, gate } = await loaded(w);
  await gate.confirm(key, login);
  const captured = servedKey(w);

  const had = instance.endWindows(KEY_ID);
  assert.equal(await gate.confirm(key, login), true, 'one more answer and it signs');

  assert.equal(w.dialogs.length, 2, 'the button left the window open');
  assert.equal(had, true, 'a window was open, and the button says so');
  assert.equal(instance.isLoaded(KEY_ID), true, 'the button unloaded the key');
  assert.ok(Buffer.isBuffer(captured.sign(SIGNED_BYTES, 0)), 'the captured key object was revoked');
});
