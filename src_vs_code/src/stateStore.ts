import { treeFileOf } from './sharedStateKeys';
import { horizonKey, nodesKey, tombstonesKey } from './stateKeys';
import { TreeNode } from './types';
import { Tombstone, VersionVector } from './versionVector';

/**
 * What the writers of the shared state ask of it: `SharedState` (`sharedState.ts`) in the extension, a plain map in a unit test (#582).
 * `vscode`-free.
 */
export interface StateStore {
  get<T>(key: string): T | undefined;
  get<T>(key: string, fallback: T): T;
  update(key: string, value: unknown): PromiseLike<void>;
  /** Read, change and write as one step that no other window can come between. */
  change?<T>(key: string, of: (now: T | undefined) => T | undefined): Promise<void>;
  /** The same for all keys of one file, in one write. */
  changeFile?(name: string, of: (now: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>): Promise<void>;
}

/** The little a writer of one key needs; the structural stores of the pure modules satisfy it. */
interface OneKeyStore {
  get(key: string): unknown;
  update(key: string, value: never): PromiseLike<void>;
  change?: StateStore['change'];
}

/** Every read-change-write of a shared key goes through here, so a change of another window in between is never lost. */
export async function changeIn<T>(store: OneKeyStore, key: string, of: (now: T | undefined) => T | undefined): Promise<void> {
  await (store.change === undefined ? store.update(key, of(store.get(key) as T | undefined) as never) : store.change<T>(key, of));
}

export interface AccountTree {
  readonly nodes: readonly TreeNode[];
  readonly tombstones: Readonly<Record<string, Tombstone | number>>;
  readonly horizon: VersionVector;
}

export type TreeChange = Partial<AccountTree>;

/** The stored forms of the parts that change; one left out stays as it is. */
export interface StoredTreeChange {
  readonly nodes?: unknown;
  readonly tombstones?: unknown;
  readonly horizon?: unknown;
}

/** One write where the store has files. A plain map takes them one by one, the deletion records first. */
export async function changeTreeIn(store: StateStore, accountId: string, { tombstones, nodes, horizon }: StoredTreeChange): Promise<void> {
  const parts = [[tombstonesKey(accountId), tombstones], [nodesKey(accountId), nodes], [horizonKey(accountId), horizon]] as const;
  const named = parts.filter(([, value]) => value !== undefined);
  if (store.changeFile !== undefined) {
    await store.changeFile(treeFileOf(accountId), (now) => ({ ...now, ...Object.fromEntries(named) }));
    return;
  }
  for (const [key, value] of named) {
    await store.update(key, value);
  }
}
