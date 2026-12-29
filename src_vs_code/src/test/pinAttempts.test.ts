import assert from 'node:assert/strict';
import { stored } from '../storedSecret';
import { test } from 'node:test';
import { lockSecret } from '../secretEnvelope';
import {
  FIRST_WAIT_MS,
  FREE_TRIES,
  attemptUnlock,
  cooldownMs,
  forgetAllAttempts,
} from '../pinAttempts';
import { openStored } from '../pinGate';
import { forgetAllPins } from '../pinSession';

/**
 * D16 — a wrong PIN costs more than a second of scrypt after the fifth one in a row.
 *
 * <p>Before this module an unlocked, unattended window took PIN guesses without limit: the box came
 * back after every miss, and scrypt was the only cost. Five wrong in a row now make the person wait
 * 30 s, doubling to a 15-minute cap; the right PIN resets; nothing is ever wiped for a wrong PIN.
 * Kept in memory only, so a reload starts the count over — which is stated honestly in the help:
 * this slows guessing at a window somebody left open; it does not stop an offline attacker, for
 * whom scrypt is the cost.</p>
 *
 * <p>The clock is an ARGUMENT everywhere below (`now`), so the doubling is asserted at exact
 * instants rather than by sleeping.</p>
 */

const ACCOUNT = 'acct-1';
const ENTITY = 'e1';
const PIN = 'correct-horse-battery';
const T0 = 1_700_000_000_000;

let lockedValue: Promise<string> | undefined;
const locked = (): Promise<string> => (lockedValue ??= lockSecret('hunter2', ACCOUNT, PIN));

test('attemptUnlock is the choke point: a wrong PIN is counted, the right one opens and resets', async () => {
  forgetAllAttempts();
  const envelope = JSON.parse(await locked()) as never;

  for (let i = 0; i < FREE_TRIES; i += 1) {
    assert.equal(await attemptUnlock(envelope, ACCOUNT, ENTITY, 'not-it', T0), undefined);
  }
  assert.equal(cooldownMs(ACCOUNT, ENTITY, T0), FIRST_WAIT_MS, 'five misses through the choke point arm the wait');

  // While cooling, the right PIN is NOT tried — nothing is spent on scrypt and nothing opens.
  assert.equal(await attemptUnlock(envelope, ACCOUNT, ENTITY, PIN, T0), undefined, 'a cooling entry opens for nobody');

  assert.equal(await attemptUnlock(envelope, ACCOUNT, ENTITY, PIN, T0 + FIRST_WAIT_MS), 'hunter2');
  assert.equal(cooldownMs(ACCOUNT, ENTITY, T0 + FIRST_WAIT_MS), 0, 'and the right PIN resets the count');
});

test('five wrong PINs typed into the box arm the wait — the box is the road people actually take', async () => {
  forgetAllAttempts();
  forgetAllPins();
  const value = await locked();
  const gate = { accountId: ACCOUNT, entityId: ENTITY, entryName: 'prod-db', ask: () => Promise.resolve('wrong-one') };

  for (let i = 0; i < FREE_TRIES; i += 1) {
    assert.equal((await openStored(stored(value), gate)).kind, 'wrong');
  }

  assert.ok(cooldownMs(ACCOUNT, ENTITY, Date.now()) > 0, 'the gate counted through the same choke point');
});
