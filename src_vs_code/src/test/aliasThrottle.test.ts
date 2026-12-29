import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUSY_PLACE, MAX_PROMPTS, OneInFlight, SILENT_CEILING, SlidingWindow, type Slot, TokenlessCeilings, WINDOW_MS } from '../aliasThrottle';

/**
 * The rate at which a caller with no token may make a window ask a human.
 *
 * <p>This is authorization, not comfort: the alias route carries no bearer token, so the
 * consent modal is the whole gate, and a gate you can ring a thousand times is one somebody
 * eventually opens to make the noise stop.</p>
 *
 * <p>Three pieces since E1.3 epoch 3: the count ({@link SlidingWindow}), the one dialog at a time for a human
 * ({@link OneInFlight}), and the coordinator that keeps one count per door and stamps it where a dialog is raised.</p>
 */

const NOW = 1_700_000_000_000;

const local = {};

/** The slot an admitted call holds — and a failure that names the call when it was refused instead. */
function admitted(c: TokenlessCeilings, prompts: boolean, at: number, what: string, door?: string): Slot {
  const admission = c.admit(prompts, at, door);
  assert.equal(admission.refusal, undefined, `${what} was refused: ${admission.refusal?.message ?? ''}`);
  return admission;
}

/** The refusal, or a failure that says the call was admitted — so no assertion reads `undefined`. */
function refusal(c: TokenlessCeilings, prompts: boolean, at: number, door?: string): { message: string; report: boolean; via?: string } {
  const answer = c.admit(prompts, at, door).refusal;
  assert.notEqual(answer, undefined, `the call at ${at - NOW}ms was admitted, not refused`);
  return answer ?? { message: '', report: false };
}


/** One dialog raised and answered on the local door. */
function dialog(c: TokenlessCeilings, at: number): void {
  const slot = admitted(c, true, at, 'a local dialog');
  c.prompted(local, 'alias', at);
  c.dialogClosed(local, 'alias');
  slot.release();
}

/* ---------------------------------------------------------------------------------------------------------------
 * The local door, as it always was
 * ------------------------------------------------------------------------------------------------------------- */

test("the local door is today's modal budget to the byte: five dialogs, one in flight, those sentences", () => {
  // Asserted as the literal string, because "matches /5/" would also match a sentence that had quietly changed
  // around the number.
  const c = new TokenlessCeilings();
  const first = admitted(c, true, NOW, 'the first prompting call');
  c.prompted(local, 'alias', NOW);
  assert.equal(refusal(c, true, NOW).message, BUSY_PLACE, 'serialized');
  c.dialogClosed(local, 'alias');
  first.release();
  for (let i = 1; i < MAX_PROMPTS; i += 1) {
    dialog(c, NOW + i);
  }
  assert.equal(refusal(c, true, NOW + MAX_PROMPTS).message, 'Too many requests: a caller without a token may prompt at most 5 times a minute.');
  assert.equal(c.admit(true, NOW + WINDOW_MS + 1).refusal, undefined, 'a minute after the first, the window has slid');
});

test('it refuses the (max+1)th inside the window, and admits again once the window has passed', () => {
  const c = new TokenlessCeilings();
  for (let i = 0; i < SILENT_CEILING; i += 1) {
    admitted(c, false, NOW + i, `quiet call ${i + 1}`);
  }
  assert.notEqual(c.admit(false, NOW + SILENT_CEILING).refusal, undefined, 'the sixty-first inside the minute');
  assert.equal(c.admit(false, NOW + WINDOW_MS).refusal, undefined, 'the window slides: the first call has aged out');
});
