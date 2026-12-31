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
  /** The deactivated accounts, each with the time this window heard it. */
  private readonly known = new Map<string, number>();
  /** Accounts whose last change did not reach the storage: the next answer of the server writes it again. */
  private readonly unsaid = new Set<string>();

  constructor(private readonly secrets: MarkStorage, private readonly log: (message: string) => void = () => undefined) {}

  has(accountId: string): boolean {
    return this.known.has(accountId);
  }

  /** True when this is news: the caller locks then, and only then. */
  add(accountId: string): boolean {
    const news = !this.known.has(accountId);
    this.known.set(accountId, performance.now());
    if (news || this.unsaid.has(accountId)) {
      this.write(accountId, this.secrets.store(BLOCKED_PREFIX + accountId, '1'));
    }
    return news;
  }

  /** The account is active, or it is gone from this computer. An answer to a request that began before the mark was heard is older news. */
  remove(accountId: string, askedAt = Infinity): void {
    const heardAt = this.known.get(accountId);
    if (heardAt === undefined ? this.unsaid.has(accountId) : heardAt < askedAt) {
      this.known.delete(accountId);
      this.write(accountId, this.secrets.delete(BLOCKED_PREFIX + accountId));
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
    const before = this.known.get(accountId);
    try {
      const mark = await this.read(key);
      if (this.known.get(accountId) === before) { // else the server said something newer while this was read
        this.follow(accountId, mark !== undefined);
      }
    } catch (error) {
      this.log(`the mark of a deactivated account could not be read: ${String(error)}`);
    }
  }

  private follow(accountId: string, marked: boolean): void {
    if (marked) {
      // A mark that is known already keeps its time: hearing it again, this window's own write too, is no newer news than an answer.
      this.known.set(accountId, this.known.get(accountId) ?? performance.now());
    } else {
      this.known.delete(accountId);
    }
  }

  /** One more try when the first read fails: a mark that is not seen lets the account in until its server is asked again. */
  private read(key: string): Promise<string | undefined> {
    return Promise.resolve(this.secrets.get(key)).catch(() => this.secrets.get(key));
  }

  private write(accountId: string, work: Thenable<void>): void {
    this.unsaid.delete(accountId);
    work.then(undefined, (error: unknown) => {
      this.unsaid.add(accountId);
      this.log(`the mark of a deactivated account could not be written: ${String(error)}`);
    });
  }
}
