import assert from 'node:assert/strict';
import { test } from 'node:test';
import { START_WINDOW_MS, failedToStart, shellStartSentence } from '../wslShellStart';
import { loadWithVscode } from './vscodeStub';

/**
 * Finding 5 of the review of 2026-12-06, the owner's follow-up: a WSL window types a composed line into the pinned /bin/sh. When
 * that shell does not start the person is told which distribution and which shell, and may retry.
 */

test('T10 a terminal that ends with a failure code soon after it opened never started its shell; a person closing it, a clean end and a late end did not fail to start', () => {
  assert.equal(failedToStart(1000, 1200, 127), true);
  assert.equal(failedToStart(1000, 1000 + START_WINDOW_MS, 1), true);
  assert.equal(failedToStart(1000, 1000 + START_WINDOW_MS + 1, 1), false, 'late: the shell ran for a while');
  assert.equal(failedToStart(1000, 1200, 0), false, 'clean end');
  assert.equal(failedToStart(1000, 1200, undefined), false, 'closed by the person: no code');
});

test('T10 the sentence names the distribution and the shell, and a window whose distribution is unknown still says what failed', () => {
  assert.match(shellStartSentence('Ubuntu', '/bin/sh'), /\/bin\/sh in the WSL distribution "Ubuntu"/);
  assert.match(shellStartSentence('', '/bin/sh'), /\/bin\/sh in this WSL window/);
  assert.match(shellStartSentence('Ubuntu', '/bin/sh'), /Retry/);
});

interface FakeTerminal {
  exitStatus?: { code: number | undefined };
}

function stubOf(remoteName: string | undefined, answer: string | undefined) {
  const listeners: ((t: unknown) => void)[] = [];
  const errors: { message: string; buttons: string[] }[] = [];
  const stub = {
    env: { remoteName, shell: undefined },
    workspace: { workspaceFolders: [{ uri: { authority: 'wsl+Ubuntu' } }] },
    window: {
      terminals: [],
      onDidCloseTerminal: (listener: (t: unknown) => void) => {
        listeners.push(listener);
        return { dispose: () => void listeners.splice(listeners.indexOf(listener), 1) };
      },
      showErrorMessage: (message: string, ...buttons: string[]) => {
        errors.push({ message, buttons });
        return Promise.resolve(answer);
      },
    },
  };
  return { stub, listeners, errors };
}

test('T10 in a WSL window a terminal that closes at once with a failure code is said, naming the distribution and /bin/sh, and Retry runs the caller again', async () => {
  const { stub, listeners, errors } = stubOf('wsl', 'Retry');
  const { watchComposedStart } = loadWithVscode<{ watchComposedStart: (t: unknown, retry?: () => void) => void }>('../composedStartWatch', stub);
  const terminal: FakeTerminal = {};
  let retried = 0;
  watchComposedStart(terminal, () => void (retried += 1));
  assert.equal(listeners.length, 1);
  terminal.exitStatus = { code: 127 };
  listeners[0](terminal);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /\/bin\/sh in the WSL distribution "Ubuntu"/);
  assert.deepEqual(errors[0].buttons, ['Retry']);
  assert.equal(retried, 1, 'Retry ran the caller again');
  assert.equal(listeners.length, 0, 'the watch ended with the terminal');
});

test('T10 no Retry button when the caller cannot run the same thing again, and nothing is said for another terminal, a clean end or a window that is not WSL', async () => {
  const wsl = stubOf('wsl', undefined);
  const { watchComposedStart } = loadWithVscode<{ watchComposedStart: (t: unknown, retry?: () => void) => void }>('../composedStartWatch', wsl.stub);
  const mine: FakeTerminal = {};
  watchComposedStart(mine);
  wsl.listeners[0]({ exitStatus: { code: 1 } });
  assert.equal(wsl.errors.length, 0, 'another terminal closed');
  mine.exitStatus = { code: 0 };
  wsl.listeners[0](mine);
  assert.equal(wsl.errors.length, 0, 'a clean end');

  const watched = stubOf('wsl', undefined);
  const again = loadWithVscode<{ watchComposedStart: (t: unknown, retry?: () => void) => void }>('../composedStartWatch', watched.stub);
  const failed: FakeTerminal = { exitStatus: { code: 2 } };
  again.watchComposedStart(failed);
  watched.listeners[0](failed);
  assert.deepEqual(watched.errors[0].buttons, []);

  const local = stubOf(undefined, undefined);
  loadWithVscode<{ watchComposedStart: (t: unknown) => void }>('../composedStartWatch', local.stub).watchComposedStart({});
  assert.equal(local.listeners.length, 0, 'a local window is not watched');
});
