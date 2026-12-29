import type { StorageManager } from './storageManager';

/** What *Refresh* acts on — the storage, the tree and the shares. */
export interface RefreshDeps {
  readonly storage: Pick<StorageManager, 'catchUpWithOtherWindows'>;
  readonly provider: { refresh(): void };
  readonly sharing: { reload(): Promise<unknown> };
}

/**
 * *Refresh*, the view's title button. `vscode`-free, so the road is under test (`sshAgentOtherWindow.test.ts`).
 *
 * <p>The tree reads the memento afresh, so it already SHOWS what another window wrote; the agent and every other
 * subscriber of the storage hear of it only through the storage's own event. So the writes of other windows are told
 * first — a key whose entry another window deleted or moved to the Trash leaves the agent here, not at its next signature
 * (#439) — and then the tree repaints and the shares reload.</p>
 */
export function refreshView(deps: RefreshDeps): void {
  deps.storage.catchUpWithOtherWindows();
  deps.provider.refresh();
  void deps.sharing.reload();
}
