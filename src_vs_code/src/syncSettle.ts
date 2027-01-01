import { SecretNotYet } from './freshSecrets';
import type { StorageManager } from './storageManager';
import { MergeResult, ProfileSnapshot, mergeProfiles } from './syncMerge';
import { ProtectionConflict, keepProtectionLosers } from './syncProtection';

/**
 * The part of a sync cycle that replaces the account: snapshot, merge, apply (#578).
 *
 * <p>The apply writes the whole tree and every value, so a result computed from an older state undoes whatever was saved
 * meanwhile. So the change token is read before the snapshot and again under the storage's lease, and only an account
 * that did not move is replaced, in the same turn of the lease. This holds because every write of an account takes the lease
 * and moves the token after its last change, before it lets go. A value that another window stored and this one has not heard of
 * is not read as the old one: the read waits for it (`freshSecrets.ts`).</p>
 *
 * <p>The snapshot and the merge stay outside: they read up to ten keychain values per entry, and every window would wait.</p>
 *
 * <p>Free of `vscode`; the notice about the losers is the caller's.</p>
 */

export type Settled =
  /** `merged` is what the account holds now, and what may be pushed. `token` is from before the snapshot. */
  | (MergeResult & { readonly kind: 'settled'; readonly losers: readonly ProtectionConflict[]; readonly token: string })
  /** The local tree cannot be read (`StorageManager.metadataFault`). */
  | { readonly kind: 'unreadable' }
  /** The account is not listed any more: there is nothing to sync. */
  | { readonly kind: 'removed' }
  /** The account moved on every attempt, or (`why`) another window is still storing a value of it. Nothing was applied and nothing may be pushed. */
  | { readonly kind: 'busy'; readonly why?: string };

type CycleStore = Pick<StorageManager, 'applySnapshot' | 'changeToken' | 'getAccounts' | 'getHistory' | 'getSnapshot' | 'metadataFault' | 'recordRevision' | 'writes'>;

const ATTEMPTS = 3;
/** One save is several writes, some of them after a sealing: a new attempt at once would meet the next of them. */
const PAUSE_MS = 200;

export async function settleAccount(storage: CycleStore, accountId: string, remote: ProfileSnapshot): Promise<Settled> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 0 : PAUSE_MS));
    const settled = await settleOnce(storage, accountId, remote).catch(leftForLater);
    if (settled !== undefined) {
      return settled;
    }
  }
  return { kind: 'busy' };
}

/** A value that is still on its way is news for the next cycle; one whose writer is gone is told like any failure. */
function leftForLater(error: unknown): Settled {
  if (error instanceof SecretNotYet && !error.writerGone) {
    return { kind: 'busy', why: error.message };
  }
  throw error;
}

/** One attempt; `undefined` when the account moved under it. */
async function settleOnce(storage: CycleStore, accountId: string, remote: ProfileSnapshot): Promise<Settled | undefined> {
  // BEFORE the snapshot, on purpose: a write that lands while the snapshot is being read is then seen as a move.
  const token = storage.changeToken(accountId);
  const local = await storage.getSnapshot(accountId);

  // FAIL CLOSED when the local tree could not be read.
  //
  // A sealed metadata slot that will not open yields an EMPTY node list while the tombstone
  // and horizon slots — which are not sealed — survive intact. Merging that is not a no-op:
  // the phantom-rollback guard drops every remote node as "already deleted and collected"
  // (syncMerge: no local node, no local tombstone, covered by the local horizon), so the
  // merge result is empty, `remoteChanged` is true, and the cycle would push the emptied
  // vault over the good one — then the pushed horizon would empty every other machine on its
  // own next cycle. A keychain reset would destroy the vault everywhere.
  //
  // So an unreadable local tree stops the cycle before the merge. The remote is left exactly
  // as it is, which is also the copy the data can be restored from.
  if (storage.metadataFault !== undefined) {
    return { kind: 'unreadable' };
  }
  if (storage.changeToken(accountId) !== token) {
    return undefined; // no need to merge what is old already
  }
  const result = mergeProfiles(local, remote, Date.now());
  return storage.writes.run(async () => {
    if (!storage.getAccounts().some((account) => account.accountId === accountId)) {
      return { kind: 'removed' }; // an apply would bring its data back
    }
    return storage.changeToken(accountId) === token ? { ...result, kind: 'settled', token, losers: await replace(storage, accountId, local, remote, result) } : undefined;
  });
}

/** A protection conflict's losing copy is recorded BEFORE the merge replaces it (§5.9), in the same turn of the lease. */
async function replace(storage: CycleStore, accountId: string, local: ProfileSnapshot, remote: ProfileSnapshot, { merged, localChanged }: MergeResult): Promise<readonly ProtectionConflict[]> {
  const losers = await keepProtectionLosers(storage, accountId, local, remote, merged);
  if (localChanged) {
    await storage.applySnapshot(accountId, merged);
  }
  return losers;
}
