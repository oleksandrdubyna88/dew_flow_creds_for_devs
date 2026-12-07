import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pushLogOver } from '../syncReminder';
import { loadWithVscode } from './vscodeStub';

/**
 * Removing an account removes its last-push record (#160, plan §7). The record is one small `globalState` key per account;
 * left behind it would be a key per account ever added, for ever. Through the real `StorageManager`, the road every other
 * per-account `globalState` key is removed by.
 */

function rig(): { store: Map<string, unknown>; remove(accountId: string): Promise<void>; log: ReturnType<typeof pushLogOver> } {
  const store = new Map<string, unknown>();
  const memento = {
    get: <T>(key: string, fallback?: T): T | undefined => (store.has(key) ? (store.get(key) as T) : fallback),
    update: (key: string, value: unknown): Promise<void> => {
      if (value === undefined) {
        store.delete(key);
      } else {
        store.set(key, JSON.parse(JSON.stringify(value)));
      }
      return Promise.resolve();
    },
  };
  const { StorageManager } = loadWithVscode<{ StorageManager: new (m: unknown, s: unknown) => { removeAccount(id: string): Promise<void> } }>(
    '../storageManager',
    {
      EventEmitter: class {
        event = (): void => {};
        fire(): void {}
      },
      Uri: { file: (p: string): object => ({ fsPath: p }) },
      workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
    },
  );
  const secrets = { get: () => Promise.resolve(undefined), store: () => Promise.resolve(), delete: () => Promise.resolve(), onDidChange: (): void => {} };
  const storage = new StorageManager(memento, secrets);
  return { store, remove: (id) => storage.removeAccount(id), log: pushLogOver(memento) };
}

test('removing an account removes its last-push record and no other account\'s', async () => {
  const { store, remove, log } = rig();
  log.record('gone', { at: 1, trigger: 'background' });
  log.record('kept', { at: 2, trigger: 'manual' });

  await remove('gone');

  assert.equal(log.last('gone'), undefined, 'the removed account\'s record is deleted');
  assert.deepEqual(log.last('kept'), { at: 2, trigger: 'manual' }, 'another account\'s is untouched');
  assert.ok(![...store.keys()].some((k) => k.endsWith('.gone')), [...store.keys()].join(', '));
});
