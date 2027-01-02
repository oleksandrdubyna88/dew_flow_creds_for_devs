import { RevisionHead, revisionHead } from './revisionHistory';
import { ConfigFormat, describeConfigProblem } from './configFormat';
import { resolveKind } from './entityKind';
import { parseFields } from './entityFields';
import { SecretNotYet } from './freshSecrets';
import { siteUrlToOpen } from './siteUrl';
import { carriesAuthenticator } from './entryOpeners';
import { unsealedText } from './secretOpener';
import type { EntityMetadata } from './types';
import type { StorageManager } from './storageManager';
import type { StoredSecret } from './storedSecret';

/**
 * The per-entity answers the tree cannot await while it renders: does this entry keep previous
 * versions, does it have a stored password, is its config body still valid, and — since issue #104 —
 * would its URL open in a browser.
 *
 * <p>They live in SecretStorage, which `getTreeItem` cannot read synchronously — so they are
 * cached on the provider and refreshed at the moments they can change (startup, an edit, an
 * accepted share, a restore, a pulled sync, another window's keychain write). Extracted from
 * `activate()` (audit 2026-08-25, A1) so the two rules that make the cache trustworthy are
 * tests rather than hopes.</p>
 */

/**
 * Key of BOTH per-entity caches — account AND entity, like the keychain key they mirror.
 * A restore can put the same entity ids into two profiles, so an id-only key would let one
 * profile's password flag or revision rows render under the other's entry.
 */
export function entityKey(accountId: string, entityId: string): string {
  return `${accountId}:${entityId}`;
}

/** Where a refresh writes its answers — the tree provider, or a fake in a test. */
export interface EntityFlagTarget {
  readonly historyById: Map<string, RevisionHead[]>;
  readonly passwordIds: Set<string>;
  /**
   * Entries whose *Open Site in Browser* is offered (issue #104): a stored URL that would open, or a
   * PIN-protected credential, whose URL cannot be read without the PIN. An availability HINT — the
   * command re-reads and re-judges the URL when it runs.
   */
  readonly urlIds: Set<string>;
  /**
   * Credentials whose *Copy Login* is offered (#242): a stored login, or a PIN-protected record, whose login cannot be read
   * without the PIN. The same availability HINT as `urlIds`, from the same read; an SSH or VPN entry's login is on the record
   * and needs no walk.
   */
  readonly loginIds: Set<string>;
  /** Config entries whose stored body does not parse as what it claims to be. */
  readonly invalidConfigIds: Set<string>;
  /** Entries with a rotated value waiting beside them for the PIN (`rotationQuarantine.ts`). */
  readonly waitingIds: Set<string>;
  /** Protected entries of which some stored value carries a fingerprint or a security key (#290): *Remove* is offered there. */
  readonly authenticatorIds: Set<string>;
  refresh(): void;
}

/** Just enough of the storage to walk every account's entities. */
export interface EntityFlagSource {
  getAccounts(): readonly { accountId: string }[];
  getNodes(
    accountId: string,
  ): readonly { id: string; type: 'folder' | 'entity'; details?: EntityMetadata }[];
  getHistory(accountId: string, entityId: string): Promise<{ secrets: unknown }[]>;
  getPassword(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getFieldsRaw(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getConfigBody(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
}

/**
 * The format an entry declares, or JSON.
 *
 * <p>Its own function only because the complexity ceiling is four and a `?.` plus a `??` is half
 * of it. The default matters: a config with no format cannot be checked at all, and silently not
 * checking is the one outcome worse than checking against the wrong grammar.</p>
 */
function formatOf(details: EntityMetadata | undefined): ConfigFormat {
  return details?.configFormat ?? 'json';
}

/** The caches that are plain sets of entity keys, swapped in together. */
type FlagSet = 'passwordIds' | 'invalidConfigIds' | 'urlIds' | 'loginIds' | 'waitingIds' | 'authenticatorIds';

const FLAG_SETS: readonly FlagSet[] = ['passwordIds', 'invalidConfigIds', 'urlIds', 'loginIds', 'waitingIds', 'authenticatorIds'];

function replaceAll(target: Set<string>, source: Set<string>): void {
  target.clear();
  for (const key of source) {
    target.add(key);
  }
}

/** A value that another window is still storing keeps its entry without these marks until the next walk, and stops no other entry's. */
function unlessLate(error: unknown): void {
  if (!(error instanceof SecretNotYet)) {
    throw error;
  }
}

/** One entity as the walk sees it — its id and whatever the tree stored about it. */
type FlagNode = { id: string; type: 'folder' | 'entity'; details?: EntityMetadata };

export class EntityFlagsRefresher {
  private running = false;
  private rerunWanted = false;

  constructor(
    private readonly storage: EntityFlagSource,
    private readonly target: EntityFlagTarget,
    /**
     * The entries with a rotated value waiting beside them — `rotationQuarantine.waitingKeys`, which reads the
     * local index and verifies it with one keychain get per LISTED entry. None by default: a walk with no source.
     */
    private readonly waiting: () => Promise<ReadonlySet<string>> = () => Promise.resolve(new Set()),
    private readonly hasAuthenticator: AuthenticatorHint = () => Promise.resolve(false),
  ) {}

  /**
   * Rebuild every cache from the keychain, then repaint.
   *
   * <p>Runs are SERIALIZED: a request that arrives while a walk is in flight sets a rerun flag
   * instead of starting a second walk. Two concurrent walks would race to swap their results,
   * and the loser of that race is whichever finishes last — so a slow walk started BEFORE an
   * edit could overwrite a fast one started after it, and the tree would show pre-edit flags
   * until something else happened to refresh. Coalescing also keeps a burst of mutations from
   * launching a full keychain walk each.</p>
   */
  async refresh(): Promise<void> {
    if (this.running) {
      this.rerunWanted = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.rerunWanted = false;
        await this.walk();
      } while (this.rerunWanted);
    } finally {
      this.running = false;
    }
  }

  private async walk(): Promise<void> {
    const history = new Map<string, RevisionHead[]>();
    const withPassword = new Set<string>();
    const invalidConfigs = new Set<string>();
    const withUrl = new Set<string>();
    const withLogin = new Set<string>();
    const withAuthenticator = new Set<string>();
    for (const [accountId, node] of this.entities()) {
      await this.read(accountId, node, history, withPassword).catch(unlessLate);
      await this.readConfigVerdict(accountId, node, invalidConfigs).catch(unlessLate);
      await this.readFieldHints(accountId, node, withUrl, withLogin);
      await this.readAuthenticator(accountId, node, withAuthenticator);
    }
    // A hint that cannot be read is a hint not given — never a walk that publishes nothing.
    const waiting = new Set(await this.waiting().catch(() => new Set<string>()));
    this.swapIn(history, { passwordIds: withPassword, invalidConfigIds: invalidConfigs, urlIds: withUrl, loginIds: withLogin, waitingIds: waiting, authenticatorIds: withAuthenticator });
  }

  /** A hint like the others: one that cannot be read is not given, and *Remove PIN Protection…* takes the authenticators away too. */
  private async readAuthenticator(accountId: string, node: FlagNode, found: Set<string>): Promise<void> {
    if (node.details?.pinProtected === true && (await this.hasAuthenticator(accountId, node.id).catch(() => false))) {
      found.add(entityKey(accountId, node.id));
    }
  }

  /**
   * Would *Open Site in Browser* or *Copy Login* do anything for this entry? Read for credentials only — the one
   * kind whose save writes the login-and-URL record — so the walk pays one keychain read per
   * credential, for both hints, the order of cost it already pays for the password. A PIN-protected credential is
   * offered both unread: its record is sealed, and the command asks for the PIN the way the viewer does.
   */
  private async readFieldHints(accountId: string, node: FlagNode, withUrl: Set<string>, withLogin: Set<string>): Promise<void> {
    if (resolveKind(node.details) !== 'credential') {
      return;
    }
    const hints = await this.fieldHints(accountId, node);
    if (hints.url) {
      withUrl.add(entityKey(accountId, node.id));
    }
    if (hints.login) {
      withLogin.add(entityKey(accountId, node.id));
    }
  }

  /**
   * A sealed (PIN-protected) record counts as "may open" and "may copy"; an open one is judged by `siteUrl.ts` and by
   * whether it holds a login. Sealed by the mark OR by the envelope: an envelope parsed as login/URL is `{}`, so a record
   * whose mark was lost read "no URL" (found by the per-function reader scan, review of 2026-09-30).
   */
  private async fieldHints(accountId: string, node: FlagNode): Promise<FieldHints> {
    if (node.details?.pinProtected === true) {
      return { url: true, login: true };
    }
    try {
      return judgedFieldHints(await this.storage.getFieldsRaw(accountId, node.id));
    } catch {
      // A HINT that cannot be read is a hint not given — it must not stop the walk publishing every
      // other flag (gate code round, #18). The command reads again, and says what it finds.
      return { url: false, login: false };
    }
  }

  /**
   * Is this config's stored body still what it claims to be?
   *
   * <p><b>Recomputed here, never stored.</b> A body can change without this window editing it —
   * a colleague's sync, an accepted share, a restore — and a verdict written down at save time
   * would then describe a document that is no longer there. The walk already runs at exactly
   * those moments.</p>
   *
   * <p>The keychain read happens ONLY for a config entry. Doing it for every entity would add a
   * cross-process read per row to a vault where almost nothing is a config, and the tree's whole
   * reason for having this cache is that it could not afford those.</p>
   */
  private async readConfigVerdict(
    accountId: string,
    node: FlagNode,
    invalid: Set<string>,
  ): Promise<void> {
    if (resolveKind(node.details) !== 'config') {
      return;
    }
    const body = await this.storage.getConfigBody(accountId, node.id);
    if (describeConfigProblem(formatOf(node.details), judgedText(body)) !== undefined) {
      invalid.add(entityKey(accountId, node.id));
    }
  }

  /** Every entity of every account, with what the tree knows about it. */
  private *entities(): Generator<[string, FlagNode]> {
    for (const account of this.storage.getAccounts()) {
      for (const node of this.storage.getNodes(account.accountId)) {
        if (node.type === 'entity') {
          yield [account.accountId, node];
        }
      }
    }
  }

  private async read(
    accountId: string,
    { id: entityId }: FlagNode,
    history: Map<string, RevisionHead[]>,
    withPassword: Set<string>,
  ): Promise<void> {
    const [revisions, password] = await Promise.all([
      this.storage.getHistory(accountId, entityId),
      this.storage.getPassword(accountId, entityId),
    ]);
    if (revisions.length > 0) {
      // Heads only: the tree needs dates and names, never the old secrets.
      history.set(
        entityKey(accountId, entityId),
        revisions.map((r) => revisionHead(r as never)),
      );
    }
    if (password !== undefined) {
      withPassword.add(entityKey(accountId, entityId));
    }
  }

  /**
   * Publish every answer at once. Swapped at the end rather than cleared at the start, so a
   * repaint landing mid-walk never shows a tree with every flag briefly off.
   */
  private swapIn(history: Map<string, RevisionHead[]>, sets: Record<FlagSet, Set<string>>): void {
    this.target.historyById.clear();
    for (const [key, heads] of history) {
      this.target.historyById.set(key, heads);
    }
    for (const name of FLAG_SETS) {
      replaceAll(this.target[name], sets[name]);
    }
    this.target.refresh();
  }
}

/** Narrowing helper so `activate()` can hand the real storage to the refresher. */
export function entityFlagSource(storage: StorageManager): EntityFlagSource {
  return storage as unknown as EntityFlagSource;
}

/** Whether an entry carries a fingerprint or a security key — a keychain read per slot, so the walk asks for protected entries only. */
export type AuthenticatorHint = (accountId: string, entityId: string) => Promise<boolean>;

export function authenticatorHint(storage: StorageManager): AuthenticatorHint {
  return (accountId, entityId) => carriesAuthenticator(storage, accountId, entityId);
}

/**
 * What a config verdict is ABOUT: the body — or nothing for a SEALED one (entry-PIN plan, D18). The
 * text of a protected config is its wrap, and judging the wrap flagged every protected `.env` as
 * broken for being protected; nothing is judged until the entry is opened, exactly as an empty body
 * is not judged. Both read through `secretOpener.unsealedText`, which answers nothing for a sealed
 * value and the stored text for anything else — what these hints have always judged.
 */
function judgedFieldHints(raw: StoredSecret | undefined): FieldHints {
  const text = unsealedText(raw);
  // Present and nothing to judge is SEALED — a record that "may open" and "may copy", as it always counted.
  if (raw !== undefined && text === undefined) {
    return { url: true, login: true };
  }
  const fields = parseFields(text);
  return { url: siteUrlToOpen(fields.url).ok, login: fields.login !== undefined };
}

/** What a credential's login-and-URL record offers the menu: *Open Site in Browser*, *Copy Login*. */
interface FieldHints {
  readonly url: boolean;
  readonly login: boolean;
}

function judgedText(body: StoredSecret | undefined): string {
  return unsealedText(body) ?? '';
}
