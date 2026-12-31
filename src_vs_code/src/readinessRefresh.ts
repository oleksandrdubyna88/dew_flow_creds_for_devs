import { SyncFacts, SyncReadiness, syncReadiness } from './syncReadiness';

/**
 * What a window shows about each account and about the lock: the rows and the status bar, painted again after anything that may have
 * changed them.
 *
 * <p><b>The lock state is never kept across an await.</b> Runs overlap: a window starts locked and opens milliseconds later, when it reads
 * that another window has the vaults open (#464). A run that remembered "locked" while it waited for the servers painted it over the newer
 * answer, and the bar said "Vault locked" in an open window until something else repainted it. So the lock is asked at every write, and what
 * this computer knows is painted before any server is asked.</p>
 *
 * <p>Pure of `vscode`: what is painted, and the servers, are ports.</p>
 */
export interface ReadinessView<A extends { readonly accountId: string }> {
  accounts(): readonly A[];
  isLocked(): boolean;
  /** What is known about the account on this computer, but for the lock. */
  localFacts(account: A): Promise<Omit<SyncFacts, 'isLocked'>>;
  row(account: A, readiness: SyncReadiness): void;
  repaintRows(): void;
  bar(locked: boolean): void;
  /** Whatever the rows show that only a server can say. It can take seconds. */
  askServers(): Promise<void>;
}

export async function refreshReadinessOf<A extends { readonly accountId: string }>(view: ReadinessView<A>): Promise<void> {
  view.bar(view.isLocked());
  // Every account by itself: one whose facts cannot be read must not leave the others' rows in the old lock state.
  const read = await Promise.allSettled(view.accounts().map((account) => paintRow(view, account)));
  paint(view);
  const failed = read.find((one) => one.status === 'rejected');
  if (failed !== undefined) {
    throw failed.reason;
  }
  await view.askServers();
  paint(view);
}

/** "Locked" is said without any other fact, so a keychain that fails cannot keep a row on "open" after a lock. */
async function paintRow<A extends { readonly accountId: string }>(view: ReadinessView<A>, account: A): Promise<void> {
  if (view.isLocked()) {
    view.row(account, syncReadiness({ ...NOTHING_KNOWN, isLocked: true }));
  }
  const facts = await view.localFacts(account);
  view.row(account, syncReadiness({ ...facts, isLocked: view.isLocked() }));
}

const NOTHING_KNOWN = { hasLocation: false, hasStoredPin: false, hasSecurityKey: false };

function paint(view: Pick<ReadinessView<never>, 'repaintRows' | 'bar' | 'isLocked'>): void {
  view.repaintRows();
  view.bar(view.isLocked());
}
