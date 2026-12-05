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

/** Where a subscriber's own failure goes — the subscriber says, because only it knows whether anything is safe to keep. */
export type FaultReporter = (error: unknown) => void;

/** The scope of a change that names no slot — an account's removal. */
export const WHOLE_PROFILE: ProfileScope = Object.freeze({ whole: true });

export class ProfileChanges {
  private readonly listeners = new Map<ProfileListener, FaultReporter>();
  /** What each listener says it holds a copy of — a listener that said nothing is taken to hold every slot. */
  private readonly interests = new Map<ProfileListener, (secretKey: string) => boolean>();

  /** Subscribe, saying where this listener's failures are reported and, optionally, which keychain slots it holds a copy of; the answer unsubscribes. */
  on(listener: ProfileListener, onFault: FaultReporter, holds?: (secretKey: string) => boolean): () => void {
    this.listeners.set(listener, onFault);
    if (holds !== undefined) {
      this.interests.set(listener, holds);
    }
    return () => {
      this.listeners.delete(listener);
      this.interests.delete(listener);
    };
  }

  /** Whether any listener holds something derived from this keychain slot: an apply that does not touch it need neither read nor tell it. */
  anyoneHolds(secretKey: string): boolean {
    return [...this.listeners.keys()].some((listener) => this.interests.get(listener)?.(secretKey) ?? true);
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
