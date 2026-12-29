import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { FakeServer, KEY_ID, keyEntity, manager, realPrivateKey, unanswered, world } from './sshAgentWorld';

const KEY = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
const AUTH = { kind: 'auth' };

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The answer if it comes within half a second, `'slow'` if not — a request queued behind a held modal is slow. */
async function atOnce<T>(promise: Promise<T>): Promise<T | 'slow'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<'slow'>((resolve) => {
    timer = setTimeout(() => resolve('slow'), 500);
  });
  try {
    return await Promise.race([promise, slow]);
  } finally {
    clearTimeout(timer);
  }
}

/** A manager with the key loaded, and `ask()` — one signing request, as the server hands it over. */
async function loaded(options: {
  answers: (string | undefined | Promise<string>)[];
  consentTimeoutMs?: number;
  monotonic?: () => number;
  clock?: () => Date;
  extraKey?: string;
}): Promise<{
  w: ReturnType<typeof world>;
  instance: ReturnType<typeof manager>['instance'];
  ask: (signal?: AbortSignal) => Promise<boolean>;
}> {
  const w = world({ answers: options.answers });
  const keys = { [KEY_ID]: realPrivateKey(), ...(options.extraKey === undefined ? {} : { [options.extraKey]: realPrivateKey() }) };
  const { instance } = manager(w, { keys, consentTimeoutMs: options.consentTimeoutMs, monotonic: options.monotonic, clock: options.clock });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  return { w, instance, ask: (signal) => (w.server() as FakeServer).confirm(KEY, AUTH, undefined, signal) };
}

test('T1 a second request for the same key waits for the open prompt', async () => {
  const m1 = unanswered();
  const { w, ask } = await loaded({ answers: [m1.answer, ALLOW_ONCE] });
  const r1 = ask();
  const r2 = ask();
  await tick();
  assert.equal(w.dialogs.length, 1, 'one modal per key at a time');

  m1.clickLate(ALLOW_ONCE);

  assert.equal(await r1, true);
  assert.equal(await r2, true);
  assert.equal(w.dialogs.length, 2);
  assert.equal(w.presence, 2, 'Allow once authorised only its own signature — the waiting request still asked');
});

test('T13 an answer given across a lock: once, no window, and the message says the vault locked', async () => {
  const m1 = unanswered();
  const { w, instance, ask } = await loaded({ answers: [m1.answer, ALLOW_ONCE] });
  const r1 = ask();

  instance.endAllWindows('the vaults were locked');
  m1.clickLate(ALLOW_WINDOW);

  assert.equal(await r1, true, 'the one signature is allowed');
  assert.match(w.infos[0], /vault was locked, here or in another VS Code window, while you were choosing/);
  assert.equal(await ask(), true);
  assert.equal(w.dialogs.length, 2, 'no window was opened');
});

test('T14 an answer given across Ask for Every Use Again: once, no window, and the message says so', async () => {
  const m1 = unanswered();
  const { w, instance, ask } = await loaded({ answers: [m1.answer, ALLOW_ONCE] });
  const r1 = ask();

  instance.endWindows(KEY_ID);
  m1.clickLate(ALLOW_WINDOW);

  assert.equal(await r1, true);
  assert.match(w.infos[0], /Ask for Every Use Again was used while you were choosing/);
  assert.equal(await ask(), true);
  assert.equal(w.dialogs.length, 2);
});

test('T16 disposing during a queue refuses everything, shows nothing and logs nothing afterwards', async () => {
  const m1 = unanswered();
  // The default bound: nothing here may be refused by TIME — only dispose() can end the open turn and the two waiters.
  const { w, instance, ask } = await loaded({ answers: [m1.answer] });
  const requests = [ask(), ask(), ask()];
  await tick();

  instance.dispose();
  const written = w.logs.length;

  assert.deepEqual(await atOnce(Promise.all(requests)), [false, false, false]);
  m1.clickLate(ALLOW_WINDOW);
  await tick();

  assert.equal(w.logs.length, written, 'no log line after the window closed');
  assert.equal(w.infos.length, 0);
  assert.equal(w.dialogs.length, 1);
});


/** Ways a client's `close` can arrive right after the click: the next macrotask, the one after, a timer. */
const GOES_AWAY_AFTER_THE_CLICK: [string, (abort: () => void) => void][] = [
  ['setImmediate', (abort) => void setImmediate(abort)],
  ['setImmediate twice', (abort) => void setImmediate(() => setImmediate(abort))],
  ['setTimeout 0', (abort) => void setTimeout(abort, 0)],
];

for (const [name, later] of GOES_AWAY_AFTER_THE_CLICK) {
  test(`R4 a client that goes away (${name}) right after the click either loses to the answer or wins entirely`, async () => {
    // The answer is applied in the SAME continuation that checks the turn (`turnStarted`): no macrotask — the
    // client's close, the bound timer — can run between the check and the window. So the request either was answered
    // (signed, window open) or refused (nothing signed, NO window); never refused with a window, never signed without.
    const m1 = unanswered();
    const { w, instance, ask } = await loaded({ answers: [m1.answer] });
    const client = new AbortController();
    const r1 = ask(client.signal);
    await tick();

    m1.clickLate(ALLOW_WINDOW);
    later(() => client.abort());
    const signed = await r1;
    await new Promise((resolve) => setTimeout(resolve, 5));

    const windowOpen = Object.keys(instance.windowsFor('a1', KEY_ID)).length > 0;
    assert.equal(windowOpen, signed, `signed=${signed} but window=${windowOpen}: an answer applied outside its turn`);
    assert.equal(w.infos.length, signed ? 0 : 1, signed ? 'answered: nothing to tell' : 'refused: the click is told it signed nothing');
    instance.dispose();
  });
}
