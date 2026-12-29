import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE } from '../agentConsent';
import { KEY_ID, rejectedPick, unanswered, unansweredPick } from './sshAgentWorld';
import { LONGER, clocks, loaded, tick } from './sshAgentLongerRig';

/**
 * *Allow longer…* inside ONE turn (#197, E3.3): the list is the turn's second dialog, under the SAME slot, bound and
 * fences, so everything E2.3 proved about a modal must hold about the list too — the bound ends it, a client that goes
 * away ends it, and an answer that reaches the manager after its turn ended signs nothing and opens nothing.
 *
 * <p>The rule under test is R4: no `await` between the last `turn.aborted` check and the grant, so no timer or socket
 * `close` can run between them. The first half of this file is that rule on the PICK path (the macrotask timings of
 * `sshAgentManagerTurns.test.ts`), the second the races of a pick and an abort, the third the list that fails.</p>
 */

const STALE = /That signing request had already been refused/;
const ORPHAN = /A signing prompt for "prod" is still open from an earlier request/;

test('L5 the bound covers both steps: a list still open at the bound is closed and refused; the login behind it is asked next, with no orphan notice (#280)', async () => {
  const pick = unansweredPick();
  // The manager's monotonic clock is frozen: the waiter keeps its whole bound (no `promptFloor` race on loop lag), and
  // only the bound's real timer ends the first turn.
  const { w, ask } = await loaded({ answers: [LONGER, ALLOW_ONCE], picks: [pick.answer], consentTimeoutMs: 200, monotonic: clocks().monotonic });
  const first = ask();
  await tick();
  assert.equal(w.picks.length, 1, 'the list is open');
  const queued = ask();

  assert.equal(await first, false, 'the bound ran out while the list was up: refused');
  assert.equal(await queued, true, 'the login queued behind the list is NOT refused: the list closes, the key is asked next');

  assert.ok(w.logs.some((line) => /no answer in .* — refused/.test(line)), `the refusal line:\n${w.logs.join('\n')}`);
  assert.equal(w.infos.filter((text) => ORPHAN.test(text)).length, 0, 'no orphan notice: nothing is left open');
  assert.equal(w.sources[0].disposed, true, 'the list closed itself through the token and cleaned up');
  assert.equal(w.dialogs.length, 2, 'one modal for each request, the second only after the list was gone');
  assert.equal(w.presence, 1, 'only the waiter\'s own click counts; the first request counted nobody');
});

/** Ways a client's `close` can arrive right after the PICK: the next macrotask, the one after, a timer. */
const GOES_AWAY_AFTER_THE_PICK: [string, (abort: () => void) => void][] = [
  ['setImmediate', (abort) => void setImmediate(abort)],
  ['setImmediate twice', (abort) => void setImmediate(() => setImmediate(abort))],
  ['setTimeout 0', (abort) => void setTimeout(abort, 0)],
];

for (const [name, later] of GOES_AWAY_AFTER_THE_PICK) {
  test(`L17 R4 on the pick path: a client that goes away (${name}) right after the pick either loses to the answer or wins entirely`, async () => {
    // The pick is applied in the SAME continuation that checks the turn: no macrotask can run between the check and
    // the window. So the request either was answered (signed, window open) or refused (nothing signed, NO window).
    const modal = unanswered();
    const pick = unansweredPick();
    const { w, instance, ask } = await loaded({ answers: [modal.answer], picks: [pick.answer] });
    const client = new AbortController();
    const first = ask({ signal: client.signal });
    await tick();
    modal.clickLate(LONGER);
    await tick();
    assert.equal(w.picks.length, 1, 'the list is open');

    pick.pickLate('4 hours');
    later(() => client.abort());
    const signed = await first;
    await new Promise((resolve) => setTimeout(resolve, 5));

    const windowOpen = Object.keys(instance.windowsFor('a1', KEY_ID)).length > 0;
    assert.equal(windowOpen, signed, `signed=${signed} but window=${windowOpen}: a pick applied outside its turn`);
    assert.equal(w.infos.length, signed ? 0 : 1, signed ? 'answered: nothing to tell' : 'refused: the click is told it signed nothing');
    instance.dispose();
  });
}

test('L20 the pick races: an abort and a pick (or an Escape) that meet before the continuation runs sign nothing, grant nothing and count no presence', async () => {
  // The list is STUBBORN: it answers only when the test says, even after its token was cancelled — which is how a
  // pick that reaches the manager AFTER the turn ended is built. (Real VS Code returns `undefined` on cancel, but
  // the manager must not depend on it.)
  const races: [string, (client: AbortController, pick: ReturnType<typeof unansweredPick>) => void, number][] = [
    ['abort, then an item', (client, pick) => { client.abort(); pick.pickLate('4 hours'); }, 1],
    ['abort, then Escape', (client, pick) => { client.abort(); pick.escapeLate(); }, 0],
    ['Escape, then abort', (client, pick) => { pick.escapeLate(); client.abort(); }, 0],
    // A list that FAILS is nobody's click: silent, even though the turn ended first (the stale message is for a click).
    ['abort, then a rejected list', (client, pick) => { client.abort(); pick.rejectLate(new Error('the window is closing')); }, 0],
  ];
  for (const [name, race, told] of races) {
    const modal = unanswered();
    const pick = unansweredPick({ stubborn: true });
    const { w, instance, ask } = await loaded({ answers: [modal.answer], picks: [pick.answer] });
    const client = new AbortController();
    const first = ask({ signal: client.signal });
    await tick();
    modal.clickLate(LONGER);
    await tick();
    assert.equal(w.picks.length, 1, `${name}: the list is open`);

    race(client, pick);

    assert.equal(await first, false, `${name}: nothing signed`);
    await tick(); // the work behind the ended turn settles after the request was already refused
    assert.deepEqual(instance.windowsFor('a1', KEY_ID), {}, `${name}: nothing granted`);
    assert.equal(w.presence, 0, `${name}: an aborted turn counts no presence`);
    assert.equal(w.infos.filter((text) => STALE.test(text)).length, told, `${name}: the message only for a click that meant something`);
    assert.equal(w.sources[0].disposed, true, `${name}: the list's token source was disposed`);
  }
});

test('L22 a list that REJECTS is a dismissal: refused, no presence, one log line', async () => {
  const { w, instance, ask } = await loaded({ answers: [LONGER], picks: [rejectedPick('the window is closing')] });

  assert.equal(await ask(), false, 'refused');

  assert.equal(w.presence, 0, 'a rejection is not a person answering');
  assert.deepEqual(w.infos, [], 'nothing is told');
  assert.deepEqual(instance.windowsFor('a1', KEY_ID), {});
  const lines = w.logs.filter((line) => line.includes('the signing list failed'));
  assert.equal(lines.length, 1, w.logs.join('\n'));
  assert.ok(lines[0].endsWith('the signing list failed: the window is closing — refused'), lines[0]);
  assert.equal(w.sources[0].disposed, true);
});
