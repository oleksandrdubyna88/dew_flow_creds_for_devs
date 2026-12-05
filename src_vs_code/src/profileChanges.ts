/**
 * What changed in a profile's local state, told to whoever asked (#257). `vscode`-free, like the storage it serves.
 *
 * <p>Every local write of a profile ends in `StorageManager.touch`, so that is the ONE place that emits: a node write
 * (delete, trash, restore, edit, sync apply), a secret write, an account removal. A subscriber that holds something
 * derived from the vault in memory — the SSH agent holds the private keys it serves — learns here that its copy may be
 * stale, instead of each command that deletes or edits having to remember to tell it.</p>
 *
 * <p>The change carries ids and never a value. `entityId` names a write of that entry's private-key slot, `whole`
 * is a restore or sync apply that replaced the profile's tree and secrets together, and `secretKey` is a write of a
 * keychain slot that this window did not make (another VS Code window of the profile; no account is known then). A
 * change with none of them is a write of the tree only.</p>
 */

/** What a write touched beyond the tree. */
export interface ProfileScope {
  readonly entityId?: string;
  readonly whole?: true;
}

export interface ProfileChange extends ProfileScope {
  /** Absent for a keychain write by another window: only the slot's key is known. */
  readonly accountId?: string;
  readonly secretKey?: string;
}

export type ProfileListener = (change: ProfileChange) => void;

/** The scope of a restore or sync apply. */
export const WHOLE_PROFILE: ProfileScope = Object.freeze({ whole: true });

export class ProfileChanges {
  private readonly listeners = new Set<ProfileListener>();

  /** Subscribe; the answer unsubscribes. */
  on(listener: ProfileListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Tell every listener, in order. A listener that throws never fails the write that caused the change and never
   * stops the next listener: each one is responsible for failing closed on its own.
   */
  emit(change: ProfileChange): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(change);
      } catch {
        // see above — the write has landed; a subscriber's fault is the subscriber's to handle
      }
    }
  }
}
