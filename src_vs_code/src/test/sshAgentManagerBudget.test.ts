import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW, DENY } from '../agentConsent';
import { SSH_BUDGET_WINDOW_MS, SSH_PROMPT_BUDGET } from '../sshPromptBudget';
import { RESUME_PROMPTS } from '../sshAgentTexts';
import { GIT, LOGIN, LONGER, MIN, Rig, clocks, loaded, tick } from './sshAgentLongerRig';
import { FakeServer, KEY_ID, keyEntity, unanswered } from './sshAgentWorld';

/**
 * The SSH agent's prompt budget through the REAL manager and the stub server (#260): six modals per key in ten minutes,
 * then the key's uncovered requests are refused without a modal — one log line and one notice with Resume Prompts per
 * pause — and an open window is never counted or refused. Both clocks are the test's (`clocks()`); the budget reads the
 * monotonic one.
 */

const KEY = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };

/** A Git signature: never covered by a login window, so only a 10-minute window or a modal lets it through. */
const sign = (r: Rig, signal?: AbortSignal): Promise<boolean> => (r.w.server() as FakeServer).confirm(KEY, GIT, undefined, signal);

const pausedLines = (r: Rig): string[] => r.w.logs.filter((line) => line.includes('further requests are refused without a prompt'));
const notices = (r: Rig): number => r.w.infoButtons.filter((buttons) => buttons.includes(RESUME_PROMPTS)).length;
const resumedLines = (r: Rig, why: RegExp): string[] => r.w.logs.filter((line) => /prompts resume/.test(line) && why.test(line));

/** `count` requests, each shown a modal and answered by the rig's next answer: all must sign. */
async function signEach(r: Rig, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    assert.equal(await sign(r), true, `request ${i + 1} of ${count} did not sign`);
  }
}

/** A rig whose key showed its six modals (answered once) and whose seventh request started a pause. */
async function pausedRig(extraAnswers: string[] = [], notice?: Promise<string>): Promise<{ r: Rig; at: (ms: number) => void }> {
  const c = clocks();
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE), ...extraAnswers], clock: c.clock, monotonic: c.monotonic });
  if (notice !== undefined) {
    r.w.infoAnswers.push(notice);
  }
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(await sign(r), false, 'the seventh request was not refused');
  return { r, at: c.at };
}

test('B1 six modals, then the seventh request is refused without a modal, with one log line and one notice with Resume Prompts', async () => {
  const { r } = await pausedRig([ALLOW_ONCE]);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET, 'no seventh modal');
  assert.equal(pausedLines(r).length, 1, r.w.logs.join('\n'));
  assert.equal(notices(r), 1);
  assert.deepEqual(r.w.infoButtons.find((buttons) => buttons.length > 0), [RESUME_PROMPTS], 'the notice has one button');
});

test('B1b Deny counts like any answer: six denied modals pause the key too', async () => {
  const r = await loaded({ answers: Array<string>(SSH_PROMPT_BUDGET + 1).fill(DENY) });
  for (let i = 0; i < SSH_PROMPT_BUDGET; i += 1) {
    assert.equal(await sign(r), false);
  }
  assert.equal(await sign(r), false);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
  assert.equal(notices(r), 1);
});

test('B2 while paused, more requests are refused with no modal, no second line and no second notice', async () => {
  const { r } = await pausedRig([ALLOW_ONCE, ALLOW_ONCE]);
  assert.equal(await sign(r), false);
  assert.equal(await sign(r), false);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
  assert.equal(pausedLines(r).length, 1);
  assert.equal(notices(r), 1);
});

test('B3 the sixth answered "Allow for 10 minutes": twenty more requests sign silently — a window is never made worse', async () => {
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE), ALLOW_WINDOW] });
  await signEach(r, SSH_PROMPT_BUDGET + 20);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
  assert.equal(pausedLines(r).length, 0);
  assert.equal(notices(r), 0);
});

test('B4 a login window and a pause: a login it covers signs silently, a Git signature is refused without a modal', async () => {
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE), LONGER], picks: ['1 hour'] });
  await signEach(r, SSH_PROMPT_BUDGET - 1);
  assert.equal(await r.ask({ purpose: LOGIN }), true, 'the sixth prompt, a login answered Allow longer… → 1 hour');
  assert.equal(await r.ask({ purpose: LOGIN }), true, 'a login the window covers');
  assert.equal(await sign(r), false, 'a Git signature: not covered, and the budget is spent');
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET, 'the list of lengths is the same prompt and was counted once');
  assert.equal(r.w.picks.length, 1);
  assert.equal(await r.ask({ purpose: LOGIN }), true, 'the paused key still logs in under its window');
});

test('B5 Resume Prompts on the notice brings the prompt back, counts as presence and is logged', async () => {
  const press = unanswered();
  const { r } = await pausedRig([ALLOW_ONCE], press.answer);
  const before = r.w.presence;
  press.clickLate(RESUME_PROMPTS);
  await tick();
  assert.equal(r.w.presence, before + 1, 'the click is the person, present');
  assert.equal(resumedLines(r, /Resume Prompts was pressed/).length, 1, r.w.logs.join('\n'));
  assert.equal(await sign(r), true);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET + 1, 'the next request asked');
});

test('B6 Resume Prompts after Remove from SSH Agent, or after the window closed, does nothing and throws nothing', async () => {
  const removed = unanswered();
  const { r } = await pausedRig([], removed.answer);
  r.instance.unload(KEY_ID);
  const before = r.w.presence;
  removed.clickLate(RESUME_PROMPTS);
  await tick();
  assert.equal(r.w.presence, before);
  assert.equal(resumedLines(r, /./).length, 0);

  const closed = unanswered();
  const second = await pausedRig([], closed.answer);
  second.r.instance.dispose();
  const logged = second.r.w.logs.length;
  closed.clickLate(RESUME_PROMPTS);
  await tick();
  assert.equal(second.r.w.presence, SSH_PROMPT_BUDGET);
  assert.equal(second.r.w.logs.length, logged, 'nothing is written after the window closed');
});

test('B7 Remove and Add start the key afresh: six prompts again', async () => {
  const { r } = await pausedRig(Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE));
  r.instance.unload(KEY_ID);
  await r.instance.load('a1', keyEntity(KEY_ID, 'prod'));
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(r.w.dialogs.length, 2 * SSH_PROMPT_BUDGET);
});

test('B8 a lock does not end a pause, and neither does the same key served again (a replaced key)', async () => {
  const { r } = await pausedRig([ALLOW_ONCE]);
  r.instance.endAllWindows('the vaults were locked');
  assert.equal(await sign(r), false, 'after a lock');
  await r.instance.load('a1', keyEntity(KEY_ID, 'prod')); // a load over a served id: a new generation of the same entry
  assert.equal(await sign(r), false, 'after the entry was served again');
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
});

test('B9 three waiting behind the sixth modal: answered once, each is refused at its turn without a modal — one line, one notice', async () => {
  const m6 = unanswered();
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE), m6.answer, ALLOW_ONCE] });
  await signEach(r, SSH_PROMPT_BUDGET - 1);
  const sixth = sign(r);
  const waiting = [sign(r), sign(r), sign(r)];
  await tick();
  m6.clickLate(ALLOW_ONCE);
  assert.equal(await sixth, true);
  assert.deepEqual(await Promise.all(waiting), [false, false, false]);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
  assert.equal(pausedLines(r).length, 1);
  assert.equal(notices(r), 1);
});

test('B9b three waiting behind the sixth modal answered "Allow for 10 minutes": each is signed', async () => {
  const m6 = unanswered();
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE), m6.answer] });
  await signEach(r, SSH_PROMPT_BUDGET - 1);
  const sixth = sign(r);
  const waiting = [sign(r), sign(r), sign(r)];
  await tick();
  m6.clickLate(ALLOW_WINDOW);
  assert.deepEqual(await Promise.all([sixth, ...waiting]), [true, true, true, true]);
  assert.equal(notices(r), 0);
});

test('B10 a sixth modal nobody answered (timed out, orphaned) counts like an answered one', async () => {
  const m6 = unanswered();
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE), m6.answer, ALLOW_ONCE], consentTimeoutMs: 200 });
  await signEach(r, SSH_PROMPT_BUDGET - 1);
  assert.equal(await sign(r), false, 'the sixth timed out');
  m6.clickLate(ALLOW_ONCE); // the orphaned modal settles; nothing is signed
  await tick();
  assert.equal(await sign(r), false, 'the seventh: the budget is spent');
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
  assert.equal(notices(r), 1);
});

test('B11a requests a window covers are never counted', async () => {
  const c = clocks();
  const r = await loaded({ answers: [ALLOW_WINDOW, ...Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE)], clock: c.clock, monotonic: c.monotonic });
  await signEach(r, 1);
  c.at(5 * MIN);
  await signEach(r, 30); // covered
  c.at(SSH_BUDGET_WINDOW_MS + 1); // the window and the first modal's stamp are both over; covered requests 5 minutes old would still count
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(r.w.dialogs.length, 1 + SSH_PROMPT_BUDGET);
  assert.equal(notices(r), 0);
});

test('B11b requests whose program had gone are never counted', async () => {
  const r = await loaded({ answers: Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE) });
  const gone = new AbortController();
  gone.abort();
  for (let i = 0; i < 30; i += 1) {
    assert.equal(await sign(r, gone.signal), false);
  }
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(notices(r), 0);
});

test('B11c requests refused behind an orphaned modal are never counted', async () => {
  const m1 = unanswered();
  const r = await loaded({ answers: [m1.answer, ...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE)], consentTimeoutMs: 200 });
  assert.equal(await sign(r), false, 'the first timed out and left its modal on screen');
  for (let i = 0; i < 10; i += 1) {
    assert.equal(await sign(r), false, 'refused: a prompt is still open');
  }
  m1.clickLate(ALLOW_ONCE);
  await tick();
  await signEach(r, SSH_PROMPT_BUDGET - 1); // 1 + 5 = 6 modals shown
  assert.equal(await sign(r), false, 'and the seventh pauses');
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
});

test('B11d requests refused because too many were waiting are never counted', async () => {
  const m1 = unanswered();
  const r = await loaded({ answers: [m1.answer, ...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE)] });
  const first = sign(r);
  const waiting = [sign(r), sign(r), sign(r)];
  for (let i = 0; i < 10; i += 1) {
    assert.equal(await sign(r), false, 'refused: three are already waiting');
  }
  m1.clickLate(ALLOW_ONCE);
  assert.deepEqual(await Promise.all([first, ...waiting]), [true, true, true, true]);
  await signEach(r, SSH_PROMPT_BUDGET - 4); // 4 + 2 = 6 modals shown
  assert.equal(await sign(r), false);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET);
});

test('B12 ten minutes in which nothing asks bring the prompt back, and the log says why', async () => {
  const { r, at } = await pausedRig([ALLOW_ONCE]);
  at(SSH_BUDGET_WINDOW_MS);
  assert.equal(await sign(r), true);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET + 1);
  assert.equal(resumedLines(r, /nothing asked for 10 minutes/).length, 1, r.w.logs.join('\n'));
});

test('B13 a notice left from a pause that ended by quiet does not resume the next pause', async () => {
  const old = unanswered();
  const { r, at } = await pausedRig(Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE), old.answer);
  at(SSH_BUDGET_WINDOW_MS);
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(await sign(r), false, 'pause 2');
  const presence = r.w.presence;
  old.clickLate(RESUME_PROMPTS);
  await tick();
  assert.equal(await sign(r), false, 'pause 2 holds');
  assert.equal(r.w.presence, presence, 'the stale click resumed nothing');
  assert.equal(resumedLines(r, /was pressed/).length, 0);
  assert.equal(notices(r), 2, 'each pause had its own notice');
});

test('B14 a notice left from before Remove and Add does not resume the new pause', async () => {
  const old = unanswered();
  const { r } = await pausedRig(Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE), old.answer);
  r.instance.unload(KEY_ID);
  await r.instance.load('a1', keyEntity(KEY_ID, 'prod'));
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(await sign(r), false, 'a pause of the key added again');
  old.clickLate(RESUME_PROMPTS);
  await tick();
  assert.equal(await sign(r), false, 'it holds');
  assert.equal(resumedLines(r, /was pressed/).length, 0);
});

test('B15 a request that waited past the floor is refused too-late before the budget sees it: it starts no pause and raises no notice', async () => {
  const c = clocks();
  const m6 = unanswered();
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET - 1).fill(ALLOW_ONCE), m6.answer], clock: c.clock, monotonic: c.monotonic });
  await signEach(r, SSH_PROMPT_BUDGET - 1);
  const sixth = sign(r);
  const expired = sign(r); // waits behind the sixth modal from the start
  await tick();
  c.at(5 * MIN - 10_000); // 10 s of its 5-minute bound left: under the 15 s floor
  const fresh = sign(r); // arrives now: the whole bound left
  m6.clickLate(ALLOW_ONCE);
  assert.equal(await sixth, true);
  assert.equal(await expired, false);
  assert.equal(await fresh, false, 'the fresh one reached the budget, and the budget was spent');
  const order = r.w.logs.filter((line) => /waited too long|further requests are refused/.test(line));
  assert.equal(order.length, 2, r.w.logs.join('\n'));
  assert.match(order[0], /waited too long/, 'the expired waiter was refused by the floor first');
  assert.match(order[1], /further requests are refused/, 'and the fresh one started the pause');
  assert.equal(notices(r), 1);
});

/**
 * During a pause no modal opens, so a request can wait only behind another request's turn that has not SETTLED yet.
 * `queued` joins behind `refused`; the clock moves before either turn runs, so at its turn `queued` has waited past
 * the floor. Both refusals happen in the same instant, so WHICH gate refused the waiter is what tells: the floor writes
 * "waited too long", while a request the budget refuses during a pause writes nothing. The too-late line therefore proves
 * the waiter never reached the budget — and only a request that reaches it restarts the quiet minutes (P6).
 */
test('B15b during a pause an expired waiter is refused by the floor, never by the budget: no line, no notice, the pause unchanged', async () => {
  const { r, at } = await pausedRig([ALLOW_ONCE]);
  const turnAt = MIN + 5 * MIN - 10_000; // 10 s of `queued`'s bound left: under the 15 s floor
  at(MIN);
  const refused = sign(r);
  const queued = sign(r); // waits behind it
  const before = r.w.logs.length;
  at(turnAt);
  assert.equal(await refused, false, 'refused by the pause');
  assert.equal(await queued, false);
  const lines = r.w.logs.slice(before).filter((line) => !/waiting behind/.test(line));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /waited too long/, 'the floor refused the waiter; the budget never saw it');
  assert.equal(pausedLines(r).length, 1, 'no second pause line');
  assert.equal(notices(r), 1, 'no second notice');
  at(turnAt + SSH_BUDGET_WINDOW_MS);
  assert.equal(await sign(r), true, 'ten quiet minutes after the last budget refusal, prompts are back');
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET + 1);
});

// ---- a way back that outlives the notice (coai code round, finding 1) -----------------------------------------------

test('B16 the notice closed: the paused key is listed and marked, and resumePrompts ends its pause — presence, a log line, a repaint', async () => {
  const { r } = await pausedRig([ALLOW_ONCE]); // the notice is answered undefined: closed without a click
  let repaints = 0;
  r.instance.onWindowsChanged = () => void (repaints += 1);
  assert.deepEqual(r.instance.pausedKeys(), [{ entityId: KEY_ID, name: 'prod' }]);
  assert.equal(r.instance.promptsPaused('a1', KEY_ID), true);
  assert.equal(r.instance.promptsPaused('other-account', KEY_ID), false, 'the account rule of windowsFor');
  const presence = r.w.presence;
  assert.equal(r.instance.resumePrompts(KEY_ID), true);
  assert.equal(r.w.presence, presence + 1, 'the command is the person, present');
  assert.equal(repaints, 1, 'the row stops saying paused');
  assert.equal(resumedLines(r, /Resume SSH Agent Prompts was used/).length, 1, r.w.logs.join('\n'));
  assert.deepEqual(r.instance.pausedKeys(), []);
  assert.equal(await sign(r), true, 'the next request asks, and is answered once');
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET + 1);
});

test('B17 the start of a pause repaints the row; with no pause, resumePrompts does nothing; a pause ended by quiet is not listed', async () => {
  const c = clocks();
  const r = await loaded({ answers: Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE), clock: c.clock, monotonic: c.monotonic });
  let repaints = 0;
  r.instance.onWindowsChanged = () => void (repaints += 1);
  assert.equal(r.instance.resumePrompts(KEY_ID), false, 'nothing paused');
  assert.equal(r.instance.resumePrompts('not-loaded'), false);
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(await sign(r), false);
  assert.equal(repaints, 1, 'the pause began: the row says so');
  c.at(SSH_BUDGET_WINDOW_MS);
  assert.deepEqual(r.instance.pausedKeys(), [], 'ten quiet minutes ended it, before any request noticed');
  assert.equal(r.instance.promptsPaused('a1', KEY_ID), false);
  assert.equal(r.instance.resumePrompts(KEY_ID), false);
  assert.equal(resumedLines(r, /was used/).length, 0);
});

test('B18 resumePrompts ends the CURRENT pause: after one ended by quiet and another began, it is the new one that ends', async () => {
  const { r, at } = await pausedRig(Array<string>(SSH_PROMPT_BUDGET + 1).fill(ALLOW_ONCE));
  at(SSH_BUDGET_WINDOW_MS);
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(await sign(r), false, 'pause 2');
  assert.equal(r.instance.resumePrompts(KEY_ID), true);
  assert.equal(await sign(r), true, 'pause 2 ended');
});
