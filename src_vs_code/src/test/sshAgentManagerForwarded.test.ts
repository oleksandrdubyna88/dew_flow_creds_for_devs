import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { SIGN_ORIGINS, SignPurpose, describePurposeForLog } from '../sshAgentProtocol';
import { FORWARDED_REQUEST_LINE, UNREADABLE_MARK_LINE, forwardedArrivalLine } from '../sshAgentTexts';
import { KEY_ID, keyMaterialLogged, unanswered } from './sshAgentWorld';
import { FOUR_BUTTONS, GIT, H, LONGER, MIN, THREE_BUTTONS, clocks, loaded, tick } from './sshAgentLongerRig';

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
const LOGIN_PURPOSE: SignPurpose = { kind: 'ssh-login', user: 'git', service: 'ssh-connection' };
const ARRIVAL = forwardedArrivalLine('prod', describePurposeForLog(LOGIN_PURPOSE));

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

test('F2 the forwarded login\'s prompt offers no longer window, says why, and says the request was forwarded', async () => {
  const { w, ask } = await withLoginWindow([ALLOW_ONCE]);

  await ask({ origin: 'forwarded' });

  assert.deepEqual(w.buttons[0], FOUR_BUTTONS, 'the control: the first, unmarked login was offered the longer window');
  assert.deepEqual(w.buttons[1], THREE_BUTTONS);
  assert.ok(w.dialogs[1].includes(`${FORWARDED}.`), `the prompt says why:\n${w.dialogs[1]}`);
  assert.ok(w.dialogs[1].split('\n').includes(FORWARDED_REQUEST_LINE), `a line of its own:\n${w.dialogs[1]}`);
  assert.equal(w.dialogs[0].includes(FORWARDED_REQUEST_LINE), false, 'a request with no mark is not called forwarded');
});

test('F3 a forwarded login is not offered a longer window with no window open either — and every other origin is', async () => {
  const { w, ask } = await loaded({ answers: SIGN_ORIGINS.map(() => ALLOW_ONCE) });

  for (const origin of SIGN_ORIGINS) {
    await ask({ origin });
  }

  // Q1 of the plan at its default: only a mark — read as forwarding, or not readable — takes the offer away.
  assert.deepEqual(
    SIGN_ORIGINS.map((origin, at) => [origin, w.buttons[at].includes(LONGER)]),
    [
      ['forwarded', false],
      ['unreadable', false],
      ['bound', true],
      ['unmarked', true],
    ],
  );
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

test('U2 the 10-minute window covers a login with an unreadable mark, and the log names each one when it arrives', async () => {
  const { w, ask } = await loaded({ answers: [ALLOW_WINDOW] });
  const line = '"prod": a request on a connection whose session mark could not be read — an SSH login as "git" (ssh-connection)';

  assert.equal(await ask({ origin: 'unreadable' }), true);
  assert.equal(await ask({ origin: 'unreadable' }), true);

  assert.equal(w.dialogs.length, 1, 'the person\'s own short answer covers the second');
  assert.equal(w.logs.filter((one) => one.endsWith(line)).length, 2, w.logs.join('\n'));
  assert.equal(w.logs.filter((one) => one.endsWith(ARRIVAL)).length, 0, 'neither is written down as forwarded');
});

test('F4 the 10-minute window covers a forwarded login and a forwarded Git signature, and its answer opens no login window', async () => {
  const c = clocks();
  const { w, instance, ask } = await loaded({ answers: [ALLOW_WINDOW, ALLOW_ONCE], clock: c.clock, monotonic: c.monotonic });

  assert.equal(await ask({ origin: 'forwarded' }), true);
  assert.equal(w.dialogs.length, 1);
  assert.equal(instance.windowsFor('a1', KEY_ID).login, undefined, 'Allow for 10 minutes on a forwarded prompt is ten minutes, no more');

  assert.equal(await ask({ origin: 'forwarded' }), true);
  assert.equal(await ask({ origin: 'forwarded', purpose: GIT }), true);
  assert.equal(w.dialogs.length, 1, 'the person\'s own short answer covers the forwarded requests after it');

  c.at(10 * MIN);
  assert.equal(await ask({ origin: 'forwarded' }), true);
  assert.equal(w.dialogs.length, 2, 'and ten minutes later it asks again');
});

test('F5 Allow longer… answered on a forwarded prompt that did not offer it allows once: no list, no window, and the notice says why', async () => {
  const { w, instance, ask } = await loaded({ answers: [LONGER, ALLOW_ONCE] });

  assert.equal(await ask({ origin: 'forwarded' }), true, 'allowed once');

  assert.equal(w.picks.length, 0, 'no list of lengths was opened');
  assert.deepEqual(instance.windowsFor('a1', KEY_ID), {}, 'no window');
  assert.deepEqual(w.infos, [`${FORWARDED}. This signature was allowed once; no window was opened.`]);
  assert.equal(await ask({ origin: 'forwarded' }), true);
  assert.equal(w.dialogs.length, 2, 'the next forwarded login asks again');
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

test('F6b a forwarded login that waited behind a prompt IS let through by the 10-minute window that prompt opened', async () => {
  const modal = unanswered();
  const { w, ask } = await loaded({ answers: [modal.answer] });
  const first = ask();
  await tick();
  const forwarded = ask({ origin: 'forwarded' });
  await tick();

  modal.clickLate(ALLOW_WINDOW);

  assert.equal(await first, true);
  assert.equal(await forwarded, true, 'no answer is left on offer: only the window can have let it through');
  assert.equal(w.dialogs.length, 1, 'the short window is the person\'s own answer, and it covers the forwarded login that waited');
});

test('F7 the log names a forwarded request when it arrives — asked or covered — and never a request with no mark', async () => {
  const { w, ask } = await loaded({ answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  const arrivals = (): number => w.logs.filter((line) => line.endsWith(ARRIVAL)).length;

  await ask();
  await ask({ origin: 'bound' });
  assert.equal(arrivals(), 0, 'nothing is said of a request with no forwarded mark');

  await ask({ origin: 'forwarded' });
  assert.equal(arrivals(), 1, `covered by the 10-minute window, and still written down:\n${w.logs.join('\n')}`);
  assert.equal(w.dialogs.length, 1);
});

test('F8 a forwarded request that is asked is written down too, before its prompt', async () => {
  const { w, ask } = await loaded({ answers: [ALLOW_ONCE] });

  await ask({ origin: 'forwarded' });

  assert.equal(w.dialogs.length, 1);
  assert.equal(w.logs.filter((line) => line.endsWith(ARRIVAL)).length, 1, w.logs.join('\n'));
  assert.equal(ARRIVAL, '"prod": a request marked as forwarded (agent forwarding) — an SSH login as "git" (ssh-connection)', 'the line, written out');
});

test('nothing this suite logged carries key material', () => {
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
