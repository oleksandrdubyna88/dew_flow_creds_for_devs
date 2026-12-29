import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { FakeServer, KEY_ID, keyEntity, manager, realPrivateKey, unanswered, world } from './sshAgentWorld';

/**
 * The window book at the gate (#197, E1.3): "a window belongs to one generation of one key".
 *
 * <p>What the book itself decides is `allowWindows.test.ts`, with no editor in sight. What is only true
 * here is that the manager asks it the right question at the right moment: the generation is read when the
 * request ARRIVES (before the first `await`), a key loaded again starts with no window, and an answer given
 * after the key was removed or replaced opens none. The world is `sshAgentWorld.ts`; keys are the plain
 * objects the old suite passes, so a manager that read `key.generation` off them would refuse every request
 * as "not loaded" — which is what the first assertion of each test would then say.</p>
 */

const MIN = 60_000;
const W = Date.UTC(2026, 8, 24, 10, 0, 0);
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

/** A clock a test moves by hand: wall time `W` until told otherwise. */
function steppedClock(): { clock: () => Date; set: (ms: number) => void } {
  let now = W;
  return { clock: () => new Date(now), set: (ms) => (now = ms) };
}

/** The manager's refusal line is a REASON (the server writes the verdict), and the one phrase is "removed or replaced". */
function assertStaleReason(logs: string[]): void {
  const reason = logs.filter((line) => /answered after the key was removed or replaced — no window was opened/.test(line));
  assert.equal(reason.length, 1, `no stale-key reason in:\n${logs.join('\n')}`);
  assert.ok(!reason[0].includes('REFUSED'), `a reason, not a second verdict: ${reason[0]}`);
  assert.ok(!logs.some((line) => /removed or re-added/.test(line)), 'one phrase for the event: removed or replaced');
}

test('re-adding a key that is already loaded starts it with no window', async () => {
  // A second `load` of an id that is already served is not an unload — and it used to inherit the window.
  const w = world({ answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  const { instance, gate } = await loaded(w);
  await gate.confirm(key, login);

  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  await gate.confirm(key, login);

  assert.equal(w.dialogs.length, 2, 'the re-loaded key asked again');
});

test('an answer given after Remove from SSH Agent refuses, and says so', async () => {
  const modal = unanswered();
  const w = world({ answers: [modal.answer, ALLOW_ONCE] });
  const { instance, gate } = await loaded(w, { consentTimeoutMs: 1000 });

  const pending = gate.confirm(key, login);
  instance.unload(KEY_ID);
  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await pending, false, 'a window answer for a removed key must not allow');
  assertStaleReason(w.logs);
});

test('the gate reads the injected monotonic clock', async () => {
  // Wall time says one minute has passed; the monotonic clock says eleven. The wall clock alone would cover it.
  const time = steppedClock();
  let mono = 50_000;
  const w = world({ answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  const { gate } = await loaded(w, { clock: time.clock, monotonic: () => mono });
  await gate.confirm(key, login);

  time.set(W + MIN);
  mono += 11 * MIN;
  await gate.confirm(key, login);

  assert.equal(w.dialogs.length, 2, 'the monotonic clock ended the window although the wall clock had not');
});
