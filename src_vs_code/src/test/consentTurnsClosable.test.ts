import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import { Closing, ConsentTurns, Refusal, TurnOutcome } from '../consentTurns';

/**
 * A turn that can be closed while its second step is up (#280, C23–C26) — the consent queue's `Closing`. Pure, on the
 * mocked `setTimeout` and a clock the test moves, like `consentTurns.test.ts`.
 *
 * <p>The work is built in three phases, so a test can say what is on screen when the bound runs out: the MODAL (a
 * dialog nothing can close — the work has not declared anything), the STEP (`whileClosable`: the list) and the
 * rest of the work after the list answered.</p>
 */

const BOUND = 1000;
const GRACE = 100;
const M = 50_000;
/** What a waiter that arrived this late into the first turn has left when that turn's bound runs out: above the floor. */
const LATE = 300;

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const signal = (): AbortController => new AbortController();
const refusal = (kind: Refusal['kind'], first: boolean): Refusal => ({ kind, first });

function peek<T>(outcome: Promise<TurnOutcome<T>>): Promise<TurnOutcome<T> | 'pending'> {
  return Promise.race([outcome, new Promise<'pending'>((resolve) => setImmediate(() => resolve('pending')))]);
}

function setup(t: TestContext): { turns: ConsentTurns; advance: (ms: number) => Promise<void> } {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { mono: M };
  return {
    turns: new ConsentTurns(BOUND, () => clock.mono, 3, GRACE),
    advance: async (ms) => {
      clock.mono += ms;
      t.mock.timers.tick(ms);
      await tick();
    },
  };
}

interface Gate<T = void> {
  promise: Promise<T>;
  open: (value: T) => void;
  fail: (error: Error) => void;
}

function gate<T = void>(): Gate<T> {
  let open: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

/**
 * A work in three phases the test opens by hand. `obedient`: the step closes itself when the turn aborts, as a list does
 * through its cancellation token; a stubborn step stays up until the test closes it.
 */
function phased(options: { obedient?: boolean } = {}): {
  work: (turn: AbortSignal, leftMs: number, closing: Closing) => Promise<string>;
  turn: () => AbortSignal | undefined;
  modalAnswered: () => void;
  closeList: () => void;
  failList: () => void;
  finish: () => void;
} {
  const modal = gate();
  const list = gate();
  const rest = gate();
  let turn: AbortSignal | undefined;
  return {
    work: async (t, _leftMs, closing) => {
      turn = t;
      await modal.promise;
      try {
        await closing.whileClosable(() => {
          if (options.obedient === true) {
            t.addEventListener('abort', () => list.open(), { once: true });
          }
          return list.promise;
        });
      } catch {
        // a list that failed: the work goes on, which is what `afterPick` does
      }
      await rest.promise;
      return 'done';
    },
    turn: () => turn,
    modalAnswered: () => modal.open(),
    closeList: () => list.open(),
    failList: () => list.fail(new Error('the window is closing')),
    finish: () => rest.open(),
  };
}

/** A work that starts and waits — the waiter. */
function waiter(): { work: () => Promise<string>; started: () => boolean; turn: () => AbortSignal | undefined; settle: () => void } {
  const done = gate();
  let started = false;
  let turn: AbortSignal | undefined;
  return {
    work: () => {
      started = true;
      return done.promise.then(() => 'served');
    },
    started: () => started,
    turn: () => turn,
    settle: () => done.open(),
  };
}

/** The first turn is in its step; a request arrives `LATE` into it and waits behind it. */
async function inTheList(t: TestContext, options: { obedient?: boolean; client?: AbortSignal } = {}) {
  const { turns, advance } = setup(t);
  const first = phased(options);
  const outcome = turns.take('k', options.client ?? signal().signal, first.work);
  await tick();
  first.modalAnswered();
  await tick();
  await advance(LATE);
  const second = waiter();
  const queued = turns.take('k', signal().signal, second.work);
  return { turns, advance, first, outcome, second, queued };
}

test('C23 a waiter behind a closable step at the bound is not refused: the step closes, the slot frees, the waiter is served next', async (t) => {
  const { turns, advance, first, outcome, second, queued } = await inTheList(t, { obedient: true });

  await advance(BOUND - LATE);

  assert.deepEqual(await peek(outcome), refusal('timed-out', true), 'the first request is refused at the bound');
  assert.equal(first.turn()?.aborted, true, 'the step is told the turn is over');
  assert.equal(await peek(queued), 'pending', 'the waiter is NOT refused orphaned: the list is closing');
  const newcomer = turns.take('k', signal().signal, waiter().work);
  assert.equal(await peek(newcomer), 'pending', 'a request that arrives while the list closes is queued too, not refused');
  assert.equal(second.started(), false, 'and no second dialog opens before the work has settled');
  assert.equal(turns.pending(), 1);

  first.finish();
  await tick();
  assert.equal(second.started(), true, 'the waiter\'s turn starts once the first work settled');
  second.settle();
  assert.deepEqual(await queued, { kind: 'answered', value: 'served' });
});

test('C23b the list still closing holds its seat: the waiting cap stays 3 while the grace runs', async (t) => {
  // CodeRabbit on #426: the ended request leaves `live`, so without a held seat a FOURTH request was let in behind a
  // list that had not closed yet — one more than the cap ever allows behind an open turn.
  const { turns, advance, queued } = await inTheList(t, { obedient: false });
  const more = [turns.take('k', signal().signal, waiter().work), turns.take('k', signal().signal, waiter().work)];

  await advance(BOUND - LATE);

  assert.equal(await peek(queued), 'pending', 'the three waiters keep their places while the list closes');
  for (const one of more) {
    assert.equal(await peek(one), 'pending');
  }
  const fourth = turns.take('k', signal().signal, waiter().work);
  assert.deepEqual(await peek(fourth), refusal('full', true), 'a fourth is refused full, as behind an open turn');
});

test('C24 the modal before the step is never closable: the bound orphans the slot, as C7', async (t) => {
  const { turns, advance } = setup(t);
  const first = phased({ obedient: true });
  const outcome = turns.take('k', signal().signal, first.work);
  const behind = turns.take('k', signal().signal, waiter().work);
  await tick();

  await advance(BOUND);

  assert.deepEqual(await peek(outcome), refusal('timed-out', true));
  assert.deepEqual(await peek(behind), refusal('orphaned', true), 'nothing was declared, so a dialog nobody can close orphans');
  first.modalAnswered();
  first.finish();
});

test('C24b the list already answered: the flag is cleared, the bound orphans the slot again', async (t) => {
  const { advance, first, outcome, queued } = await inTheList(t);
  first.closeList();
  await tick();

  await advance(BOUND - LATE);

  assert.deepEqual(await peek(outcome), refusal('timed-out', true));
  assert.deepEqual(await peek(queued), refusal('orphaned', true), 'the work after the list is not closable');
  first.finish();
});

test('C24c a step that fails clears the flag too: the bound orphans afterwards', async (t) => {
  const { advance, first, outcome, queued } = await inTheList(t);
  first.failList();
  await tick();

  await advance(BOUND - LATE);

  assert.deepEqual(await peek(outcome), refusal('timed-out', true));
  assert.deepEqual(await peek(queued), refusal('orphaned', true));
  first.finish();
});

test('C25 a step that ignores the abort is orphaned at the grace: the waiters are refused then, not before', async (t) => {
  const { turns, advance, first, outcome, second, queued } = await inTheList(t);
  await advance(BOUND - LATE);
  assert.deepEqual(await peek(outcome), refusal('timed-out', true));

  await advance(GRACE - 1);
  assert.equal(await peek(queued), 'pending', 'inside the grace the waiter still waits');

  await advance(1);
  assert.deepEqual(await peek(queued), refusal('orphaned', true), 'the list did not close: the slot is orphaned, as for a modal');
  assert.deepEqual(await peek(turns.take('k', signal().signal, waiter().work)), refusal('orphaned', false));
  assert.equal(second.started(), false);

  first.closeList();
  first.finish();
  await tick();
  assert.equal(turns.pending(), 0, 'it frees when the work settles');
});

test('C25b a step that closes inside the grace leaves no timer to orphan the waiter afterwards', async (t) => {
  const { turns, advance, first, outcome, second, queued } = await inTheList(t, { obedient: true });
  await advance(BOUND - LATE);
  assert.deepEqual(await peek(outcome), refusal('timed-out', true));

  first.finish();
  await tick();
  assert.equal(second.started(), true, 'the waiter was served inside the grace');
  await advance(GRACE * 2);

  assert.equal(await peek(queued), 'pending', 'the grace timer is gone: nothing orphans the waiter\'s own turn');
  // A fired grace timer would have orphaned the slot, and a NEW request is refused at arrival by an orphaned slot.
  const newcomer = turns.take('k', signal().signal, waiter().work);
  assert.equal(await peek(newcomer), 'pending', 'a new request is queued, not refused orphaned: no timer fired after the settle');
  second.settle();
  assert.deepEqual(await queued, { kind: 'answered', value: 'served' });
});

test('C26 clear() with the step up resolves the turn and the waiter gone and leaves nothing held', async (t) => {
  const { turns, advance, first, outcome, queued } = await inTheList(t, { obedient: true });

  turns.clear();

  assert.deepEqual(await peek(outcome), refusal('gone', true));
  assert.deepEqual(await peek(queued), refusal('gone', true));
  first.finish();
  await advance(GRACE * 3);
  assert.equal(turns.pending(), 0);
});

test('C26c a client that goes away while the step is up: refused gone, the waiter behind it is not orphaned', async (t) => {
  const client = signal();
  const { turns, first, outcome, second, queued } = await inTheList(t, { obedient: true, client: client.signal });

  client.abort();

  assert.deepEqual(await peek(outcome), refusal('gone', true), 'the client went away while the list was up');
  assert.equal(await peek(queued), 'pending', 'the waiter behind it is not orphaned');
  first.finish();
  await tick();
  assert.equal(second.started(), true);
  assert.equal(turns.pending(), 1);
  second.settle();
  assert.deepEqual(await queued, { kind: 'answered', value: 'served' });
});

test('C26b a step opened on a turn that already ended declares nothing: the slot stays orphaned', async (t) => {
  const { turns, advance } = setup(t);
  const first = phased();
  const outcome = turns.take('k', signal().signal, first.work);
  const behind = turns.take('k', signal().signal, waiter().work);
  await tick();
  await advance(BOUND);
  assert.deepEqual(await peek(outcome), refusal('timed-out', true));
  assert.deepEqual(await peek(behind), refusal('orphaned', true));

  first.modalAnswered();
  await tick();
  await advance(GRACE * 3);

  assert.deepEqual(await peek(turns.take('k', signal().signal, waiter().work)), refusal('orphaned', false), 'still one orphan, one prompt');
  first.closeList();
  first.finish();
  await tick();
  assert.equal(turns.pending(), 0);
});
