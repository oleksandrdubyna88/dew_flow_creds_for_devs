import { FOREIGN_REMOVAL, FOREIGN_WRITE, ProfileScope } from './profileChanges';
import { horizonKey, nodesKey, tombstonesKey } from './stateKeys';

/**
 * What another VS Code window wrote to a profile's tree, found by looking (#439; the change token's second source, audit C4).
 * `vscode`-free.
 *
 * <p>The memento has no change event. `ExtHostMemento` hands back the same object until something writes the key — this
 * window through `update` or another window through the change broadcast — so a value that is not the one seen at the last
 * look was written since. A write of this window's own was already told when it was made; this finds the ones nobody told.</p>
 *
 * <p>A removed account is not listed any more, so a look over the listing alone would never see it go. The profiles a
 * look saw before, and those the caller names (the accounts whose keys the SSH agent serves), are compared with the listing:
 * one that is no longer listed is told as removed, once, and forgotten.</p>
 */
export class ForeignTreeWrites {
  /** The memento values each profile's last look saw: one short array per profile, dropped when the profile is told removed. */
  private readonly seen = new Map<string, readonly unknown[]>();

  constructor(private readonly read: (key: string) => unknown) {}

  /**
   * The changes one look finds: each listed profile written since the last look, and each profile seen before or named in
   * `also` that `listed` no longer holds — removed. With `only`, the look is of those trees alone and says nothing of removals
   * (the change token's look at one profile, which need not be listed).
   */
  look(listed: readonly string[], also: readonly string[] = [], only?: readonly string[]): Array<readonly [string, ProfileScope]> {
    const written = (only ?? listed).filter((id) => this.found(id)).map((id) => [id, FOREIGN_WRITE] as const);
    return only === undefined ? [...written, ...this.removed(listed, also)] : written;
  }

  /** The profiles seen before or named in `also` that are no longer listed: told once, then forgotten. */
  private removed(listed: readonly string[], also: readonly string[]): Array<readonly [string, ProfileScope]> {
    const gone = [...new Set([...this.seen.keys(), ...also])].filter((id) => !listed.includes(id));
    gone.forEach((id) => this.seen.delete(id));
    return gone.map((id) => [id, FOREIGN_REMOVAL] as const);
  }

  /** Whether the profile's tree, tombstones or horizon were written since the last look — the first look counts as one — remembering what it saw. */
  private found(accountId: string): boolean {
    const refs = [nodesKey, tombstonesKey, horizonKey].map((key) => this.read(key(accountId)));
    const seen = this.seen.get(accountId);
    if (seen !== undefined && refs.every((ref, i) => ref === seen[i])) {
      return false;
    }
    this.seen.set(accountId, refs);
    return true;
  }
}
