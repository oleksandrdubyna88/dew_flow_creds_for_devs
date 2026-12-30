import { isLockShareKey } from './lockRecord';

/**
 * What changed in a profile's local state, told to whoever asked (#257). `vscode`-free, like the storage it serves.
 *
 * <p>Every local write of a profile ends in `StorageManager.touch`, so that is the ONE place that emits: a node write
 * (delete, trash, restore, edit, sync apply), a secret write, an account removal. A subscriber that holds something
 * derived from the vault in memory — the SSH agent holds the private keys it serves — learns here that its copy may be
 * stale, instead of each command that deletes or edits having to remember to tell it.</p>
 *
 * <p>The change carries ids and never a value. `entityId` names a write of that entry's private-key slot, `whole`
 * is a change of the profile that names no slot (an account's removal, finished here or by a later sweep), and
 * `secretKey` is a write of a keychain slot that this window did not make — or the keychain's word of one it did (no
 * account is known then). A change with none of them is a write of the tree only.</p>
 *
 * <p>`apply` brackets a bundle apply (sync, restore, import): `begins` before its first write and `ended` after its last,
 * also when it failed. Both are tree changes otherwise. Between them the tree and the slots of the account are half
 * written: an entry's details (its PIN mark) can still be the old ones while its slot already holds the new value.</p>
 *
 * <p>`foreign` is a tree write this window was not told of when it was made: another VS Code window wrote the profile's
 * tree, and a look found it later — *Refresh*, a sync cycle, the change token (#439; the memento has no change event).
 * Otherwise a tree change like any other.</p>
 *
 * <p>`removal: 'failed'` is an account removal that threw part-way, before its `whole` was told (#446): the profile
 * may be half wiped. A subscriber that must fail closed on a removal acts on it as on `whole`; to every other one it
 * is a tree change.</p>
 */

/** What a write touched beyond the tree. */
export interface ProfileScope {
  readonly entityId?: string;
  readonly whole?: true;
  readonly apply?: 'begins' | 'ended';
  readonly foreign?: true;
  readonly removal?: 'failed';
}

export interface ProfileChange extends ProfileScope {
  /** Absent for a keychain write by another window: only the slot's key is known. */
  readonly accountId?: string;
  readonly secretKey?: string;
}

export type ProfileListener = (change: ProfileChange) => void;

/** Where a subscriber's own failure goes — the subscriber says, because only it knows whether anything is safe to keep. */
export type FaultReporter = (error: unknown) => void;

/** The scope of a change that names no slot — an account's removal. */
export const WHOLE_PROFILE: ProfileScope = Object.freeze({ whole: true });

/** The scope of an account removal that failed part-way, told before its error is thrown (#446). */
export const REMOVAL_FAILED: ProfileScope = Object.freeze({ removal: 'failed' });

/** The two edges of a bundle apply. */
export const APPLY_BEGINS: ProfileScope = Object.freeze({ apply: 'begins' });
export const APPLY_ENDED: ProfileScope = Object.freeze({ apply: 'ended' });

/** The scope of a tree write another window made, found by a look (#439). */
export const FOREIGN_WRITE: ProfileScope = Object.freeze({ foreign: true });

/** The scope of a profile no longer listed, found by a look: another window removed the account (#439). */
export const FOREIGN_REMOVAL: ProfileScope = Object.freeze({ whole: true, foreign: true });

export class ProfileChanges {
  private readonly listeners = new Map<ProfileListener, FaultReporter>();

  /** Subscribe, saying where this listener's failures are reported; the answer unsubscribes. */
  on(listener: ProfileListener, onFault: FaultReporter): () => void {
    this.listeners.set(listener, onFault);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Tell every listener, in order. A listener that throws never fails the write that caused the change and never
   * stops the next listener — but its failure is REPORTED, to the reporter it subscribed with, because the write has
   * landed and a subscriber that missed it may be holding a stale copy of the vault.
   */
  emit(change: ProfileChange): void {
    for (const [listener, onFault] of [...this.listeners]) {
      try {
        listener(change);
      } catch (error) {
        report(onFault, error);
      }
    }
  }
}

/** A reporter that itself fails is surfaced to the host as an uncaught error — never lost, and never failing the write. */
function report(onFault: FaultReporter, error: unknown): void {
  try {
    onFault(error);
  } catch (reporterError) {
    queueMicrotask(() => {
      throw reporterError;
    });
  }
}

/** A listener of the keychain's events that is not told of the lock the VS Code windows share (#464): that is no entry's secret. */
export function exceptLockShare(listener: (event?: { key?: string }) => void): (event?: { key?: string }) => void {
  return (event) => (isLockShareKey(event?.key) ? undefined : listener(event));
}
