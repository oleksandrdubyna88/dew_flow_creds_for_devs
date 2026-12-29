import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { code, message } from './bridgeDoorHarness';
import { CONTEXT_1, Ask, answeredAtOnce, send, sendAbortable, settleAll, until, viaBridge, viaMain, wallWorld } from './bridgeWallWorld';
import { BUSY_PLACE } from '../aliasThrottle';

/**
 * Prompts per bridge (S26): each bridge has its own sliding window of dialogs, one dialog is in flight for the whole
 * laptop, and a call refused before any dialog spends nothing (E1.3 epoch 3, A.3.5).
 *
 * <p>Through the real broker and real listeners. The counts themselves are in `aliasThrottle.test.ts`; what these show
 * is that the broker keys the right door, stamps where a dialog is raised, and says the right sentence.</p>
 */

const CONTEXT_B = { ...CONTEXT_1, bridgeId: 'bridge-B', serverEntityId: 'server-B', serverName: 'other' };
const BRIDGE_SENTENCE = 'Too many requests: this Remote Bridge may prompt at most 5 times a minute.';
const BUSY = BUSY_PLACE;

const alias = (command = 'id'): Ask => ({ path: '/v1/alias/exec', body: { alias: 'one', command } });


test('S26: each bridge has its own five — the sixth through A is refused, a sixth through B is asked, and so is a local call', async () => {
  const ww = await wallWorld();
  try {
    const b = await ww.openOther(CONTEXT_B, ['e1']);
    for (let call = 1; call <= 5; call += 1) {
      assert.equal((await send(viaBridge(ww.bridge), alias())).status, 200, `through A, call ${call}`);
    }
    assert.equal(ww.w.dialogs.length, 5);
    const sixth = await send(viaBridge(ww.bridge), alias());
    assert.deepEqual([sixth.status, code(sixth), message(sixth)], [429, 'too_many_requests', BRIDGE_SENTENCE]);
    assert.equal(ww.w.dialogs.length, 5, 'and the refused one raised nothing');
    assert.equal((await send(viaBridge(b), alias())).status, 200, 'B is asked');
    assert.equal((await send(viaMain(ww), alias())).status, 200, 'and so is a local alias call');
    assert.equal(ww.w.dialogs.length, 7);
  } finally {
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 2, B.1 — a call refused before any dialog is bounded, holds no grant, and cannot flood the journal
 * ------------------------------------------------------------------------------------------------------------- */




/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 2, B.2 — the one place is the dialog's, not the call's
 * ------------------------------------------------------------------------------------------------------------- */

test('P1: a client that posts and goes away does not free the place its dialog holds — the next call is busy until the dialog is answered', async () => {
  const ww = await wallWorld({ holdDialogs: true });
  try {
    const first = sendAbortable(viaBridge(ww.bridge), alias());
    first.reply.catch(() => undefined);
    await until(() => ww.w.openDialogs.length === 1, 'the first dialog');
    first.abort();
    await until(() => ww.w.audit.some((line) => line.includes('ABANDONED')), 'the broker to learn the client left');

    const second = await answeredAtOnce(send(viaBridge(ww.bridge), alias()), 'the second call was not answered busy: it was let in behind the open dialog');
    assert.deepEqual([second.status, message(second)], [429, BUSY]);
    assert.equal(ww.w.dialogs.length, 1, 'one modal on screen, and the second call raised none');

    ww.w.openDialogs[0]('Allow');
    await until(() => ww.w.audit.some((line) => line.includes('ignored')), 'the click on a dialog nobody waits for to be read and applied to nothing');
    const third = send(viaBridge(ww.bridge), alias());
    await until(() => ww.w.openDialogs.length === 2, 'the third call to be asked, now that the first dialog is gone');
    ww.w.openDialogs[1]('Allow');
    assert.equal((await third).status, 200);
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});
