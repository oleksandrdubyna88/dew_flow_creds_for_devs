import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KeyedQueue } from '../keyedQueue';

/**
 * The per-key queue `OneUseLane` and the SSH agent's `ConsentTurns` share (#197, E2.3). Pure: no editor, no clock.
 * K1–K5 of the E2.3 spec; each has a break-it in the story's record (the mutation that turns it red).
 */

/** A job the test settles by hand; `started` says whether the queue has run it yet. */
function job<T = string>(): {
  work: () => Promise<T>;
  started: () => boolean;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let started = false;
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const settled = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    work: () => {
      started = true;
      return settled;
    },
    started: () => started,
    resolve: (value) => resolve(value),
    reject: (error) => reject(error),
  };
}

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

test('K1 jobs of one key run one at a time, in arrival order', async () => {
  const queue = new KeyedQueue();
  const first = job();
  const second = job();
  const third = job();
  const done = [queue.run('k', first.work), queue.run('k', second.work), queue.run('k', third.work)];
  await tick();
  assert.deepEqual([first.started(), second.started(), third.started()], [true, false, false]);

  first.resolve('one');
  await tick();
  assert.deepEqual([first.started(), second.started(), third.started()], [true, true, false]);

  second.resolve('two');
  await tick();
  third.resolve('three');
  assert.deepEqual(await Promise.all(done), ['one', 'two', 'three']);
});

test('K4b a key another job queued behind is not deleted by the one ahead', async () => {
  const queue = new KeyedQueue();
  const first = job();
  const second = job();
  const a = queue.run('k', first.work);
  const b = queue.run('k', second.work);
  first.resolve('a');
  await a;
  assert.equal(queue.size(), 1, 'the second job still owns the key');
  second.resolve('b');
  await b;
  assert.equal(queue.size(), 0);
});
