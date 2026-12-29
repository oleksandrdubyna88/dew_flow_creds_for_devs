import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  Clipboard,
  copySecret,
} from '../secretClipboard';

class FakeClipboard implements Clipboard {
  private value = '';

  readText(): Thenable<string> {
    return Promise.resolve(this.value);
  }

  writeText(value: string): Thenable<void> {
    this.value = value;
    return Promise.resolve();
  }

  /** What a different application would see right now. */
  peek(): string {
    return this.value;
  }

  /** Simulates the user copying something else. */
  setExternally(value: string): void {
    this.value = value;
  }
}

/**
 * Every timing test here runs on `node:test`'s mocked `setTimeout`, never on the wall clock.
 *
 * <p>They measure windows of tens of milliseconds, and on real timers a loaded machine that overslept one
 * short wait saw a wipe fire early and failed a full run about once (*copying the same secret again…*,
 * queued for PLAN_wsl_bridge_outlives_its_client.md E5). On the mocked clock time moves only when
 * {@link advance} says so, by exactly that much, so each assertion is about the order of deadlines —
 * the thing under test — and never about how busy the machine was.</p>
 */
function mockedClock(t: TestContext): void {
  t.mock.timers.enable({ apis: ['setTimeout'] });
}

/**
 * Move the mocked clock, then let the wipe that fired finish: its callback starts an async
 * read-then-write of the clipboard, which settles on promise callbacks, not on timers.
 */
async function advance(t: TestContext, ms: number): Promise<void> {
  t.mock.timers.tick(ms);
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test('a secret left untouched is wiped when its time is up', async (t) => {
  mockedClock(t);
  const clipboard = new FakeClipboard();

  await copySecret(clipboard, 'hunter2', 10);
  assert.equal(clipboard.peek(), 'hunter2', 'it must be pastable immediately');

  await advance(t, 9);
  assert.equal(clipboard.peek(), 'hunter2', 'not a millisecond early');
  await advance(t, 1);

  assert.equal(clipboard.peek(), '', 'the secret must not outlive its window');
});

test('a superseded timer never wipes a DIFFERENT secret copied after it', async (t) => {
  mockedClock(t);
  const clipboard = new FakeClipboard();

  await copySecret(clipboard, 'first', 30);
  await copySecret(clipboard, 'second', 300);

  await advance(t, 60);
  assert.equal(clipboard.peek(), 'second', "the first copy's deadline is not the second's");

  await advance(t, 240);
  assert.equal(clipboard.peek(), '', 'and the second keeps its own deadline');
});
