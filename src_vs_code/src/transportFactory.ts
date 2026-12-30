import * as path from 'node:path';
import { OrgEventsClient } from './orgEventsClient';
import * as vscode from 'vscode';
import { FolderTransport } from './folderTransport';
import { GitTransport } from './gitTransport';
import { GitAuth, parseGitRemote } from './gitRemote';
import { materializePrivateKey } from './keyInstaller';
import { SecretOwner, fieldReadingOf } from './secretOpener';
import { automaticOpenerFor } from './automaticRead';
import { runBounded } from './sshExecRunner';
import { GoogleAuthProvider } from './googleAuthProvider';
import { nasPathFor } from './nasPaths';
import { OrgBackupClient } from './orgBackupClient';
import { OrgMembersClient } from './orgMembersClient';
import { OrgLoginKeyClient } from './orgLoginKeyClient';
import { OrgRecoveryClient } from './orgRecoveryClient';
import type { HearStanding } from './serverStanding';
import { ServerTransport } from './serverTransport';
import { StorageManager } from './storageManager';
import { StoredAccount } from './types';
import { VaultTransport, isCorpServerLocation, isServerLocation } from './vaultTransport';
import { microsoftServerScopes } from './msScopes';
import { ClientConfigCache, defaultConfigFetcher, resolveMicrosoftScope } from './clientConfig';
import { isEmptySecret } from './secretEnvelope';
import type { StoredSecret } from './storedSecret';

/** A git operation that has not finished in two minutes is not going to. */
const GIT_TIMEOUT_MS = 120_000;

/** A deploy key as stored, with the entry that holds it — the entry is what a refusal names. */
interface DeployKey {
  /** As stored — opened only by `usableDeployKey`. */
  readonly key: StoredSecret;
  readonly owner: SecretOwner;
  readonly accountId: string;
}

/**
 * The key, opened by `automaticOpenerFor` — sealed, of an entry that claims a PIN, or damaged, it is
 * refused, and the throw is what the sync failure path says. Damaged is the typed-secrets plan's (T3):
 * until then a damaged wrap's text was materialised as the key, and git failed with nothing saying why.
 */
async function usableDeployKey(storage: StorageManager, found: DeployKey, location: string): Promise<string> {
  const key = fieldReadingOf(await automaticOpenerFor(storage, found.accountId)(found.owner, found.key, undefined));
  if (key.kind !== 'value') {
    const why = key.kind === 'withheld' ? key.reason : `"${found.owner.name}" holds no key.`;
    throw new Error(`${why} It is the deploy key for ${location}, so this sync cannot authenticate with it.`);
  }
  return key.value;
}

/**
 * Resolves the transport for an account's configured location: a folder
 * path stays on the file transport, an `http(s)://` location goes to the
 * Cred Vault Server. Instances are cached per location so a single sync
 * cycle reuses one client.
 */
export class TransportFactory {
  /**
   * What each server says a client needs before it can sign in.
   *
   * <p>Asked once per location. Before this, the Microsoft API scope had to be
   * pasted into every developer's settings.json by hand, and the failure when
   * nobody did was an empty Team with no error at all.</p>
   */
  private readonly clientConfigs = new ClientConfigCache(defaultConfigFetcher);

  private readonly cache = new Map<string, VaultTransport>();

  /** Told by every answer of a server whether the account that asked is active there (#464). */
  onStanding: HearStanding | undefined;
  private readonly hearStanding: HearStanding = (account, active, askedAt) => this.onStanding?.(account, active, askedAt);

  /** One corporate-recovery client per server location, cached like the transports are. */
  private readonly orgClients = new Map<string, OrgRecoveryClient>();

  constructor(
    private readonly storage: StorageManager,
    private readonly googleAuth: GoogleAuthProvider,
    /**
     * Where a git clone may live. Absent means git sync is not wired in this build — a git
     * location is then refused with a sentence saying so, rather than silently treated as a
     * folder path, which would create a directory named after a URL and sync nowhere.
     */
    private readonly storageDir?: string,
  ) {
    // Locations come from settings; drop the cache when they change.
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('credSshManager')) {
        this.cache.clear();
      }
    });
  }

  /** The transport for this account, or undefined when unconfigured. */
  forAccount(account: StoredAccount): VaultTransport | undefined {
    const location = nasPathFor(account);
    return location === undefined ? undefined : this.forLocation(location);
  }

  /**
   * The corporate-recovery client for this account's server, or `undefined` when it does not
   * sync to one.
   *
   * <p>Here rather than in a factory of its own so it reuses `tokenFor` — the Microsoft scope
   * negotiation, the Google id-token path, the fallbacks. A second place that resolves a token
   * for the same server would be a second place to fix the day any of that changes.</p>
   *
   * <p>Corporate recovery exists on the server transport only, which is why this returns
   * undefined for a folder or a git remote rather than a client that would fail on use: there
   * is no server there to relay a share.</p>
   */
  orgRecoveryFor(account: StoredAccount): OrgRecoveryClient | undefined {
    const location = corpServerFor(account);
    if (location === undefined) {
      return undefined;
    }
    const existing = this.orgClients.get(location);
    if (existing !== undefined) {
      return existing;
    }
    const client = new OrgRecoveryClient(location, (a) => this.tokenFor(a), undefined, this.hearStanding);
    this.orgClients.set(location, client);
    return client;
  }

  /** One members client per server location, cached like the recovery clients are. */
  private readonly membersClients = new Map<string, OrgMembersClient>();

  private readonly loginKeyClients = new Map<string, OrgLoginKeyClient>();

  private readonly eventsClients = new Map<string, OrgEventsClient>();

  /**
   * The corporate event-log client for this account's server — the same per-location reuse the
   * members client gets. Nothing for a folder or a git remote: neither records anything, so there
   * is no log to read and the command says so rather than opening an empty tab.
   */
  orgEventsFor(account: StoredAccount): OrgEventsClient | undefined {
    const location = corpServerFor(account);
    if (location === undefined) {
      return undefined;
    }
    const existing = this.eventsClients.get(location);
    if (existing !== undefined) {
      return existing;
    }
    const client = new OrgEventsClient(location, (a) => this.tokenFor(a), undefined, this.hearStanding);
    this.eventsClients.set(location, client);
    return client;
  }

  private readonly backupClients = new Map<string, OrgBackupClient>();

  /**
   * The server-backup client for this account's server — the same per-location reuse.
   *
   * <p>Nothing for a folder or a git remote: there is no server there to take a backup OF, and its
   * own vault is covered by the local snapshot schedule. The command says so rather than opening a
   * tab whose every button would fail.</p>
   */
  orgBackupFor(account: StoredAccount): OrgBackupClient | undefined {
    const location = corpServerFor(account);
    if (location === undefined) {
      return undefined;
    }
    const existing = this.backupClients.get(location);
    if (existing !== undefined) {
      return existing;
    }
    const client = new OrgBackupClient(location, (a) => this.tokenFor(a), undefined, this.hearStanding);
    this.backupClients.set(location, client);
    return client;
  }

  /**
   * The corporate members client for this account's server — roles, the roster, the runtime
   * settings — or `undefined` when it does not sync to one. Beside `orgRecoveryFor` for the same
   * reason that method gives: one `tokenFor`, one place to fix when token resolution changes, and
   * no client for a folder or a git remote, which have no registry to ask.
   */
  /**
   * The login-key client for this account's server — the same per-location reuse the members client
   * gets, so one window holds one client per server rather than one per call.
   */
  orgLoginKeyFor(account: StoredAccount): OrgLoginKeyClient | undefined {
    const location = corpServerFor(account);
    if (location === undefined) {
      return undefined;
    }
    const existing = this.loginKeyClients.get(location);
    if (existing !== undefined) {
      return existing;
    }
    const client = new OrgLoginKeyClient(location, (a) => this.tokenFor(a));
    this.loginKeyClients.set(location, client);
    return client;
  }

  orgMembersFor(account: StoredAccount): OrgMembersClient | undefined {
    const location = corpServerFor(account);
    if (location === undefined) {
      return undefined;
    }
    const existing = this.membersClients.get(location);
    if (existing !== undefined) {
      return existing;
    }
    const client = new OrgMembersClient(location, (a) => this.tokenFor(a), undefined, this.hearStanding);
    this.membersClients.set(location, client);
    return client;
  }

  forLocation(location: string): VaultTransport {
    const existing = this.cache.get(location);
    if (existing !== undefined) {
      return existing;
    }
    const transport = this.build(location);
    this.cache.set(location, transport);
    return transport;
  }

  /**
   * Which transport a location names.
   *
   * <p>Git is asked FIRST, and only about shapes that cannot be anything else — an
   * `ssh://`/`git@host:` address, a `git+` prefix, or a `.git` suffix. `https://host/path`
   * stays a server URL, because guessing wrong there would point an account at the wrong
   * backend and sync it nowhere without saying so.</p>
   */
  private build(location: string): VaultTransport {
    const remote = parseGitRemote(location);
    if (remote !== undefined) {
      const storageDir = this.storageDir;
      if (storageDir === undefined) {
        throw new Error(
          `${location} looks like a git remote, but git sync is not available in this build.`,
        );
      }
      return new GitTransport(
        location,
        remote,
        path.join(storageDir, 'git'),
        (args, options) =>
          runBounded('git', [...args], false, {
            env: options.env,
            cwd: options.cwd,
            timeoutMs: GIT_TIMEOUT_MS,
          }).then((outcome) => ({
            exitCode: outcome.exitCode,
            stdout: outcome.stdout,
            stderr: outcome.stderr,
          })),
        () => this.gitAuth(location, storageDir),
        () => this.storage.getAccounts(),
      );
    }
    return isServerLocation(location)
      ? new ServerTransport(
          location,
          (a) => this.tokenFor(a),
          undefined,
          // Said once per transport, and transports are cached per location — so a server that
          // has moved ahead is mentioned once, not once per sync cycle.
          (message) => void vscode.window.showWarningMessage(`CredsForDevs: ${message}`),
          // The team is asked for with every account; only an account's own server knows whether it is active.
          (account, active, askedAt) => {
            if (nasPathFor(account) === location) {
              this.hearStanding(account, active, askedAt);
            }
          },
        )
      : new FolderTransport(location, () => this.storage.getAccounts());
  }

  /**
   * How git authenticates for this remote.
   *
   * <p>A deploy key stored as an ordinary `sshkey` entry is the preferred path: it is
   * materialized into the same `keys/` directory the SSH paths already use and purge, so no
   * new storage axis is needed. Everything else falls back to whatever the machine's own git
   * is already configured to do — which is what most people already have working.</p>
   *
   * <p>Sync is AUTOMATIC, so a deploy key held by a PIN-protected entry is refused before anything
   * touches the disk (entry-PIN plan, D7): the throw carries the PIN sentence and names the remote,
   * and the sync failure path says it (`syncFailureText` → "Sync for … failed: <this>"). Until 1.12
   * the envelope was materialised as the key, and git failed to authenticate with nothing saying why.</p>
   */
  private async gitAuth(location: string, storageDir: string): Promise<GitAuth> {
    const keyEntityId = vscode.workspace
      .getConfiguration('credSshManager')
      .get<Record<string, string>>('gitDeployKeys', {})[location];
    const found = keyEntityId === undefined ? undefined : await this.findPrivateKey(keyEntityId);
    return found === undefined
      ? { kind: 'inherit' }
      : { kind: 'ssh', keyPath: materializePrivateKey(storageDir, `git-${keyEntityId}`, await usableDeployKey(this.storage, found, location)) };
  }

  /** The stored private key with this entity id, under whichever account holds it, with its entry. */
  private async findPrivateKey(entityId: string): Promise<DeployKey | undefined> {
    for (const account of this.storage.getAccounts()) {
      const key = await this.storage.getPrivateKey(account.accountId, entityId);
      if (key !== undefined && !isEmptySecret(key)) {
        return { key, owner: this.ownerOf(account.accountId, entityId), accountId: account.accountId };
      }
    }
    return undefined;
  }

  /** The entry that holds a deploy key — its name for a refusal, its mark for the PIN rule. */
  private ownerOf(accountId: string, entityId: string): DeployKey['owner'] {
    return this.storage.getNode(accountId, entityId)?.details ?? { id: entityId, name: entityId };
  }

  /** Distinct locations across all account profiles. */
  locations(): string[] {
    const set = new Set<string>();
    for (const account of this.storage.getAccounts()) {
      const location = nasPathFor(account);
      if (location !== undefined) {
        set.add(location);
      }
    }
    return [...set];
  }

  /**
   * Bearer token for a server transport. Microsoft: the access token of the
   * existing session. Google: the id_token kept by our own provider (the
   * server validates Google **id** tokens; Google access tokens are opaque).
   */
  /** The server this account talks to, if it talks to one at all. */
  private async locationConfig(account: StoredAccount) {
    const location = corpServerFor(account);
    return location === undefined ? undefined : this.clientConfigs.forLocation(location);
  }

  // eslint-disable-next-line complexity
  private async tokenFor(account: StoredAccount): Promise<string | undefined> {
    if (account.provider === 'google') {
      return this.googleAuth.getIdToken(account.accountId);
    }
    try {
      // The API scope of the operator's Entra app registration, when configured — the
      // only kind of Microsoft token a server can validate (see msScopes.ts).
      // The server's answer, with the local setting as an override rather than a
      // requirement: an operator who typed a value keeps it, everyone else needs
      // to have configured nothing.
      const advertised = await this.locationConfig(account);
      const apiScope = resolveMicrosoftScope(
        vscode.workspace.getConfiguration('credSshManager').get<string>('microsoftApiScope', ''),
        advertised?.microsoftScope,
      );
      const session = await vscode.authentication.getSession(
        account.provider,
        microsoftServerScopes(apiScope),
        { createIfNone: false, account: { id: account.accountId, label: account.email } },
      );
      return session?.accessToken;
    } catch {
      return undefined;
    }
  }
}

/**
 * The vault server this account syncs to, or nothing. The RULE is `isCorpServerLocation`, in
 * `vaultTransport.ts` where it is a unit test; this is the account lookup around it, which needs
 * VS Code's configuration and therefore cannot be one.
 */
export function corpServerFor(account: StoredAccount): string | undefined {
  const location = nasPathFor(account);
  return location !== undefined && isCorpServerLocation(location) ? location : undefined;
}
