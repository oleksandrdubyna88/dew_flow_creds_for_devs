import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { TreeNode } from '../types';

/**
 * One entity's secrets can never land in another entity's slot.
 *
 * <p>SecretStorage keys are built by concatenation — `${accountId}_${entityId}` for a password,
 * and the same with a `:sshPrivateKey` / `:vpnConfig` / `:notes` / … suffix for everything else.
 * Concatenation without an escape is ambiguous, and here the ambiguity is reachable: an entity
 * whose id is `x:sshPrivateKey` produces the key that holds entity `x`'s PRIVATE KEY.</p>
 *
 * <p><b>Entity ids are normally uuids, so no ordinary vault can do this</b> — and accepting a
 * share cannot either, because `shareInbox` gives every accepted entry a fresh local id. But
 * IMPORT and RESTORE write an envelope's nodes with their own ids, so a backup file someone is
 * talked into importing puts an arbitrary id into the tree. Saving that entity's password then
 * overwrites another entity's private key, and reading that key back returns the attacker's
 * password. The vault reports no error at any point.</p>
 *
 * <p>Same trust boundary as the path traversal fixed in `909eaf9` and `3e198a1`, a different
 * mechanism: sanitising a file name does nothing for a keychain key.</p>
 */

type Storage = typeof import('../storageManager');

interface Slots {
  ctor: Storage['StorageManager'];
  /** Every SecretStorage key written, so a collision is visible as a shared key. */
  keys(): string[];
}

function world(): Slots {
  const map = new Map<string, string>();
  const mod = loadWithVscode<Storage>('../storageManager', {
    EventEmitter: class {
      event = (): void => undefined;
      fire(): void {
        /* nothing listens in these tests */
      }
    },
    Uri: { file: (p: string): object => ({ fsPath: p }) },
    workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
  });
  const slots: Slots = { ctor: mod.StorageManager, keys: (): string[] => [...map.keys()] };
  Object.assign(slots, { map });
  return slots;
}

function instance(slots: Slots): {
  storage: InstanceType<Storage['StorageManager']>;
  secrets: Map<string, string>;
} {
  const secrets = new Map<string, string>();
  const memento = new Map<string, unknown>();
  const store = {
    get: (k: string): Promise<string | undefined> => Promise.resolve(secrets.get(k)),
    store: (k: string, v: string): Promise<void> => {
      secrets.set(k, v);
      return Promise.resolve();
    },
    delete: (k: string): Promise<void> => {
      secrets.delete(k);
      return Promise.resolve();
    },
    // The manager subscribes to keychain changes on construction; nothing here fires them.
    onDidChange: (): { dispose(): void } => ({ dispose: (): void => undefined }),
  };
  const state = {
    get: <T>(key: string, fallback?: T): T | undefined =>
      memento.has(key) ? (memento.get(key) as T) : fallback,
    update: (key: string, value: unknown): Promise<void> => {
      memento.set(key, value === null || typeof value !== 'object' ? value : JSON.parse(JSON.stringify(value)));
      return Promise.resolve();
    },
  };
  return {
    storage: new slots.ctor(state as never, store as never) as InstanceType<Storage['StorageManager']>,
    secrets,
  };
}

const entity = (id: string): TreeNode =>
  ({
    id,
    name: id,
    type: 'entity',
    parentId: null,
    details: { id, name: id, kind: 'credential', isSshEnabled: false },
  }) as unknown as TreeNode;

const ACCOUNT = 'a1';

/**
 * The boundary itself: `importBundle` is where an outside id enters.
 *
 * <p>Reached by RESTORE (a file whose PIN someone may have been handed along with it) and by
 * SYNC (an envelope written by whatever can write the sync location). `idQuarantine.ts` decides
 * WHICH ids are renamed and is tested there; what is only true here is that the decision is
 * actually applied at the door, and that an ordinary vault passes through unchanged.</p>
 */

function bundleOf(nodes: TreeNode[], passwords: Record<string, string> = {}): never {
  return { nodes, passwords } as never;
}

test('an imported entity with a dangerous id is RENAMED before it enters the vault', async () => {
  const w = instance(world());

  await w.storage.importBundle(ACCOUNT, bundleOf([entity('x:sshPrivateKey')], { 'x:sshPrivateKey': 'pw' }));

  const ids = w.storage.getNodes(ACCOUNT).map((n) => n.id);
  assert.equal(ids.length, 1);
  assert.notEqual(ids[0], 'x:sshPrivateKey', 'the crafted id reached the vault');
  assert.equal(await w.storage.getPassword(ACCOUNT, ids[0]), 'pw', 'and its password came with it');
});

// ---------------------------------------------------------------- the officer's escrow share

