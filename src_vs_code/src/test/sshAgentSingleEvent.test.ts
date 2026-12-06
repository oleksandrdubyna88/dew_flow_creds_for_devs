import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { stored } from '../storedSecret';
import { realPrivateKey } from './sshAgentWorld';
import { ACCOUNT, rig, slotOf } from './unloadRig';

/**
 * #257, the security review's finding on the tests: the rig echoes this window's OWN keychain writes, so a write made here is
 * heard twice and a read held across it is already stale before the action a test is about. Each guard below is proved with
 * exactly ONE event (or none): the other window's write is a single keychain word, a Trash move or a Remove from SSH Agent
 * sends no keychain word at all. Remove the guard named in a test and that test fails — nothing else covers it.
 */

test('E1 Remove from SSH Agent while an Add reads the key: the read serves nothing (guard: SlotStamps.removed in unload)', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  r.agent.unload('k'); // the person removes it: no event of any kind reaches the agent
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(r.agent.isLoaded('k'), false, 'the removal stands over the read that was under way');
});

test('E2 another window stores key B while a load reads key A: A is not served (guards: foreignSlot, and noteChange before the filter)', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details); // reads A, held
  await held.reached;
  await r.otherWindow().setPrivateKey(ACCOUNT, 'k', stored(realPrivateKey())); // ONE keychain word reaches this window
  held.release();

  const result = await loading;
  assert.equal(result.ok, false, 'what was read is out of date');
  assert.equal(r.agent.isLoaded('k'), false);
});

test('E4 Remove from SSH Agent while the agent is still opening its socket: the load refuses, the socket closes, and nothing is published', async () => {
  const r = await rig();
  const details = await r.add('k');
  let reached = (): void => undefined;
  let open = (): void => undefined;
  const atListen = new Promise<void>((done) => (reached = done));
  r.w.listenHeld = () => (reached(), new Promise<void>((done) => (open = done)));

  const loading = r.agent.load(ACCOUNT, details); // the key is read and served, then the socket starts to listen, held
  await atListen;
  r.agent.unload('k'); // the person removes it: the agent has no socket yet to stop
  open();

  const result = await loading;
  assert.equal(result.ok, false, 'the load does not say it served a key that is gone');
  assert.match(result.ok ? '' : result.reason, /removed from the SSH agent while it was starting/);
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(r.w.env.SSH_AUTH_SOCK, undefined, 'no terminal is pointed at an agent with no key');
  assert.equal(r.gate().listening, false, 'the socket that opened was closed again');
});

test('E3 an entry moved to the Trash while a load reads its key: the key is not served (guard: the vault re-check in servable)', async () => {
  const r = await rig();
  const details = await r.add('k');
  const held = r.keychain.hold(slotOf('k'));

  const loading = r.agent.load(ACCOUNT, details);
  await held.reached;
  await r.storage.moveToTrash(ACCOUNT, 'k'); // a tree write: no keychain word, no slot named
  held.release();

  const result = await loading;
  assert.equal(result.ok, false);
  assert.equal(r.agent.isLoaded('k'), false);
});
