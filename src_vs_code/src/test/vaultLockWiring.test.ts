import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LockOrigin } from '../sharedLock';
import type { UnlockOrigin } from '../vaultLock';
import { loadWithVscode } from './vscodeStub';

/** What a person reads when another window locked or unlocked (#464): in every window that follows, also one in the background. */
test('a window says that it followed another one, and says nothing about its own start and its own person', async () => {
  const said: string[] = [];
  const logged: string[] = [];
  const nothing = { dispose: (): void => undefined };
  const { wireSharedLock } = loadWithVscode<typeof import('../vaultLockWiring')>('../vaultLockWiring', {
    window: { state: { focused: false }, showInformationMessage: (text: string) => void said.push(text) },
    workspace: { getConfiguration: () => ({ get: <T>(_key: string, value: T): T => value }) },
  });
  let locked: (origin: LockOrigin) => void = () => undefined;
  let unlocked: (origin: UnlockOrigin) => void = () => undefined;
  const vaultKeys = {
    start: async () => unlocked({ followed: true }), // the vaults were open when this window started
    lockShareChanged: async () => undefined,
    isLocked: () => false,
    clearCache: () => undefined,
    onDidLock: (listener: typeof locked) => ((locked = listener), nothing),
    onDidUnlock: (listener: typeof unlocked) => ((unlocked = listener), nothing),
  };
  const wired = wireSharedLock({
    secrets: { onDidChange: () => nothing },
    vaultKeys,
    blocked: { load: async () => undefined },
    storage: { getAccounts: () => [], onDidChangeProfile: () => () => undefined },
    log: { info: (_source: string, line: string) => void logged.push(line), warn: () => undefined },
  } as never);
  try {
    await wired.started;
    assert.deepEqual(said, []);
    locked({ by: 'elsewhere' });
    unlocked({ followed: true });
    assert.deepEqual([said.length, /locked in another/.test(said[0]), /unlocked in another/.test(said[1])], [2, true, true]);
    locked({ by: 'here' } as LockOrigin);
    unlocked({ followed: false });
    assert.equal(said.length, 2);
    // The log is what tells, after the event, which window was open and why.
    assert.deepEqual(logged, [
      'the vaults are open in this window; another window has them open',
      'this window starts open',
      'the vaults are locked in this window; by: elsewhere',
      'the vaults are open in this window; another window has them open',
      'the vaults are locked in this window; by: here',
      'the vaults are open in this window; unlocked here',
    ]);
  } finally {
    wired.dispose();
  }
});
