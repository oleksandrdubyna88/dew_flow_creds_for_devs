import { LOCK_SHARE_PREFIX } from './lockRecord';

/**
 * The accounts an organisation deactivated, known to every VS Code window of this computer (#464).
 *
 * <p>The first window that hears "blocked" from the server locks every window and leaves a mark. While the mark stands, that account is
 * only refused, everywhere: without it each later answer would lock the other accounts, a personal one too, again and again. Any answer
 * that says the account is active takes the mark away. A server that does not answer changes nothing.</p>
 */
export const BLOCKED_PREFIX = `${LOCK_SHARE_PREFIX}blocked.`;

interface MarkStorage {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
}

export class BlockedAccounts {
  private readonly known = new Set<string>();

  constructor(private readonly secrets: MarkStorage, private readonly log: (message: string) => void = () => undefined) {}

  has(accountId: string): boolean {
    return this.known.has(accountId);
  }

  /** True when this is news: the caller locks then, and only then. */
  add(accountId: string): boolean {
    if (this.known.has(accountId)) {
      return false;
    }
    this.known.add(accountId);
    this.write(this.secrets.store(BLOCKED_PREFIX + accountId, '1'));
    return true;
  }

  /** The account is active, or it is gone from this computer. */
  remove(accountId: string): void {
    if (this.known.delete(accountId)) {
      this.write(this.secrets.delete(BLOCKED_PREFIX + accountId));
    }
  }

  /** Read the marks other windows left before this one started. */
  async load(accountIds: readonly string[]): Promise<void> {
    await Promise.all(accountIds.map((id) => this.changed(BLOCKED_PREFIX + id)));
  }

  /** An item of the shared lock changed in the storage. A read that fails changes nothing. */
  async changed(key: string): Promise<void> {
    if (!key.startsWith(BLOCKED_PREFIX)) {
      return;
    }
    const accountId = key.slice(BLOCKED_PREFIX.length);
    try {
      if ((await this.secrets.get(key)) === undefined) {
        this.known.delete(accountId);
      } else {
        this.known.add(accountId);
      }
    } catch (error) {
      this.log(`the mark of a deactivated account could not be read: ${String(error)}`);
    }
  }

  private write(work: Thenable<void>): void {
    work.then(undefined, (error: unknown) => this.log(`the mark of a deactivated account could not be written: ${String(error)}`));
  }
}
