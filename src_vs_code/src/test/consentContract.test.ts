import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUSY_PLACE } from '../aliasThrottle';
import { CONSENT_TIMED_OUT_ON_PLACE } from '../brokerProtocol';
import { GRANT_NOT_ALLOWED } from '../brokerRequests';
import { STAMPS_KEY } from '../mcpConsentPolicy';
import { Reply, code, message } from './bridgeDoorHarness';
import { memento } from './bridgeModules';
import { ACCOUNT, Ask, Door, WallWorld, answeredAtOnce, send, sendAbortable, settleAll, until, viaBridge, viaMain, wallWorld } from './bridgeWallWorld';

/* ---------------------------------------------------------------------------------------------------------------
 * C7 — `KEPT_PLACE_MS` does not exist (a guard against the superseded D.2)
 * ------------------------------------------------------------------------------------------------------------- */



/* ===============================================================================================================
 * Through the real broker: the bridge wall world, with dialogs held and the call's wait lowered
 * ============================================================================================================= */

/** The notice of S5.3 (4), pinned as a literal: `brokerConsent.ts` imports the editor, a test of the words does not. */
const NOTICE = 'That request had already ended, so this answer changed nothing.';

const alias = (command = 'id'): Ask => ({ path: '/v1/alias/exec', body: { alias: 'one', command } });
const mcp = (command = 'id'): Ask => ({ path: '/v1/mcp/use/exec', body: { entry: 'e1', command } });
const tokenAsk = async (ww: WallWorld): Promise<Ask> => ({ path: '/v1/use/exec', token: await ww.tokenFor(ACCOUNT, 'e1', 'prod'), body: { command: 'id' } });

const timedOut = (reply: Reply, sentence: string, what = ''): void => assert.deepEqual([reply.status, code(reply), message(reply)], [504, 'consent_timeout', sentence], what);
const lines = (ww: WallWorld, text: string): string[] => ww.w.audit.filter((line) => line.includes(text));
const ignoredLines = (ww: WallWorld): string[] => lines(ww, '→ ignored');

/** An ask is told `busy` at once, with no dialog of its own. */
async function assertBusy(door: Door, ask: Ask, what: string): Promise<void> {
  const refused = await answeredAtOnce(send(door, ask), `${what}: not answered at once, so it was let in and is waiting on a dialog of its own`);
  assert.deepEqual([refused.status, code(refused), message(refused)], [429, 'too_many_requests', BUSY_PLACE], what);
}

/** The next ask is raised as a dialog (not refused) and Allowed; it ran. */
async function assertAskedThenRuns(ww: WallWorld, door: Door, ask: Ask, what: string): Promise<void> {
  const dialogs = ww.w.openDialogs.length;
  const next = send(door, ask);
  await until(() => ww.w.openDialogs.length === dialogs + 1, `${what}: the next call to be asked`);
  ww.w.openDialogs[dialogs]('Allow');
  assert.equal((await next).status, 200, what);
}

/* ---------------------------------------------------------------------------------------------------------------
 * C1 — the timer answers the call and frees nothing
 * ------------------------------------------------------------------------------------------------------------- */

test('C1: a bridged call whose dialog nobody answers is answered 504 with the place sentence, and the place stays the dialog\'s — every door is busy, no second dialog', async () => {
  const ww = await wallWorld({ holdDialogs: true, consentTimeoutMs: 100 });
  try {
    timedOut(await send(viaBridge(ww.bridge), alias()), CONSENT_TIMED_OUT_ON_PLACE);
    assert.equal(ww.w.dialogs.length, 1);
    await assertBusy(viaBridge(ww.bridge), alias(), 'an alias call through the bridge');
    await assertBusy(viaMain(ww), alias(), 'an alias call through the main port');
    await assertBusy(viaMain(ww), mcp(), 'an MCP call through the main port');
    await assertBusy(viaBridge(ww.bridge), await tokenAsk(ww), 'a token call through the bridge');
    assert.equal(ww.w.dialogs.length, 1, 'and nobody raised a second dialog');
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});

test('C1d: a bridged token call is counted — it hears the place clause, and the next bridged call is busy', async () => {
  const ww = await wallWorld({ holdDialogs: true, consentTimeoutMs: 100 });
  try {
    timedOut(await send(viaBridge(ww.bridge), await tokenAsk(ww)), CONSENT_TIMED_OUT_ON_PLACE);
    await assertBusy(viaBridge(ww.bridge), alias(), 'the next bridged call');
    assert.equal(ww.w.dialogs.length, 1);
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});


/* ---------------------------------------------------------------------------------------------------------------
 * C3 — a late answer authorises nothing, and says so
 * ------------------------------------------------------------------------------------------------------------- */

const LATE_ALLOW = '"Allow" answered after its call had ended; the answer changed nothing';

test('C3: a late Allow on an expired dialog authorises nothing — one ignored line, no ALLOWED, nothing ran, the notice once, and the next bridged call is asked and runs', async () => {
  const ww = await wallWorld({ holdDialogs: true, consentTimeoutMs: 100 });
  try {
    timedOut(await send(viaBridge(ww.bridge), alias()), CONSENT_TIMED_OUT_ON_PLACE);
    const presence = ww.w.presence;
    ww.w.openDialogs[0]('Allow');
    await until(() => ignoredLines(ww).length === 1, 'the late click to be written');
    const [line] = ignoredLines(ww);
    assert.ok(line.includes(LATE_ALLOW), line);
    assert.equal(line.includes('nothing ran'), false, 'F2a: the old words claimed more than the speaker knows');
    assert.ok(line.includes('bridge=prod_server') || line.includes('bridge='), `the grant field names the bridge: ${line}`);
    assert.equal(lines(ww, 'ALLOWED').length, 0);
    assert.deepEqual(ww.w.ran, []);
    assert.deepEqual(ww.w.consents, []);
    assert.equal(ww.w.presence, presence, 'a late click is not a person at the keyboard');
    assert.deepEqual(ww.w.notices, [NOTICE]);
    await assertAskedThenRuns(ww, viaBridge(ww.bridge), alias(), 'the next bridged call');
    assert.equal(ignoredLines(ww).length, 1, 'still one');
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * C4 — a client that leaves keeps the place until the click, and the click is told
 * ------------------------------------------------------------------------------------------------------------- */

test('C4: a client that leaves during its dialog — the place stays until the click; the click leaves the new line and the notice; nothing ran; the next call is asked', async () => {
  const ww = await wallWorld({ holdDialogs: true });
  try {
    const first = sendAbortable(viaMain(ww), alias());
    first.reply.catch(() => undefined);
    await until(() => ww.w.openDialogs.length === 1, 'the dialog');
    first.abort();
    await until(() => lines(ww, 'ABANDONED').length === 1, 'the abandoned line');
    await assertBusy(viaMain(ww), alias(), 'a second local call while the dialog still stands');
    ww.w.openDialogs[0]('Allow');
    await until(() => ignoredLines(ww).length === 1, 'the late click to be written');
    assert.ok(ignoredLines(ww)[0].includes(LATE_ALLOW), ignoredLines(ww)[0]);
    assert.deepEqual(ww.w.notices, [NOTICE]);
    assert.deepEqual(ww.w.ran, []);
    await assertAskedThenRuns(ww, viaMain(ww), alias(), 'the next call');
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * C5 — Escape is a person's act, answered as today
 * ------------------------------------------------------------------------------------------------------------- */

test('C5: an Escape is answered as today — 504 with the grant sentence — and frees the place: the next call is asked, no ignored line, no presence', async () => {
  const ww = await wallWorld({ holdDialogs: true });
  try {
    const first = send(viaMain(ww), alias());
    await until(() => ww.w.openDialogs.length === 1, 'the dialog');
    ww.w.openDialogs[0](undefined);
    timedOut(await first, GRANT_NOT_ALLOWED);
    assert.equal(ww.w.presence, 0);
    assert.deepEqual(ignoredLines(ww), []);
    await assertAskedThenRuns(ww, viaMain(ww), alias(), 'the next call');
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * C6 — buttons by door
 * ------------------------------------------------------------------------------------------------------------- */

test('C6: the buttons a dialog is shown with, by door — bridged Deny first, both local doors as before', async () => {
  const ww = await wallWorld({ holdDialogs: true });
  try {
    for (const [door, ask, expected] of [
      [viaBridge(ww.bridge), alias(), ['Deny', 'Allow']],
      [viaMain(ww), alias(), ['Allow', 'Deny']],
      [viaMain(ww), await tokenAsk(ww), ['Allow', 'Deny']],
    ] as const) {
      const shown = ww.w.buttons.length;
      const reply = send(door, ask);
      await until(() => ww.w.buttons.length === shown + 1, 'a dialog');
      assert.deepEqual(ww.w.buttons[shown], expected, ask.path);
      ww.w.openDialogs[shown]('Allow');
      assert.equal((await reply).status, 200);
    }
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * C14 — a late answer writes no stamp
 * ------------------------------------------------------------------------------------------------------------- */

test('C14: with the real consent hooks, a late Allow on a timed-out bridged MCP call writes no stamp, offers nothing to the store, and the next call through the bridge is asked', async () => {
  const state = memento();
  const ww = await wallWorld({ holdDialogs: true, consentTimeoutMs: 100, quiet: true, consent: { ask: 'every12h', state, now: () => 1_700_000_000_000 } });
  try {
    timedOut(await send(viaBridge(ww.bridge), mcp()), CONSENT_TIMED_OUT_ON_PLACE);
    ww.w.openDialogs[0]('Allow');
    await until(() => ignoredLines(ww).length === 1, 'the late click to be written');
    assert.deepEqual(Object.keys(state.get<Record<string, unknown>>(STAMPS_KEY) ?? {}), [], 'the store has no new key');
    assert.deepEqual(ww.w.consents, []);
    assert.equal(lines(ww, 'ALLOWED').length, 0);
    await assertAskedThenRuns(ww, viaBridge(ww.bridge), mcp(), 'the next call through the bridge');
  } finally {
    settleAll(ww);
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * C19 — a rejected dialog is an end like any other
 * ------------------------------------------------------------------------------------------------------------- */



/* ---------------------------------------------------------------------------------------------------------------
 * C9 — D.3: a quiet call that may prompt again holds the place for its length
 * ------------------------------------------------------------------------------------------------------------- */

/** A held action: awaited inside the scripted run, released by the test. */
function heldRun(ww: WallWorld): { release(): void } {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  ww.w.hold = () => gate;
  return { release: () => release() };
}

test('C9: a quiet local MCP call of an action that may prompt again holds the place — both doors are busy with no dialog while it runs, and the next call is asked once it ends', async () => {
  const ww = await wallWorld({ holdDialogs: true, quietLocal: true, asksAfterConsent: true });
  const run = heldRun(ww);
  try {
    const quiet = send(viaMain(ww), mcp());
    await until(() => ww.w.ran.length === 1, 'the quiet call to be inside its action');
    await assertBusy(viaBridge(ww.bridge), alias(), 'a bridged alias call during the quiet run');
    await assertBusy(viaMain(ww), alias(), 'a local alias call during the quiet run');
    assert.equal(ww.w.dialogs.length, 0, 'no dialog was raised by anybody');
    run.release();
    assert.equal((await quiet).status, 200);
    assert.equal(lines(ww, 'allowed without a prompt').length, 1, 'the quiet call\'s own line is written as today');
    await assertAskedThenRuns(ww, viaMain(ww), alias(), 'the next call after the quiet one ended');
  } finally {
    run.release();
    settleAll(ww);
    ww.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * C18 — `untilGone` leaves the gate clean
 * ------------------------------------------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------------------------------------------
 * C17 — the ledger's three reasons say what the code does now (the table is exact in `promptSites.test.ts`; this reads three words)
 * ------------------------------------------------------------------------------------------------------------- */

