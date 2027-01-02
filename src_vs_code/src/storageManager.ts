/* eslint-disable max-lines --
   Just over the 800-line limit since B8 added metadata sealing. One class, one concern
   (the two-tier storage); the next feature that needs room here should extract the
   sealing or the bundle import/export into their own modules instead of growing this. */
import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { ProfileSnapshot } from './syncMerge';
import { rememberedQuarantine } from './idQuarantine';
import { APPLY_BEGINS, APPLY_ENDED, FaultReporter, ProfileChanges, ProfileListener, ProfileScope, REMOVAL_FAILED, WHOLE_PROFILE, exceptLockShare } from './profileChanges';
import { ForeignTreeWrites } from './foreignTreeWrites';
import { SigningKeypair } from './shareSignature';
import { ensureSigningKeypair, readSigningKeypair } from './signingKeyStore';
import { EscrowShareWrap } from './orgEscrowShareWrap';
import { readOrgEscrowShare, writeOrgEscrowShare } from './escrowShareStore';
import { RemoteState, buildDefaultFolders, shouldSeedDefaults } from './defaultFolders';
import { Tombstone, VersionVector, bumpVector, mergeVectors, normalizeTombstone, parseTombstones } from './versionVector';
import { isSelfOrDescendantIn, subtreeOf } from './selectionResolver';
import { Revision } from './revisionHistory';
import { readHistory, writeHistory, writeRevision } from './revisionStore';
import { MetadataError, isSealedMetadata, newMetadataKey, openMetadata, sealMetadata } from './metadataCipher';
import { ExternalSecrets } from './externalBundle';
import { stampKind } from './entityKind';
import { TRASH_FOLDER_NAME, findTrash, restoreTarget } from './trash';
import { ExportOpen, exportSecretsFor } from './exportSecrets';
import { PaymentFields, serializePaymentFields } from './paymentFields';
import { sweepOrphanSecrets, withoutTombstone } from './orphanSweep';
import { LeasedQueue, leasedWrites, sweepWithRetry } from './leasedWrites';
import { EntityCreate, createEntityWithSecrets } from './entityWrite';
import { CleanupPort, clearSecretsPending, isEmptyPending, markSecretsPending, parsePendingCleanup, finishBeforeReuse, removeWithIntent, resumePending } from './pendingCleanup';
import { StoredSecret, carried, stored, storedRead } from './storedSecret';
import { QuarantineStore, forgetHeld, quarantineStore } from './rotationQuarantine';
import { dropVanishedHistory, dropVanishedSecrets, readSecretMaps, secretMapsOf, incomingMaps, storeSecretMaps } from './secretMaps';
import { attachmentSecretKey, configSecretKey, dbConnSecretKey, entitySecretKeys, fieldsSecretKey,
  imageSecretKey, notesSecretKey, paymentSecretKey, privateKeySecretKey, secretKey, totpSecretKey,
  secondSecretKey, vpnConfigSecretKey } from './secretKeys';
import { BackupBundle, EntityMetadata, StoredAccount, TreeNode, isStoredAccount, isTreeNode, withOwnId } from './types';
import { EntityFields, serializeFields } from './entityFields';
import { SecondValues, serializeSecondValues } from './secondValues';
import { ACCOUNTS_KEY, DEVICE_ID_KEY, DEVICE_SEQ_KEY } from './sharedStateKeys';
import { foldTree } from './treeFold';
import { AccountTree, StateStore, TreeChange, changeIn, changeTreeIn } from './stateStore';
import { horizonKey, lastPushKey, nodesKey, siblingOrder, tombstonesKey } from './stateKeys';

/** Account ids that already received their one-time default folder set. */
const SEEDED_KEY = 'credSshManager.defaultsSeeded';

/** SecretStorage slot of the device key that seals the local metadata cache (audit B8). */
export const METADATA_KEY_SLOT = 'credSshManager.metadataKey';


/** Work started and not yet finished — LOCAL, never synced. See `pendingCleanup.ts`. */
const PENDING_KEY = 'credSshManager.pendingCleanup';

/**
 * One account's validated tree, remembered against the memento value it was read from.
 * `children` memoizes `getChildren` per parent for that same value.
 */
interface NodeCacheEntry {
  raw: unknown;
  nodes: readonly TreeNode[];
  /** Keyed by parent id; `null` is the root, as `getChildren` spells it. */
  children: Map<string | null, readonly TreeNode[]>;
  /**
   * Keyed by node id, built with the entry rather than on demand.
   *
   * <p>`getNode` was a linear scan of the whole profile, which was fine while it answered
   * single questions. It stopped being fine when a tree row started asking one per repaint —
   * a folder of 300 entries times a vault of a thousand nodes is a million comparisons per
   * keystroke in the filter box. The map costs one pass over a list that was just built.</p>
   */
  byId: Map<string, TreeNode>;
}

const nodesIn = (plain: unknown): TreeNode[] => (Array.isArray(plain) ? plain.filter(isTreeNode).map(withOwnId) : []);

const horizonIn = (raw: unknown): VersionVector =>
  Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number'));

/**
 * Multi-tenant two-tier storage:
 *  - `globalState`  → account profiles + one flat node list per account; in a window it is the shared state in files (`sharedState.ts`)
 *  - `SecretStorage` → `${accountId}_${entityId}` -> password
 *                      (passwords are never written to globalState)
 *
 * All mutating methods return new arrays/objects; stored data is never
 * mutated in place — and what `getNodes`/`getChildren` hand out is frozen,
 * because it is shared with every other caller until the next write.
 */
export class StorageManager implements vscode.Disposable {
  /**
   * Per-account read cache (audit 2026-08-25, C3).
   *
   * <p>`getNodes` used to validate every stored node on every call, and `getChildren` to filter
   * and sort the whole account per call — the tree filter makes ~43 such calls per keystroke over
   * a thousand entities. The cache is validated by the IDENTITY of the memento's stored value
   * rather than by invalidation hooks: `ExtHostMemento` hands back the same object until
   * something writes the key — this window through `update` (which stores a JSON clone) or
   * another window of the same profile through the change broadcast — so a different reference
   * means a different tree and an equal one means the cache is exact. No mutator has to remember
   * to clear it, and a second window's edit is seen on the very next read.</p>
   */
  private readonly nodeCache = new Map<string, NodeCacheEntry>();

  /**
   * Applying a bundle, removing an account and finishing interrupted work — one at a time, and one
   * WINDOW at a time. Every `await` inside these was a place another could start; a whole round of
   * findings were variants of that fact, and `crossWindowWrites.test.ts` shows the half a per-instance
   * queue cannot reach. `LeasedQueue` is that queue plus the lock (`windowLock.ts`); public for `entryWriter`'s re-check-then-write.</p>
   */
  readonly writes: LeasedQueue;
  /** A rotated value the vault could not store, held beside its entry until the PIN — `rotationQuarantine.ts` alone reaches it. */
  readonly heldRotations: QuarantineStore;

  /**
   * How many times each profile's local state was written through this instance — one half of
   * `changeToken`. Bumped AFTER the write lands, so a token read that raced ahead of a write is
   * older than the write and the next cycle sees the difference.
   */
  private readonly mutations = new Map<string, number>();
  /** Bumped on every SecretStorage change event — including another window's writes. */
  private secretsEpoch = 0;
  /** The tree writes of other windows, found by `catchUpWithOtherWindows` (and so by `changeToken`). */
  private readonly foreign = new ForeignTreeWrites((key) => this.globalState.get<unknown>(key));
  private readonly secretsListener: vscode.Disposable;

  constructor(
    private readonly globalState: StateStore,
    private readonly secrets: vscode.SecretStorage,
    /** The cross-window lease the shared state writes under, or where its lock lives. Absent in tests: a `SerialQueue`. */
    lease?: LeasedQueue | string,
  ) {
    this.writes = lease instanceof LeasedQueue ? lease : leasedWrites(lease);
    this.heldRotations = quarantineStore(secrets, globalState, this.writes);
    // A password written by another window of this profile lands in the keychain without passing through this instance; the change event is the only way to learn of it.
    this.secretsListener = secrets.onDidChange(exceptLockShare((event) => {
      this.secretsEpoch += 1;
      this.changes.emit({ secretKey: event?.key });
    }));
  }

  dispose(): void {
    this.secretsListener.dispose();
  }

  private readonly changes = new ProfileChanges();

  /** Told after every local write of a profile, and of a keychain slot another window wrote — `profileChanges.ts`. */
  onDidChangeProfile(listener: ProfileListener, onFault: FaultReporter): () => void {
    return this.changes.on(listener, onFault);
  }

  // ---------- metadata sealing (audit 2026-08-25, B8) ----------

  /**
   * The device key that seals the node slots in `globalState`. Held in memory after `init`;
   * kept in `SecretStorage`, never derived from a PIN and never synced — so the tree stays
   * readable while the OS session is, and a lost keychain loses only a cache the next sync
   * rebuilds from the encrypted remote.
   */
  private metadataKey: Buffer | undefined;

  /**
   * Why sealed metadata could not be opened, when that has happened — one sentence for the
   * activation path to surface. Reading a faulted slot yields an empty tree, never a throw:
   * an unreadable cache must not take the whole extension down.
   */
  metadataFault: string | undefined;

  /**
   * Load or mint the device key, then seal any plaintext node slots left by earlier versions.
   * Runs once, awaited by `activate` before anything reads a tree: a read that raced a migration would see a slot flip identity mid-render.
   */
  // eslint-disable-next-line complexity
  async init(): Promise<void> {
    const stored = await this.secrets.get(METADATA_KEY_SLOT);
    if (stored !== undefined && Buffer.from(stored, 'base64').length === 32) {
      this.metadataKey = Buffer.from(stored, 'base64');
    } else {
      this.metadataKey = newMetadataKey();
      await this.secrets.store(METADATA_KEY_SLOT, this.metadataKey.toString('base64'));
    }
    for (const account of this.getAccounts()) {
      const slot = nodesKey(account.accountId);
      const raw = this.globalState.get<unknown>(slot);
      if (Array.isArray(raw)) {
        // Legacy plaintext: seal in place. A sealed or absent slot is left exactly as it is —
        // migration must never be the thing that overwrites a slot it could not read.
        await this.globalState.update(slot, sealMetadata(raw, this.metadataKey, slot));
        this.touch(account.accountId);
      }
    }
    this.probeSlots();
  }

  /** Open every sealed slot now, not on the first read: activation and sync must know of a fault before they read an empty tree. */
  private probeSlots(): void {
    this.metadataFault = undefined;
    this.getAccounts().forEach(({ accountId }) => this.openNodesSlot(accountId, this.globalState.get<unknown>(nodesKey(accountId))));
  }

  /** The node array a slot holds — opening the seal when there is one. */
  // eslint-disable-next-line complexity
  private openNodesSlot(accountId: string, raw: unknown): unknown {
    if (!isSealedMetadata(raw)) {
      return raw; // legacy plaintext, or nothing stored yet
    }
    if (this.metadataKey === undefined) {
      this.metadataFault =
        'The credential tree is sealed and init() has not run — this is a wiring bug, not data loss.';
      return [];
    }
    try {
      return openMetadata(raw, this.metadataKey, nodesKey(accountId));
    } catch (error) {
      this.metadataFault =
        error instanceof MetadataError && error.kind === 'wrong-key'
          ? 'The local credential cache could not be opened with this machine’s device key (the OS keychain was reset or restored). The tree will repopulate from the next sync; secrets in the keychain are unaffected.'
          : 'The local credential cache is corrupted and was ignored. The tree will repopulate from the next sync.';
      return [];
    }
  }

  // ---------- change detection (for the sync cycle) ----------

  /**
   * A token that is equal across two calls only when this profile's LOCAL snapshot cannot have
   * changed in between (audit 2026-08-25, C4).
   *
   * <p>Three sources, because three things can move without the others: writes through this
   * instance (the counter), writes to the memento by another window (the reference check on the
   * nodes, tombstones and horizon values), and writes to the keychain by another window (the
   * SecretStorage change event). The sync cycle reads it BEFORE it reads the snapshot and, when
   * neither this token nor the remote bytes have moved since the last cycle that found both sides
   * identical, skips the seven-keychain-reads-per-entity snapshot and the merge entirely. The
   * history secret is deliberately not counted: it is local to this machine and never part of
   * the snapshot.</p>
   */
  changeToken(accountId: string): string {
    this.catchUpWithOtherWindows([], [accountId]);
    return `${this.mutations.get(accountId) ?? 0}.${this.secretsEpoch}`;
  }

  /** What other windows wrote (to `only` these trees, or all) or removed (also the accounts in `also`), told now as `foreign` changes (#439). */
  catchUpWithOtherWindows(also: readonly string[] = [], only?: readonly string[]): void {
    this.foreign.look(this.getAccounts().map((account) => account.accountId), also, only).forEach(([id, scope]) => this.touch(id, scope));
  }

  /** THE one road every local write of a profile ends in: it moves the change token and tells the subscribers. */
  private touch(accountId: string, scope: ProfileScope = {}): void {
    this.mutations.set(accountId, (this.mutations.get(accountId) ?? 0) + 1);
    this.changes.emit({ accountId, ...scope });
  }

  // ---------- account profiles ----------

  getAccounts(): StoredAccount[] {
    const raw = this.globalState.get<unknown>(ACCOUNTS_KEY, []);
    return Array.isArray(raw) ? raw.filter(isStoredAccount) : [];
  }

  getAccount(accountId: string): StoredAccount | undefined {
    return this.getAccounts().find((a) => a.accountId === accountId);
  }

  /** Add a profile, or refresh email/provider when it already exists. */
  upsertAccount(account: StoredAccount): Promise<void> {
    // On the queue with the other three: `finishBeforeReuse` reads and writes the record a removal is
    // midway through, and an upsert landing between a removal's marker and its unlist is exactly the
    // interleaving the queue exists to stop.
    return this.writes.run(() => this.listAccount(account));
  }

  private async listAccount(account: StoredAccount): Promise<void> {
    // An account whose removal was interrupted is finished off BEFORE it is listed again, so what
    // comes back is a clean profile rather than the wreckage of a deletion. See `pendingCleanup.ts`.
    // Read first and await only when there IS one: this runs on every sign-in, and the common path
    // should not gain a turn of the event loop for a case that almost never applies.
    const port = this.cleanupPort();
    if (port.read().accounts.includes(account.accountId)) {
      await finishBeforeReuse(port, account.accountId);
    }
    const accounts = this.getAccounts();
    const exists = accounts.some((a) => a.accountId === account.accountId);
    const next = exists
      ? accounts.map((a) => (a.accountId === account.accountId ? account : a))
      : [...accounts, account];
    await this.globalState.update(ACCOUNTS_KEY, next); // in the lease: nothing came between
  }

  private seededAccountIds(): string[] {
    const raw = this.globalState.get<unknown>(SEEDED_KEY, []);
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  }

  /** Whether this account already received its one-time default folders. */
  hasSeededDefaults(accountId: string): boolean {
    return this.seededAccountIds().includes(accountId);
  }

  /**
   * Create the default folder set for a brand-new account — but ONLY into an
   * empty account that was never seeded before (see `shouldSeedDefaults`). A
   * user who already has data, or who renamed/deleted the defaults, is never
   * touched, and the folders never come back once seeded. Returns true iff
   * folders were created.
   */
  async seedDefaultFolders(accountId: string, remote: RemoteState): Promise<boolean> {
    // Judged and claimed in one turn of the lease: two sign-in flows that both got past the guard, in one window or in two,
    // would each write a full set.
    const claimed = await this.writes.run(async () => {
      const due = shouldSeedDefaults(this.getNodes(accountId).length, this.hasSeededDefaults(accountId), remote);
      await (due ? this.globalState.update(SEEDED_KEY, [...this.seededAccountIds(), accountId]) : undefined);
      return due;
    });
    if (!claimed) {
      return false;
    }
    for (const node of buildDefaultFolders(() => StorageManager.newId())) {
      await this.addNode(accountId, node);
    }
    return true;
  }

  /** Mark, unlist, wipe, unmark — the order and its reasoning are in `accountRemoval.ts`; a failure part-way is told before it is thrown (#446). */
  async removeAccount(accountId: string): Promise<void> {
    await this.writes.run(() => removeWithIntent(this.cleanupPort(), accountId, () => this.unlistAccount(accountId))).catch((error: unknown) => { this.touch(accountId, REMOVAL_FAILED); throw error; });
    this.touch(accountId);
  }

  /** Unlisted, but not gone: its data is still stored, and its own tree still names it. */
  private async unlistAccount(accountId: string): Promise<void> {
    await this.globalState.update(ACCOUNTS_KEY, this.getAccounts().filter((a) => a.accountId !== accountId));
    await this.globalState.update(SEEDED_KEY, this.seededAccountIds().filter((id) => id !== accountId));
  }

  /** Finish every removal a killed window left half-done — idempotent; see `pendingCleanup.ts`. */
  resumeAccountRemovals(): Promise<readonly string[]> {
    return sweepWithRetry(this.writes, () => resumePending(this.cleanupPort()));
  }

  /** This class's half of `pendingCleanup.ts` — the storage the sequencing there acts on. */
  private cleanupPort(): CleanupPort {
    return {
      read: () => parsePendingCleanup(this.globalState.get<unknown>(PENDING_KEY)),
      write: async (next) => {
        await this.globalState.update(PENDING_KEY, isEmptyPending(next) ? undefined : next);
      },
      wipeAccount: (accountId) => this.wipeAccountData(accountId),
      isListed: (accountId) => this.getAccount(accountId) !== undefined,
      liveIds: (accountId) => this.getNodes(accountId).map((n) => n.id),
      forgetSecrets: (a, e) => this.forgetEntitySecrets(a, e, () => this.getNode(a, e) !== undefined),
    };
  }

  /** The secrets named by the still-present tree, then the tree and everything keyed beside it. */
  private async wipeAccountData(accountId: string): Promise<void> {
    for (const node of this.getNodes(accountId).filter((n) => n.type === 'entity')) {
      await this.forgetEntitySecrets(accountId, node.id);
    }
    for (const key of [nodesKey, tombstonesKey, horizonKey, lastPushKey]) {
      await this.globalState.update(key(accountId), undefined);
    }
    this.touch(accountId, WHOLE_PROFILE); // a removal a killed window left half-done ends here too, and the agent hears it (#257)
  }

  /** Delete one key and mark the profile changed. */
  private dropSecret(key: string, accountId: string, scope?: ProfileScope): Promise<void> {
    return this.putSecret(key, accountId, undefined, scope);
  }

  /**
   * Store a value, or DELETE when there is none — the shape six secret kinds share. `setPassword` is
   * the one that does NOT (nothing means KEEP); its own comment and `writeOrderPaths.test.ts` say so.
   * Under the lease, told before it ends: a sync replaces the account only when none of this came between (`syncSettle.ts`).
   */
  private async putSecret(key: string, accountId: string, value: string | undefined, scope?: ProfileScope): Promise<void> {
    await this.writes.run(async () => {
      await (value === undefined || value.length === 0 ? this.secrets.delete(key) : this.secrets.store(key, value));
      this.touch(accountId, scope);
    });
  }

  /** Every keychain key this entity owns (its held rotation too), gone — safe for a failed CREATE: the id is new. */
  async forgetEntitySecrets(accountId: string, entityId: string, stopIf?: () => boolean): Promise<void> {
    for (const key of entitySecretKeys(accountId, entityId)) {
      if (stopIf?.() === true) {
        return; // The entity came back mid-sweep — see `CleanupPort.forgetSecrets`.
      }
      await this.secrets.delete(key);
    }
  }

  // ---------- structure (globalState, per account) ----------

  /** The cache entry for this account's CURRENT memento value, built when the value is new. */
  private nodeEntry(accountId: string): NodeCacheEntry {
    const raw = this.globalState.get<unknown>(nodesKey(accountId));
    const cached = this.nodeCache.get(accountId);
    if (cached !== undefined && cached.raw === raw) {
      return cached;
    }
    const plain = this.openNodesSlot(accountId, raw);
    const nodes = Object.freeze(nodesIn(plain));
    const entry: NodeCacheEntry = {
      raw,
      nodes,
      children: new Map(),
      // Built back to front so the FIRST of a duplicated id wins, the way the linear scan did.
      byId: new Map(nodes.map((node): [string, TreeNode] => [node.id, node]).reverse()),
    };
    this.nodeCache.set(accountId, entry);
    return entry;
  }

  /** Every node of one profile, validated — frozen, shared until the next write. */
  getNodes(accountId: string): readonly TreeNode[] {
    return this.nodeEntry(accountId).nodes;
  }

  getNode(accountId: string, id: string): TreeNode | undefined {
    return this.nodeEntry(accountId).byId.get(id);
  }

  /** Present, absent, or unknowable — a `metadataFault` makes every node read as missing. */
  nodePresence(accountId: string, id: string): 'present' | 'absent' | 'unknown' {
    if (this.metadataFault !== undefined) {
      return 'unknown';
    }
    return this.getNode(accountId, id) === undefined ? 'absent' : 'present';
  }

  /** Create an entity with the sweep held off — `entityWrite.ts` explains why that is required. */
  runCreate(create: EntityCreate): Promise<void> {
    return this.writes.run(() => createEntityWithSecrets(create));
  }

  /** Put an id into the sweep's record, or take it back out — see `pendingCleanup.ts`. */
  deferSecretCleanup(accountId: string, entityId: string): Promise<void> {
    const port = this.cleanupPort();
    return port.write(markSecretsPending(port.read(), accountId, [entityId]));
  }

  endSecretCleanup(accountId: string, entityId: string): Promise<void> {
    const port = this.cleanupPort();
    const pending = port.read();
    const rest = (pending.secrets[accountId] ?? []).filter((id) => id !== entityId);
    return port.write(markSecretsPending(clearSecretsPending(pending, accountId), accountId, rest));
  }

  /** The sorted children of one position (`null` = root) — frozen, shared until the next write. */
  getChildren(accountId: string, parentId: string | null): readonly TreeNode[] {
    const entry = this.nodeEntry(accountId);
    const hit = entry.children.get(parentId);
    if (hit !== undefined) {
      return hit;
    }
    const sorted = Object.freeze(
      entry.nodes.filter((n) => (n.parentId ?? null) === parentId).sort(siblingOrder),
    );
    entry.children.set(parentId, sorted);
    return sorted;
  }

  /** Persistent per-install device id (created once). */
  private async deviceId(): Promise<string> {
    await changeIn<string>(this.globalState, DEVICE_ID_KEY, (id) => (id === undefined || id.length === 0 ? crypto.randomUUID() : id));
    return this.globalState.get<string>(DEVICE_ID_KEY) ?? '';
  }

  /**
   * One change of an account's tree, its deletion records and its horizon: read, changed and written in one turn of the lease, in ONE
   * write, so a killed window cannot leave a deletion without its tombstone. Every version it gives out is a new number of this
   * device: the number is stored before the tree that carries it, and is above what the horizon, and `seen`, already saw (#582).
   */
  private changeTree(accountId: string, of: (now: AccountTree, next: (v: VersionVector | undefined) => VersionVector) => Partial<AccountTree>, seen: VersionVector = {}): Promise<void> {
    return this.writes.run(async () => {
      const now: AccountTree = { nodes: this.getNodes(accountId), tombstones: this.getTombstones(accountId), horizon: this.getHorizon(accountId) };
      const device = await this.deviceId();
      let seq = Math.max(this.globalState.get<number>(DEVICE_SEQ_KEY) ?? 0, mergeVectors(now.horizon, seen)[device] ?? 0);
      const changed = of(now, (v) => bumpVector(v ?? {}, device, (seq += 1)));
      await changeIn<number>(this.globalState, DEVICE_SEQ_KEY, () => seq);
      await this.saveTree(accountId, { ...changed, horizon: mergeVectors(mergeVectors(now.horizon, seen), { [device]: seq }) });
    });
  }

  /** Stamp a node with a fresh version-vector component + updatedAt. */
  private stampVector(node: TreeNode, next: (v: VersionVector | undefined) => VersionVector): TreeNode {
    const v = next(node.v);
    // The kind is stamped HERE, with the version, because this is the one line every local
    // write already passes through (audit A4) — a per-call-site stamp is a stamp the next
    // call site forgets. `stampKind` also keeps the legacy flags in step for older machines
    // and refuses a burn policy that could never fire for the kind.
    const details = node.details === undefined ? undefined : stampKind(node.details);
    return { ...node, details, updatedAt: Date.now(), v };
  }

  async addNode(accountId: string, node: TreeNode): Promise<void> {
    // createdAt is set here and never again — updateNode's stamp only moves updatedAt,
    // so "when was this made" survives every later edit. A node arriving with one
    // already set (an import, an accepted share) keeps the origin date it came with.
    const created = { ...node, createdAt: node.createdAt ?? Date.now() };
    await this.changeTree(accountId, ({ nodes, tombstones }, next) => ({ nodes: [...nodes, this.stampVector(created, next)], tombstones: withoutTombstone(tombstones, created.id) }));
  }

  /** REPLACES the node — for a caller that genuinely has the whole new one, which since 2026-09-06
   *  is `shareInbox.ts` alone: an accepted share is the record now. Everyone else wants
   *  `updateNodeFields`, because a whole node read earlier erases whatever landed in between. */
  async updateNode(accountId: string, updated: TreeNode): Promise<void> {
    await this.changeTree(accountId, ({ nodes }, next) => {
      const stamped = this.stampVector(updated, next);
      return { nodes: nodes.map((n) => (n.id === stamped.id ? stamped : n)) };
    });
  }

  /** Fields INSIDE `details`, merged at write time, so a field another window changed survives —
   *  which `updateNodeFields` cannot promise when a caller rebuilds `details` from a snapshot. A
   *  field NAMED with `undefined` still clears; one left out is left alone. */
  async updateDetailsFields(accountId: string, id: string, fields: Partial<EntityMetadata>): Promise<void> {
    await this.writes.run(async () => {
      const was = this.getNode(accountId, id)?.details;
      await (was === undefined ? Promise.resolve() : this.updateNodeFields(accountId, id, { details: { ...was, ...fields } }));
    });
  }

  /** Move a node under a new parent (null = root). Caller validates cycles. */
  async moveNode(accountId: string, id: string, newParentId: string | null): Promise<void> {
    await this.updateNodeFields(accountId, id, { parentId: newParentId });
  }

  /** Some fields of a node, composed at WRITE time — so a change that landed in between survives,
   *  which `updateNode` cannot promise. A PATCH, never a merge: a field the person CLEARED stays
   *  cleared. A FUNCTION patch is evaluated inside the lease, on the node as it is then (the PIN
   *  mark and its `pinEpoch` move in one write). */
  async updateNodeFields(accountId: string, id: string, patch: Partial<TreeNode> | ((node: TreeNode) => Partial<TreeNode>)): Promise<void> {
    // Behind the lease, so the read and the write cannot be split by ANOTHER WINDOW either. Safe to
    // nest since `leasedQueue.ts` learned it is already held — without that this deadlocks, because
    // `createEntityWithSecrets` runs in here too.
    await this.changeTree(accountId, ({ nodes }, next) => ({
      nodes: nodes.map((n) => (n.id === id ? this.stampVector({ ...n, ...(typeof patch === 'function' ? patch(n) : patch) }, next) : n)),
    }));
  }

  /**
   * Move a node into the account's trash, creating the trash on first use.
   *
   * <p><b>Deliberately not part of `deleteNodeRecursive`.</b> That method is the one real
   * deletion — tombstone, every secret key, the revision history — and `burnOnUse`,
   * `entityExpiry` and `ephemeralSweeper` depend on it staying that way. An entry that promised
   * to destroy itself must not quietly become an entry sitting in a folder, still working. So
   * this is a MOVE, it syncs as a move, and restoring is moving back.</p>
   *
   * <p>Returns the trash folder, so a caller can tell the person where the thing went.</p>
   */
  async moveToTrash(accountId: string, id: string): Promise<TreeNode> {
    const trash = await this.ensureTrash(accountId);
    // Moving the trash into itself, or a folder into its own descendant, is refused by leaving
    // it where it is: `deleteNodeRecursive` is the only way to remove the trash itself.
    if (id !== trash.id) {
      // One write for the move AND where it came from — a crash between two could not leave
      // an entry in the trash that has forgotten its folder.
      // Read and write in ONE leased turn, or another window moves the entry between them and the
      // trash remembers the wrong folder. Nesting is safe: the lease knows it is already held.
      await this.writes.run(async () => {
        const from = this.getNode(accountId, id)?.parentId ?? null;
        await this.updateNodeFields(accountId, id, { trashedFrom: from, parentId: trash.id });
      });
    }
    return trash;
  }

  /**
   * *Restore*: back to the folder it was deleted from (`restoreTarget` — the root when that
   * folder is gone or is itself in the trash). Returns the folder it went to, `undefined` when
   * there is nothing to restore.
   */
  async restoreFromTrash(accountId: string, id: string): Promise<TreeNode | null | undefined> {
    if (this.getNode(accountId, id) === undefined) {
      return undefined;
    }
    // One leased turn: the target is computed FROM the tree, so a tree that moved between the
    // decision and the write puts the entry back in the wrong place. (A reviewer's finding.)
    const target = await this.writes.run(async () => {
      const at = this.getNode(accountId, id);
      const to = at === undefined ? null : restoreTarget(at, (n) => this.getNode(accountId, n));
      await this.updateNodeFields(accountId, id, { trashedFrom: undefined, parentId: to });
      return to;
    });
    return target === null ? null : this.getNode(accountId, target);
  }

  /** The account's trash, made on the first delete rather than seeded into every new vault. */
  async ensureTrash(accountId: string): Promise<TreeNode> {
    const existing = findTrash(this.getNodes(accountId));
    if (existing !== undefined) {
      return existing;
    }
    const trash: TreeNode = {
      id: StorageManager.newId(),
      name: TRASH_FOLDER_NAME,
      type: 'folder',
      parentId: null,
      isTrash: true,
    };
    await this.addNode(accountId, trash);
    return trash;
  }

  /** Set or clear how long the trash keeps what is in it. */
  async setTrashRetention(accountId: string, days: number | undefined): Promise<void> {
    const trash = await this.ensureTrash(accountId);
    await this.updateNodeFields(accountId, trash.id, { trashRetentionDays: days });
  }

  /** What a window of an older version left of this account in `globalState`, taken over (`treeFold.ts`, `sharedStateCopy.ts`). */
  async foldOlderTree(accountId: string, old: Readonly<Record<string, unknown>>): Promise<void> {
    const nodes = nodesIn(this.openNodesSlot(accountId, old[nodesKey(accountId)]));
    if (this.metadataFault !== undefined) {
      throw new Error(this.metadataFault); // not "empty": it is folded in when it can be read
    }
    const tree = { nodes, tombstones: parseTombstones(old[tombstonesKey(accountId)]), horizon: horizonIn(old[horizonKey(accountId)]) };
    const device = await this.deviceId();
    await this.changeTree(accountId, (now, next) => foldTree(now, tree, device, next), tree.horizon);
  }

  /** An account an older window removed: unlisted, its tree kept. */
  unlist(accountId: string): Promise<void> {
    return this.writes.run(() => this.unlistAccount(accountId));
  }

  /** True when `nodeId` is `ancestorId` itself or sits anywhere below it. */
  isSelfOrDescendant(accountId: string, ancestorId: string, nodeId: string): boolean {
    // One ancestor walk for the whole extension — the selection resolver needs the same
    // one, and two copies would drift the first time a tree shape surprised either.
    return isSelfOrDescendantIn(this.getNodes(accountId), ancestorId, nodeId);
  }

  /**
   * Delete a node and (for folders) its whole subtree, including every
   * affected entity's secret. Returns the names of removed nodes.
   */
  async deleteNodeRecursive(accountId: string, id: string): Promise<string[]> {
    // THE ORDER IS THE GUARANTEE: tombstone, then node, then secrets — the tombstone is both the
    // sync record and the only durable list of ids that had secrets. See `orphanSweep.ts`.
    let removed: readonly TreeNode[] = [];
    await this.changeTree(accountId, ({ nodes, tombstones }, next) => {
      removed = subtreeOf(nodes, id);
      const toDelete = new Set(removed.map((n) => n.id));
      const deletedAt = Date.now(); // a VERSIONED event, so the deletion wins over the node it removes
      const added = Object.fromEntries(removed.map((n) => [n.id, { deletedAt, v: next(n.v) }]));
      return { nodes: nodes.filter((n) => !toDelete.has(n.id)), tombstones: { ...tombstones, ...added } };
    });
    // One turn of the lease per entry: a big folder is a thousand keychain calls, and an entry that came back meanwhile keeps its values.
    for (const n of removed.filter((one) => one.type === 'entity')) {
      await this.writes.run(() => this.forgetEntitySecrets(accountId, n.id, () => this.getNode(accountId, n.id) !== undefined));
    }
    return removed.map((n) => n.name);
  }

  /** Keychain keys a half-finished deletion left behind — reasoning in `orphanSweep.ts`. */
  sweepOrphanSecrets(accountId: string): Promise<{ deleted: number; checked: number }> {
    return sweepOrphanSecrets(
      this.secrets,
      accountId,
      Object.keys(this.getTombstones(accountId)),
      this.getNodes(accountId).map((n) => n.id),
    );
  }

  // ---------- deletion tombstones (for sync merge) ----------

  getTombstones(accountId: string): Record<string, Tombstone> {
    return parseTombstones(this.globalState.get<unknown>(tombstonesKey(accountId), {}));
  }

  getHorizon(accountId: string): VersionVector {
    return horizonIn(this.globalState.get<unknown>(horizonKey(accountId)));
  }

  // ---------- secrets (SecretStorage, tenant-scoped) ----------

  getPassword(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(secretKey(accountId, entityId)));
  }

  async setPassword(accountId: string, entityId: string, password: StoredSecret | undefined): Promise<void> {
    if (password === undefined || carried(password).length === 0) {
      return; // empty input means "keep whatever is stored" — the ONE setter that works this way
    }
    await this.putSecret(secretKey(accountId, entityId), accountId, carried(password));
  }

  deletePassword(accountId: string, entityId: string): Promise<void> {
    return this.dropSecret(secretKey(accountId, entityId), accountId);
  }

  // ---------- share signing identity (SecretStorage, per account) ----------

  /** This account's signing keypair — see `signingKeyStore.ts` for why it never syncs. */
  signingKeypair(accountId: string): Promise<SigningKeypair | undefined> {
    return readSigningKeypair(this.secrets, accountId);
  }

  /** Mint one if this account has none yet, and return whichever it now has. */
  ensureSigningKeypair(accountId: string): Promise<SigningKeypair> {
    return this.writes.run(() => ensureSigningKeypair(this.secrets, accountId));
  }

  // ---------- SSH private keys (SecretStorage, tenant-scoped) ----------

  getPrivateKey(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(privateKeySecretKey(accountId, entityId)));
  }

  setPrivateKey(accountId: string, entityId: string, content: StoredSecret): Promise<void> {
    return this.putSecret(privateKeySecretKey(accountId, entityId), accountId, carried(content), { entityId });
  }

  deletePrivateKey(accountId: string, entityId: string): Promise<void> {
    return this.dropSecret(privateKeySecretKey(accountId, entityId), accountId, { entityId });
  }

  // ---------- VPN configs (SecretStorage, tenant-scoped) ----------

  getVpnConfig(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(vpnConfigSecretKey(accountId, entityId)));
  }

  setVpnConfig(accountId: string, entityId: string, content: StoredSecret): Promise<void> {
    return this.putSecret(vpnConfigSecretKey(accountId, entityId), accountId, carried(content));
  }

  deleteVpnConfig(accountId: string, entityId: string): Promise<void> {
    return this.dropSecret(vpnConfigSecretKey(accountId, entityId), accountId);
  }

  // ---------- revision history (SecretStorage: old secrets are still secrets) ----------

  /** The kept previous versions of an entity, newest first — see `revisionStore.ts`. */
  getHistory(accountId: string, entityId: string): Promise<Revision[]> {
    return readHistory(this.secrets, accountId, entityId);
  }

  /** Record the CURRENT state as a revision, before it is overwritten. */
  recordRevision(accountId: string, entityId: string, revision: Revision): Promise<void> {
    return this.writes.run(() => writeRevision(this.secrets, accountId, entityId, revision));
  }

  /** Rewrite the kept versions in place; nothing when none are kept — `revisionStore.writeHistory`. */
  replaceHistory(accountId: string, entityId: string, revise: (kept: Revision[]) => Revision[]): Promise<void> {
    return this.writes.run(() => writeHistory(this.secrets, accountId, entityId, revise));
  }

  // ---------- attachments (SecretStorage, base64 content) ----------

  getAttachment(accountId: string, entityId: string): Thenable<string | undefined> {
    return this.secrets.get(attachmentSecretKey(accountId, entityId));
  }

  setAttachment(accountId: string, entityId: string, base64: string | undefined): Promise<void> {
    return this.putSecret(attachmentSecretKey(accountId, entityId), accountId, base64);
  }

  getImage(accountId: string, entityId: string): Thenable<string | undefined> {
    return this.secrets.get(imageSecretKey(accountId, entityId));
  }

  setImage(accountId: string, entityId: string, base64: string | undefined): Promise<void> {
    return this.putSecret(imageSecretKey(accountId, entityId), accountId, base64);
  }

  // ---------- the corporate-recovery share this officer holds ----------

  /** The corporate-recovery share of the named set-up, or the one accepted last when the server names none — see `escrowShareStore.ts`. */
  getOrgEscrowShare(accountId: string, setupId: string | undefined): Promise<EscrowShareWrap | undefined> {
    return readOrgEscrowShare(this.secrets, accountId, setupId);
  }

  setOrgEscrowShare(accountId: string, wrap: EscrowShareWrap): Promise<void> {
    return this.writes.run(() => writeOrgEscrowShare(this.secrets, accountId, wrap));
  }

  // ---------- notes (SecretStorage, tenant-scoped) ----------

  getNotes(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(notesSecretKey(accountId, entityId)));
  }

  setNotes(accountId: string, entityId: string, value: StoredSecret | undefined): Promise<void> {
    return this.putSecret(notesSecretKey(accountId, entityId), accountId, carried(value));
  }

  // ---------- login / URL (SecretStorage, tenant-scoped, JSON) ----------

  /** The stored JSON as it is — what bundles, snapshots, shares and revisions carry. */
  getFieldsRaw(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(fieldsSecretKey(accountId, entityId)));
  }

  setFieldsRaw(accountId: string, entityId: string, value: StoredSecret | undefined): Promise<void> {
    return this.putSecret(fieldsSecretKey(accountId, entityId), accountId, carried(value));
  }

  /** Typed write: an empty record deletes, so a credential that lost both fields holds no key. */
  setFields(accountId: string, entityId: string, fields: EntityFields | undefined): Promise<void> {
    return this.setFieldsRaw(accountId, entityId, stored(serializeFields(fields)));
  }

  // ---------- second values (SecretStorage, tenant-scoped, JSON) ----------

  /** The stored JSON as it is — what bundles, snapshots and revisions carry. */
  getSecondRaw(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(secondSecretKey(accountId, entityId)));
  }

  setSecondRaw(accountId: string, entityId: string, value: StoredSecret | undefined): Promise<void> {
    return this.putSecret(secondSecretKey(accountId, entityId), accountId, carried(value));
  }

  /** Typed write: an empty record deletes, so an entry whose last second value went holds no key. */
  setSecond(accountId: string, entityId: string, values: SecondValues | undefined): Promise<void> {
    return this.setSecondRaw(accountId, entityId, stored(serializeSecondValues(values)));
  }

  // ---------- payment instruments (SecretStorage, tenant-scoped, JSON) ----------

  /** The stored JSON as it is — what bundles, snapshots, shares and revisions carry. */
  getPaymentRaw(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(paymentSecretKey(accountId, entityId)));
  }

  setPaymentRaw(accountId: string, entityId: string, value: StoredSecret | undefined): Promise<void> {
    return this.putSecret(paymentSecretKey(accountId, entityId), accountId, carried(value));
  }

  /** Typed write: an empty record deletes, so a payment instrument stripped bare holds no key. */
  setPayment(accountId: string, entityId: string, fields: PaymentFields | undefined): Promise<void> {
    return this.setPaymentRaw(accountId, entityId, stored(serializePaymentFields(fields)));
  }

  getConfigBody(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(configSecretKey(accountId, entityId)));
  }

  setConfigBody(accountId: string, entityId: string, value: StoredSecret | undefined): Promise<void> {
    return this.putSecret(configSecretKey(accountId, entityId), accountId, carried(value));
  }

  // ---------- DB connection strings (SecretStorage, tenant-scoped) ----------

  getDbConnection(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(dbConnSecretKey(accountId, entityId)));
  }

  setDbConnection(accountId: string, entityId: string, value: StoredSecret): Promise<void> {
    return this.putSecret(dbConnSecretKey(accountId, entityId), accountId, carried(value));
  }

  deleteDbConnection(accountId: string, entityId: string): Promise<void> {
    return this.dropSecret(dbConnSecretKey(accountId, entityId), accountId);
  }

  // ---------- TOTP seeds (SecretStorage, tenant-scoped) ----------

  /** The canonical `otpauth://` URI, or undefined when the entity has no second factor here. */
  getTotp(accountId: string, entityId: string): Thenable<StoredSecret | undefined> {
    return storedRead(this.secrets.get(totpSecretKey(accountId, entityId)));
  }

  setTotp(accountId: string, entityId: string, uri: StoredSecret): Promise<void> {
    return this.putSecret(totpSecretKey(accountId, entityId), accountId, carried(uri));
  }

  deleteTotp(accountId: string, entityId: string): Promise<void> {
    return this.dropSecret(totpSecretKey(accountId, entityId), accountId);
  }

  // ---------- backup ----------

  /** Every stored secret of the given entities, keyed by entity id — see `exportSecrets.ts`. */
  exportSecretsFor(accountId: string, ids: readonly string[], open?: ExportOpen): Promise<Record<string, ExternalSecrets>> {
    return exportSecretsFor(this, accountId, ids, open);
  }

  /** Pair every entity of one profile with its stored secrets. */
  async exportBundle(accountId: string): Promise<BackupBundle> {
    const nodes = this.getNodes(accountId);
    const maps = await readSecretMaps(this.secrets, accountId, nodes);
    return {
      // A copy: the cached array is frozen and shared, and a bundle is the caller's to shape.
      nodes: [...nodes],
      ...maps,
      tombstones: this.getTombstones(accountId),
      horizon: this.getHorizon(accountId),
      exportedAt: Date.now(),
    };
  }

  /** The full profile state as the sync merge consumes it. */
  async getSnapshot(accountId: string): Promise<ProfileSnapshot> {
    const bundle = await this.exportBundle(accountId);
    const { nodes, tombstones = {}, horizon = {} } = bundle;
    return { nodes, ...secretMapsOf(bundle), tombstones, horizon };
  }

  /** Replace the whole profile state with a merged snapshot. */
  async applySnapshot(accountId: string, snapshot: ProfileSnapshot): Promise<void> {
    await this.importBundle(accountId, { ...snapshot });
  }

  /** Replace one profile's whole tree and batch-restore its secrets. */
  importBundle(accountId: string, incoming: BackupBundle): Promise<void> {
    return this.writes.run(() => this.applyBundle(accountId, incoming));
  }

  private applyBundle(accountId: string, incoming: BackupBundle): Promise<void> {
    this.touch(accountId, APPLY_BEGINS); // before the first write: a key re-read in this account waits for the end (#257)
    // However it ended: whoever serves a key checks the tree as it now is, and reads a replaced key with the details it left (#257).
    return this.applyChecked(accountId, incoming).finally(() => this.touch(accountId, APPLY_ENDED));
  }

  private async applyChecked(accountId: string, incoming: BackupBundle): Promise<void> {
    // The trust boundary. Every id in this bundle came from OUTSIDE — a restored backup file,
    // or whatever can write the sync location — and an id is concatenated into a SecretStorage
    // key and into a file name. One that could break either is renamed before it enters the
    // vault; an ordinary uuid is passed through untouched, which is what keeps a sync cycle
    // from renaming a whole tree every time it runs.
    const bundle = await rememberedQuarantine(this.globalState, accountId, incoming, () => StorageManager.newId());
    const maps = incomingMaps(bundle);
    // Rule A applied to a restore (`orphanSweep.ts`); this path had it backwards in BOTH halves.
    // Vanished ids come from the OLD tree, which after `saveTree` is no longer there to iterate.
    const before = this.getNodes(accountId).filter((n) => n.type === 'entity').map((n) => n.id);
    const keySlot = (entityId: string): void => this.touch(accountId, { entityId }); // each private-key slot, the moment it is written (#257)
    await storeSecretMaps(this.secrets, accountId, maps, keySlot);
    // Rule B, with a LOCAL record rather than a tombstone — `pendingCleanup.ts` says why both shapes of tombstone were wrong here.
    // Ids this bundle drops are recorded; ids it CARRIES stop waiting to be swept — one write, and it
    // lands HERE rather than before the secrets because no sweep can run beside this apply any more,
    // so clearing early would only risk losing the intent to a crash. See `serialQueue.ts`.
    const kept = new Set(bundle.nodes.map((n) => n.id));
    const vanishing = before.filter((id) => !kept.has(id));
    const port = this.cleanupPort();
    await port.write(markSecretsPending(clearSecretsPending(port.read(), accountId), accountId, vanishing));
    // Stored notes are authoritative; a legacy plaintext copy is dropped.
    const nodes = bundle.nodes.map((n) => ({ ...n, children: undefined, details: n.details?.notes === undefined ? n.details : { ...n.details, notes: undefined } }));
    await this.saveTree(accountId, { nodes, tombstones: bundle.tombstones ?? {}, horizon: bundle.horizon ?? {} });
    this.probeSlots(); // the whole tree is new: a fault that only this account had is over (#632). A single write never ends one.
    await dropVanishedSecrets(this.secrets, accountId, before, maps, keySlot);
    await dropVanishedHistory(this.secrets, accountId, vanishing);
    await forgetHeld(this, accountId, vanishing); // a removed entry's held rotation: no bundle carries it, no tombstone names it
    await port.write(clearSecretsPending(port.read(), accountId));
  }

  // ---------- helpers ----------

  static newId(): string {
    return crypto.randomUUID();
  }

  /** The parts that changed, in one write; a part that is not named stays as it is. */
  private async saveTree(accountId: string, { nodes, tombstones, horizon }: TreeChange): Promise<void> {
    await changeTreeIn(this.globalState, accountId, {
      tombstones: tombstones && Object.fromEntries(Object.entries(tombstones).map(([id, value]) => [id, normalizeTombstone(value)])),
      nodes: nodes && this.sealed(accountId, nodes),
      horizon,
    });
    this.touch(accountId);
  }

  /** Sealed when the device key is loaded (init ran: always, in the real extension). The plain branch spares unit tests a keychain. */
  private sealed(accountId: string, nodes: readonly TreeNode[]): unknown {
    return this.metadataKey === undefined ? nodes : sealMetadata(nodes, this.metadataKey, nodesKey(accountId));
  }
}
