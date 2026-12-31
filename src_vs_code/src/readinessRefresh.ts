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
  /** A row that still says "locked" says nothing until its facts are read. */
  dropLocked(account: A): void;
  repaintRows(): void;
  bar(locked: boolean): void;
  /** Whatever the rows show that only a server can say. It can take seconds. */
  askServers(): Promise<void>;
}

export async function refreshReadinessOf<A extends { readonly accountId: string }>(view: ReadinessView<A>): Promise<void> {
  // Every account by itself: one whose facts are slow, or cannot be read, must not leave the others' rows in the old lock state.
  const rows = view.accounts().map((account) => paintRow(view, account));
  paint(view); // the bar, and the lock on every row: before anything has answered
  // Beside the rows and not after them: what an administrator took away must not stay on the screen because of a keychain.
  const servers = view.askServers().then(() => paint(view));
  const failed = (await Promise.allSettled([...rows, servers])).find((one) => one.status === 'rejected');
  if (failed !== undefined) {
    throw failed.reason;
  }
}

/** The lock is shown without any other fact, so a keychain that waits or fails keeps no row on the old state. */
async function paintRow<A extends { readonly accountId: string }>(view: ReadinessView<A>, account: A): Promise<void> {
  if (view.isLocked()) {
    view.row(account, syncReadiness({ ...NOTHING_KNOWN, isLocked: true }));
  } else {
    view.dropLocked(account);
  }
  const facts = await view.localFacts(account);
  view.row(account, syncReadiness({ ...facts, isLocked: view.isLocked() }));
  paint(view);
}

const NOTHING_KNOWN = { hasLocation: false, hasStoredPin: false, hasSecurityKey: false };

function paint(view: Pick<ReadinessView<never>, 'repaintRows' | 'bar' | 'isLocked'>): void {
  view.repaintRows();
  view.bar(view.isLocked());
}
