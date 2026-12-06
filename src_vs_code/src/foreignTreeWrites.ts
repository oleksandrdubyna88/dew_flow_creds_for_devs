import { horizonKey, nodesKey, tombstonesKey } from './stateKeys';

/**
 * What another VS Code window wrote to a profile's tree, found by looking (#439; the change token's second source, audit C4).
 * `vscode`-free.
 *
 * <p>The memento has no change event. `ExtHostMemento` hands back the same object until something writes the key — this
 * window through `update` or another window through the change broadcast — so a value that is not the one seen at the last
 * look was written since. A write of this window's own was already told when it was made; this finds the ones nobody told.</p>
 */
export class ForeignTreeWrites {
  /** The memento values each profile's last look saw: one short array per profile, replaced at each look that found a write. */
  private readonly seen = new Map<string, readonly unknown[]>();

  constructor(private readonly read: (key: string) => unknown) {}

  /** Whether the profile's tree, tombstones or horizon were written since the last look — the first look counts as one — remembering what it saw. */
  found(accountId: string): boolean {
    const refs = [nodesKey, tombstonesKey, horizonKey].map((key) => this.read(key(accountId)));
    const seen = this.seen.get(accountId);
    if (seen !== undefined && refs.every((ref, i) => ref === seen[i])) {
      return false;
    }
    this.seen.set(accountId, refs);
    return true;
  }
}
