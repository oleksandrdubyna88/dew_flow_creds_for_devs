import * as assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { ProfileChange, ProfileChanges } from '../profileChanges';

/** #257: the one event every local write ends in, and what it does with a subscriber that fails. */

test('a listener that throws is reported to its own reporter, and the listeners after it still hear the change', () => {
  const changes = new ProfileChanges();
  const heard: ProfileChange[] = [];
  const faults: unknown[] = [];
  changes.on(
    () => {
      throw new Error('first listener fails');
    },
    (error) => faults.push(error),
  );
  changes.on((change) => heard.push(change), () => assert.fail('the healthy listener has nothing to report'));

  changes.emit({ accountId: 'a1', entityId: 'k' });

  assert.deepEqual(heard, [{ accountId: 'a1', entityId: 'k' }]);
  assert.equal(faults.length, 1);
  assert.match(String(faults[0]), /first listener fails/);
});

test('a reporter that fails is surfaced to the host and fails nothing: the write and the next listener go on', () => {
  const surfaced = mock.method(globalThis, 'queueMicrotask', (_task: () => void) => undefined);
  try {
    const changes = new ProfileChanges();
    const heard: ProfileChange[] = [];
    changes.on(
      () => {
        throw new Error('listener fails');
      },
      () => {
        throw new Error('and so does its reporter');
      },
    );
    changes.on((change) => heard.push(change), () => assert.fail('nothing to report'));

    assert.doesNotThrow(() => changes.emit({ accountId: 'a1' }));

    assert.equal(heard.length, 1, 'the next listener was still told');
    assert.equal(surfaced.mock.callCount(), 1, 'the reporter\'s failure was handed to the host');
    const rethrow = surfaced.mock.calls[0].arguments[0] as () => void;
    assert.throws(rethrow, /and so does its reporter/);
  } finally {
    surfaced.mock.restore();
  }
});

test('a subscription ends when its answer is called', () => {
  const changes = new ProfileChanges();
  const heard: ProfileChange[] = [];
  const stop = changes.on((change) => heard.push(change), () => assert.fail('nothing to report'));

  changes.emit({ accountId: 'a1' });
  stop();
  changes.emit({ accountId: 'a1' });

  assert.equal(heard.length, 1);
});
