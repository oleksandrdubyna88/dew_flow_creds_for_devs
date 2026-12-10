import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import type { StoredAccount, TreeNode } from '../types';
import { loadEachWithVscode } from './vscodeStub';

/**
 * The activation sweep reads the stored entries' bindings (`envCollectionRef.sweepAgainstStoredBindings`), and a stored tree is sealed with
 * a device key that only `StorageManager.init()` loads. A read BEFORE `init()` of an account whose slot is already sealed sets
 * `metadataFault`, answers an empty tree, and caches that answer for the slot's current value: the later `init()` clears neither, so the
 * tree stayed empty and sync stopped on the fault (CodeRabbit thread CVGJU of PR #467). So the sweep is asked after `await storage.init()`.
 */

type Memento = { get<T>(key: string, fallback?: T): T | undefined; update(key: string, value: unknown): Promise<void> };

function memento(): Memento {
  const map = new Map<string, unknown>();
  return {
    get: <T>(key: string, fallback?: T): T | undefined => (map.has(key) ? (map.get(key) as T) : fallback),
    update: (key: string, value: unknown): Promise<void> => {
      map.set(key, value !== null && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value);
      return Promise.resolve();
    },
  };
}

function secrets(): { get(k: string): Promise<string | undefined>; store(k: string, v: string): Promise<void>; delete(k: string): Promise<void>; onDidChange(): void; keys(): string[] } {
  const map = new Map<string, string>();
  return {
    keys: () => [...map.keys()],
    get: (k) => Promise.resolve(map.get(k)),
    store: (k, v) => {
      map.set(k, v);
      return Promise.resolve();
    },
    delete: (k) => {
      map.delete(k);
      return Promise.resolve();
    },
    onDidChange: () => {},
  };
}

interface Storage {
  init(): Promise<void>;
  upsertAccount(account: StoredAccount): Promise<void>;
  addNode(accountId: string, node: TreeNode): Promise<void>;
  getAccounts(): readonly { accountId: string }[];
  getNodes(accountId: string): readonly TreeNode[];
  metadataFault: string | undefined;
}

/** What the window's environment collection offers the sweep: its names to a callback, and `delete`. */
interface Collection {
  readonly names: Set<string>;
  forEach(callback: (variable: string) => void): void;
  delete(variable: string): void;
}

interface Windows {
  /** A window over the same profile and keychain: the storage and the module that sweeps, loaded as one graph. */
  open(): { storage: Storage; sweep: (collection: Collection) => string[]; shown: string[] };
}

const ACCOUNT: StoredAccount = { accountId: 'acc-1', email: 'me@x.test', provider: 'google' } as StoredAccount;

function windows(): Windows {
  const state = memento();
  const store = secrets();
  return {
    open: () => {
      const shown: string[] = [];
      const stub = {
        EventEmitter: class {
          event = (): void => {};
          fire(): void {}
        },
        Uri: { file: (p: string): object => ({ fsPath: p }) },
        workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
        window: { showWarningMessage: (text: string): Promise<undefined> => { shown.push(text); return Promise.resolve(undefined); } },
      };
      const [manager, ref] = loadEachWithVscode(['../storageManager', '../envCollectionRef'], stub) as [
        { StorageManager: new (state: unknown, secrets: unknown) => Storage },
        { setEnvCollection(collection: unknown): void; sweepAgainstStoredBindings(storage: Storage): void },
      ];
      const storage = new manager.StorageManager(state, store);
      return {
        storage,
        shown,
        sweep: (collection) => {
          ref.setEnvCollection(collection);
          ref.sweepAgainstStoredBindings(storage);
          return shown;
        },
      };
    },
  };
}

const ENTRY: TreeNode = { id: 'e1', name: 'e1', type: 'entity', parentId: null, details: { id: 'e1', name: 'e1', isSshEnabled: false, envBindings: { password: 'FOO_URL' } } } as TreeNode;

/** The collection of a window's environment: what `forEach` lists and `delete` drops. */
function collectionOf(...list: string[]): Collection {
  const names = new Set(list);
  return { names, forEach: (callback) => names.forEach((name) => callback(name)), delete: (name) => void names.delete(name) };
}

/** The first window seals the tree (its `init` mints the device key and its slot is written sealed); a later window opens the same profile. */
async function sealedProfile(): Promise<Windows> {
  const all = windows();
  const first = all.open().storage;
  await first.init();
  await first.upsertAccount(ACCOUNT);
  await first.addNode(ACCOUNT.accountId, ENTRY);
  return all;
}

test('T41 after init a sealed profile\'s stored bindings are read: a FOO_URL written for a password goes, and no fault is left', async () => {
  const later = (await sealedProfile()).open();
  await later.storage.init();
  const collection = collectionOf('FOO_URL', 'DATABASE_URL');
  later.sweep(collection);
  assert.deepEqual([...collection.names], ['DATABASE_URL'], 'the sweep saw the stored binding of the entry and cleared the name its field refuses');
  assert.equal(later.storage.metadataFault, undefined);
  assert.equal(later.storage.getNodes(ACCOUNT.accountId).length, 1, 'the tree is there');
});

test('T41 the reason: a read of a sealed profile BEFORE init leaves an empty tree and a fault that the later init does not clear', async () => {
  const early = (await sealedProfile()).open();
  early.sweep(collectionOf('FOO_URL'));
  assert.notEqual(early.storage.metadataFault, undefined, 'the read before init set the fault');
  await early.storage.init();
  assert.equal(early.storage.getNodes(ACCOUNT.accountId).length, 0, 'the answer cached before init stays: the tree is empty');
  assert.notEqual(early.storage.metadataFault, undefined, 'and the fault stays');
});

test('T41 activate asks for the sweep only after it awaited init (and a scan that matches nothing proves nothing: both calls are found)', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');
  const init = text.indexOf('await storage.init()');
  const sweep = text.indexOf('sweepAgainstStoredBindings(storage)');
  assert.ok(init > 0, 'the awaited init was not found in extension.ts');
  assert.ok(sweep > 0, 'the sweep call was not found in extension.ts');
  assert.ok(sweep > init, 'the sweep reads the sealed tree before storage.init() loaded the device key');
});
