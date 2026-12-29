import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE } from '../agentConsent';
import { FORWARDED_REQUEST_LINE, UNREADABLE_MARK_LINE } from '../sshAgentTexts';
import { KEY_ID, unanswered } from './sshAgentWorld';
import { H, LONGER, THREE_BUTTONS, clocks, loaded, tick } from './sshAgentLongerRig';

/**
 * A long login window never covers a request its connection marked as forwarded (#271): the gate asks, the prompt
 * says why and offers no longer window, and the 10-minute window — the person's own short answer — still covers it.
 *
 * <p>The origin is handed to the gate as the server hands it (`sshAgentLongerRig.ts`, `ask({ origin })`); that the
 * REAL server reads it off the wire is `sshAgentServerOrigin.test.ts`, and a real `ssh -A` is the integration test's
 * section 13. Every negative here has its positive beside it with the same rig: the same login with no mark is
 * covered.</p>
 */

/** The reason the prompt and the notices give, written out: a rewording in agentConsent.ts must turn this red. */
const FORWARDED = 'Longer windows never cover a request that ssh marked as forwarded';
const UNREADABLE = 'Longer windows never cover a request whose connection sent a session mark that could not be read';

/** A rig with a one-hour login window already open: one dialog, one pick. */
async function withLoginWindow(later: (string | undefined | Promise<string>)[]): Promise<Awaited<ReturnType<typeof loaded>> & { c: ReturnType<typeof clocks> }> {
  const c = clocks();
  const rig = await loaded({ answers: [LONGER, ...later], picks: ['1 hour'], clock: c.clock, monotonic: c.monotonic });
  assert.equal(await rig.ask(), true, 'the first login is asked, and one hour is picked');
  assert.equal(rig.instance.windowsFor('a1', KEY_ID).login?.until, c.now() + H, 'the login window is open');
  return { ...rig, c };
}

test('F1 a live login window does not cover a forwarded login: it asks — and the same login with no mark is covered', async () => {
  const { w, ask } = await withLoginWindow([ALLOW_ONCE]);

  assert.equal(await ask(), true);
  assert.equal(await ask({ origin: 'bound' }), true);
  assert.equal(w.dialogs.length, 1, 'the control: an unmarked login and a bound one ride the window');

  assert.equal(await ask({ origin: 'forwarded' }), true, 'Allow once signs it');
  assert.equal(w.dialogs.length, 2, 'the forwarded login raised a prompt of its own');

  assert.equal(await ask(), true);
  assert.equal(w.dialogs.length, 2, 'and the window is still there for the next login of the person\'s own');
});

test('U1 a live login window does not cover a login whose connection sent an unreadable mark, and its prompt says only what is known', async () => {
  const { w, ask } = await withLoginWindow([ALLOW_ONCE]);

  assert.equal(await ask({ origin: 'unreadable' }), true, 'Allow once signs it');

  assert.equal(w.dialogs.length, 2, 'the login raised a prompt of its own');
  assert.deepEqual(w.buttons[1], THREE_BUTTONS);
  assert.ok(w.dialogs[1].includes(`${UNREADABLE}.`), `the prompt says why:\n${w.dialogs[1]}`);
  assert.ok(w.dialogs[1].split('\n').includes(UNREADABLE_MARK_LINE), `a line of its own:\n${w.dialogs[1]}`);
  assert.equal(w.dialogs[1].includes(FORWARDED_REQUEST_LINE), false, 'it does not say the ssh on this computer marked it');
  assert.equal(w.dialogs[1].includes(FORWARDED), false, 'nor that ssh marked it as forwarded');
  assert.equal(await ask(), true);
  assert.equal(w.dialogs.length, 2, 'and the window is still there for the next login with no mark');
});

test('F6 a forwarded login that WAITED behind a prompt is not let through by the login window that prompt opened', async () => {
  const modal = unanswered();
  const { w, ask } = await loaded({ answers: [modal.answer, ALLOW_ONCE], picks: ['4 hours'] });
  const first = ask();
  await tick();
  const local = ask();
  const forwarded = ask({ origin: 'forwarded' });
  await tick();
  assert.equal(w.dialogs.length, 1, 'both wait behind the first prompt');

  modal.clickLate(LONGER);

  assert.equal(await first, true);
  assert.equal(await local, true);
  assert.equal(await forwarded, true, 'Allow once on its own prompt');
  assert.equal(w.dialogs.length, 2, 'the waiting unmarked login rode the new window (the control); the forwarded one asked');
  assert.deepEqual(w.buttons[1], THREE_BUTTONS);
});
