import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import { ConsentTurns, Refusal, TurnOutcome } from '../consentTurns';

/**
 * The turn each signing request takes at the prompt (#197, E2.3) — C1–C16 of the spec. Pure, so the whole suite
 * runs on the mocked `setTimeout` and a clock the test moves; nothing here waits on a real timer.
 *
 * <p>`work` is a deferred the test settles by hand, which is what lets a test say "the outcome is decided but the
 * modal is still on screen" — the state the whole class exists for.</p>
 */

const BOUND = 1000;
/** A monotonic clock never starts at 0 (a `0` would read as "unset" in too many places). */
const M = 50_000;

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const signal = (): AbortController => new AbortController();

/** A `work` the test settles by hand, remembering how it was called. */
interface Job {
  work: (turn: AbortSignal, leftMs: number) => Promise<string>;
  started: () => boolean;
  turn: () => AbortSignal | undefined;
  leftMs: () => number;
  settle: (value: string) => void;
  fail: (error: Error) => void;
}

function job(): Job {
  let started = false;
  let turn: AbortSignal | undefined;
  let leftMs = -1;
  let settle: (value: string) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const settled = new Promise<string>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return {
    work: (t, left) => {
      started = true;
      turn = t;
      leftMs = left;
      return settled;
    },
    started: () => started,
    turn: () => turn,
    leftMs: () => leftMs,
    settle: (value) => settle(value),
    fail: (error) => fail(error),
  };
}

/** The outcome if it is decided by the time everything ready has run — `'pending'` if not. */
function peek<T>(outcome: Promise<TurnOutcome<T>>): Promise<TurnOutcome<T> | 'pending'> {
  return Promise.race([outcome, new Promise<'pending'>((resolve) => setImmediate(() => resolve('pending')))]);
}

/** A service on the mocked `setTimeout`, with a monotonic clock `advance` moves together with the timers. */
function setup(t: TestContext, options: { bound?: number; maxWaiting?: number } = {}): {
  turns: ConsentTurns;
  advance: (ms: number) => Promise<void>;
  moveClockOnly: (ms: number) => void;
} {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { mono: M };
  return {
    turns: new ConsentTurns(options.bound ?? BOUND, () => clock.mono, options.maxWaiting),
    advance: async (ms) => {
      clock.mono += ms;
      t.mock.timers.tick(ms);
      await tick();
    },
    moveClockOnly: (ms) => {
      clock.mono += ms;
    },
  };
}

const refusal = (kind: Refusal['kind'], first: boolean): Refusal => ({ kind, first });

test('C2 a second request waits, and its turn starts when the first work SETTLES', async (t) => {
  const { turns } = setup(t);
  let applied = false;
  const b = job();
  const seenAtStart: boolean[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = turns.take('k', signal().signal, async () => {
    await held;
    applied = true; // what the first turn writes before it returns — R4
    return 'one';
  });
  const second = turns.take('k', signal().signal, (turn, left) => {
    seenAtStart.push(applied);
    return b.work(turn, left);
  });
  await tick();

  assert.equal(seenAtStart.length, 0, 'the second work did not start beside the first');
  release();
  assert.deepEqual(await first, { kind: 'answered', value: 'one' });
  await tick();
  assert.deepEqual(seenAtStart, [true], 'it started after the first turn had applied its answer');
  b.settle('two');
  assert.deepEqual(await second, { kind: 'answered', value: 'two' });
});

test('C5 the cap counts waiters only: the fifth request is full, the sixth repeats it, a new burst is first again', async (t) => {
  const { turns } = setup(t);
  const jobs = [job(), job(), job(), job()];
  const admitted = jobs.map((j) => turns.take('k', signal().signal, j.work));
  const fifth = turns.take('k', signal().signal, job().work);
  const sixth = turns.take('k', signal().signal, job().work);

  assert.deepEqual(await peek(fifth), refusal('full', true), 'the open turn is not counted: 1 open + 3 waiting fit');
  assert.deepEqual(await peek(sixth), refusal('full', false), 'a burst is one refusal to report');
  assert.equal(await peek(admitted[3]), 'pending', 'the fourth is waiting, not refused');

  // The first turn ends, the second opens (the key stays held): a new burst at the cap is "first" again.
  jobs[0].settle('done 0');
  assert.deepEqual(await admitted[0], { kind: 'answered', value: 'done 0' });
  await tick();
  const refill = turns.take('k', signal().signal, job().work);
  assert.equal(await peek(refill), 'pending', 'the place the first turn left is free');
  assert.deepEqual(await peek(turns.take('k', signal().signal, job().work)), refusal('full', true), 'first again, per open turn');

  for (const [index, j] of jobs.entries()) {
    if (index > 0) {
      await tick();
      j.settle(`done ${index}`);
      assert.deepEqual(await admitted[index], { kind: 'answered', value: `done ${index}` });
    }
  }
});

test('C7 the bound ends the open turn and orphans the slot until the work settles', async (t) => {
  const { turns, advance } = setup(t);
  const [a, b] = [job(), job()];
  const first = turns.take('k', signal().signal, a.work);
  const second = turns.take('k', signal().signal, job().work);
  const third = turns.take('k', signal().signal, job().work);
  await tick();

  await advance(BOUND);

  assert.deepEqual(await peek(first), refusal('timed-out', true), 'the first is refused at once');
  assert.equal(a.turn()?.aborted, true, 'its work is told the turn is over');
  assert.deepEqual(await peek(second), refusal('orphaned', true), 'every waiter is refused now');
  assert.deepEqual(await peek(third), refusal('orphaned', false));
  assert.deepEqual(await peek(turns.take('k', signal().signal, b.work)), refusal('orphaned', false), 'and so is a new request');
  assert.equal(b.started(), false, 'no second modal beside the orphan');
  assert.equal(turns.pending(), 1, 'the key stays held while the orphaned modal is up');

  a.settle('late');
  await tick();
  assert.equal(turns.pending(), 0, 'it frees when the work settles');
  const next = turns.take('k', signal().signal, b.work);
  await tick();
  assert.equal(b.started(), true, 'the next request is shown');
  b.settle('now');
  assert.deepEqual(await next, { kind: 'answered', value: 'now' });
});

