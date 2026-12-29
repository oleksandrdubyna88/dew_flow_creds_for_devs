import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { Reply, message } from './bridgeDoorHarness';
import { Ask, WallWorld, answeredAtOnce, send, settleAll, until, viaBridge, viaMain, wallWorld } from './bridgeWallWorld';
import { BUSY_PLACE } from '../aliasThrottle';

const BUSY = BUSY_PLACE;

const alias = (command = 'id'): Ask => ({ path: '/v1/alias/exec', body: { alias: 'one', command } });

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 3, C.3 — an Allow keeps the place while the call's own follow-up prompt may be on screen, and only then
 * ------------------------------------------------------------------------------------------------------------- */

const create = (): Ask => ({ path: '/v1/mcp/create', body: { name: 'app-03', kind: 'ssh', secret: 'k' } });

/** Hold the folder PIN step of the next create until the test lets it go, or the request's life ends. */
function holdPinStep(ww: WallWorld): { release(): void } {
  let release = (): void => undefined;
  ww.w.holdSettle = () =>
    new Promise<void>((resolve) => {
      release = resolve;
      ww.w.settleSignals.at(-1)?.addEventListener('abort', () => resolve());
    });
  return { release: () => release() };
}

/** Raise a local `create`, answer its dialog, and hand back the reply the PIN step is still holding (in an object: a bare promise would be awaited). */
async function createAllowedAndWaitingForPin(ww: WallWorld): Promise<{ created: Promise<Reply> }> {
  const created = send(viaMain(ww), create());
  await until(() => ww.w.openDialogs.length === 1, 'the create\'s dialog');
  ww.w.openDialogs[0]('Allow');
  await until(() => ww.w.settleSignals.length === 1, 'the create to reach its folder PIN step');
  return { created };
}

test('K1: a local create that is Allowed keeps the place while its PIN box may be up — a bridge and a local alias call are busy until it ends', async () => {
  const ww = await wallWorld({ holdDialogs: true });
  let pin: { release(): void } | undefined;
  try {
    pin = holdPinStep(ww);
    const { created } = await createAllowedAndWaitingForPin(ww);
    for (const [who, door] of [['a call through the bridge', viaBridge(ww.bridge)], ['a local alias call', viaMain(ww)]] as const) {
      const refused = await answeredAtOnce(send(door, alias()), `${who} was let in over the PIN box: it raised a second modal`);
      assert.deepEqual([refused.status, message(refused)], [429, BUSY], who);
    }
    assert.equal(ww.w.dialogs.length, 1, 'one modal, and the PIN box under it is not covered by a second');
    pin.release();
    pin = undefined;
    const reply = await created;
    assert.equal(reply.status, 200, reply.body);
    assert.deepEqual(ww.w.created, ['app-03']);
    const next = send(viaBridge(ww.bridge), alias());
    await until(() => ww.w.openDialogs.length === 2, 'the bridge\'s next call to be asked, now that the create is over');
    ww.w.openDialogs[1]('Allow');
    assert.equal((await next).status, 200);
  } finally {
    pin?.release();
    settleAll(ww);
    ww.dispose();
  }
});

test('K8: an action that declares asksAfterConsent keeps the place until it ends — a second door is busy, and asked once the action is over', async () => {
  const ww = await wallWorld({ asksAfterConsent: true });
  let finish = (): void => undefined;
  try {
    const running = new Promise<void>((resolve) => {
      finish = resolve;
    });
    ww.w.hold = () => running;
    const first = send(viaBridge(ww.bridge), alias());
    first.catch(() => undefined);
    await until(() => ww.w.ran.length === 1, 'the first call to be inside its action');
    const refused = await answeredAtOnce(send(viaMain(ww), alias()), 'the second door\'s call did not answer while the action was running');
    assert.deepEqual([refused.status, message(refused)], [429, BUSY]);
    assert.equal(ww.w.ran.length, 1, 'and it ran nothing');
    finish();
    assert.equal((await first).status, 200);
    assert.equal((await send(viaMain(ww), alias())).status, 200, 'the place came back when the action ended');
  } finally {
    finish();
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 3, C.4 — through the broker: a loop of quiet calls cannot evict an open dialog's call grant (Q1)
 * ------------------------------------------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 3, C.7 — nothing sits between `admit` and its `try`: a journal line that throws gives the place back
 * ------------------------------------------------------------------------------------------------------------- */






/* ---------------------------------------------------------------------------------------------------------------
 * Partial E1 on the local doors (parent §7): the kept place after a local `terminal` through the alias door, and none through the token door
 * ------------------------------------------------------------------------------------------------------------- */

