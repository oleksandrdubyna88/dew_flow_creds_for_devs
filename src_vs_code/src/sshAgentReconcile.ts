import { AsyncLocalStorage } from 'node:async_hooks';
import type { ProfileChange } from './profileChanges';
import { isPrivateKeySlot, privateKeySecretKey } from './secretKeys';
import { accountGoneNotice, goneNotice, replacedNotice, UnservedCause, unservedNotice } from './sshAgentTexts';
import { isInTrash } from './trash';
import type { EntityMetadata, TreeNode } from './types';

/**
 * What keeps the keys the SSH agent serves true to the vault AFTER they are served (#257). `vscode`-free.
 *
 * <p>The agent holds a private key in memory and used to hear about the vault only from its two menu commands, so a key
 * whose entry was deleted, trashed or given another key kept signing — with its allow window — until *Remove from SSH
 * Agent* or a reload. The storage now says after EVERY local write (`profileChanges.ts`), and after a keychain write by
 * another window, what changed; this class decides what the agent does about it, through {@link AgentSide}.</p>
 *
 * <p><b>Fail closed, in this order.</b> (1) Synchronously, before any `await`: an entry that is gone or in the Trash is
 * unloaded; a served key whose own slot was written is RETIRED — revoked and out of the served list — so a request that
 * arrives while the new value is read is answered by no key. (2) Then the slot is read again through the same automatic
 * opener `load` uses (never a prompt): the key found there is served as a NEW generation with NO allow window — whatever
 * its fingerprint, because a window was a person's answer about the key that was there — and anything that cannot be served
 * without asking is let go. (3) A read that fails for any reason lets the key go too: a key whose current value cannot be
 * verified is not served.</p>
 */

/** A served key, as the reconciler sees it. */
export interface ServedKey {
  readonly entityId: string;
  readonly accountId: string;
  readonly name: string;
  readonly generation: number;
  readonly pinProtected: boolean;
}

/** The agent, as the reconciler needs it — `SshAgentManager` satisfies it. */
export interface AgentSide {
  /**
   * The served keys; `generation` is new on every serve, so a key served again under the same id is told apart, and
   * `pinProtected` is whether the entry was under its own PIN when the key was loaded.
   */
  loadedOf(accountId: string | undefined): Array<ServedKey>;
  /** Whether a key is served from this keychain slot — answered from an index, never by walking the keys. */
  servesSlot(secretKey: string): boolean;
  retire(entityId: string): { name: string; fingerprint: string; windowed: boolean } | undefined;
  unload(entityId: string): boolean;
  stopWhenEmpty(): void;
  noteChange(change: ProfileChange): void;
  load(accountId: string, details: EntityMetadata): Promise<Served>;
}

/** The part of the storage the reconciler reads and writes. */
export interface StorageSide {
  /** The account's listing: absent once its removal began. */
  getAccount(accountId: string): unknown;
  getNode(accountId: string, id: string): TreeNode | undefined;
  updateDetailsFields(accountId: string, id: string, fields: Partial<EntityMetadata>): Promise<void>;
}

/** Why a key was not served: `changed` — read again; `pin` — the entry or its value is under an entry PIN, which an automatic read never asks. */
export type Refusal = { ok: false; reason: string; changed?: true; pin?: true };
export type Served = { ok: true; fingerprint: string } | Refusal;

/** A key retired by a write of its slot, waiting for its replacement to be read. */
interface Waiting {
  readonly accountId: string;
  readonly name: string;
  readonly fingerprint: string;
  /** Whether the old key had an allow window open when it was retired — the person is told it ended. */
  readonly windowed: boolean;
}

/** How often a read that a newer write made stale is read again before the key is let go. */
export const READS = 3;

/** How long one re-read of a key may take before the key is let go as if the read had failed. */
export const READ_TIMEOUT_MS = 15_000;

/** How many entries going in one event earn a notice: when this window made the change, several; when it was not told of it, one (#439). */
const TOLD = 2;
const UNTOLD = 1;

/** Whether this change may have written some key slot: this entry's, a whole profile's, or one another window wrote. */
function isSlotWrite(change: ProfileChange): boolean {
  return change.entityId !== undefined || change.whole === true || (change.secretKey !== undefined && isPrivateKeySlot(change.secretKey));
}

/** Whether a change may have written the slot of this entry's key. */
function touchesSlot(change: ProfileChange, accountId: string, entityId: string): boolean {
  return change.whole === true || change.entityId === entityId || change.secretKey === privateKeySecretKey(accountId, entityId);
}

/** Whether a change that names no account (a keychain write by another window) or this one concerns the account. */
function concerns(change: ProfileChange, accountId: string): boolean {
  return change.accountId === undefined || change.accountId === accountId;
}

/** Why an entry may not be served now: its account was removed, it is gone from the vault, or it is in the Trash. */
export type Gone = 'account' | 'deleted' | 'trashed';

/** What the log says of each. */
const GONE_TEXT: Readonly<Record<Gone, string>> = { account: 'of an account that was removed', deleted: 'no longer in the vault', trashed: 'in the Trash' };

export function whyGone(storage: Pick<StorageSide, 'getNode' | 'getAccount'>, accountId: string, entityId: string): Gone | undefined {
  if (storage.getAccount(accountId) === undefined) {
    return 'account';
  }
  const node = storage.getNode(accountId, entityId);
  if (node === undefined) {
    return 'deleted';
  }
  return isInTrash(node, (id) => storage.getNode(accountId, id)) ? 'trashed' : undefined;
}

/**
 * The refusal `load` gives when what it read must not be served: the entry went (or went to the Trash) while the read ran,
 * or a key slot was written meanwhile and the read may be of the older value (`changed`: read again).
 */
function unservable(storage: Pick<StorageSide, 'getNode' | 'getAccount'>, accountId: string, details: EntityMetadata, written: boolean): Refusal | undefined {
  if (whyGone(storage, accountId, details.id) !== undefined) {
    return { ok: false, reason: `"${details.name}" is no longer in the vault (or is in the Trash), so its key is not served.` };
  }
  return written ? { ok: false, reason: `"${details.name}" was written while its key was being read, so the key read may be out of date. Try again.`, changed: true } : undefined;
}

/**
 * What `load` may answer: the parsed key, or the reason it is not one — unless the entry went, or its slot was written, while it
 * was read (then neither is final: a refusal of an UNUSABLE value is as stale as a key), or the manager's window has closed.
 */
export function servable<K>(
  storage: Pick<StorageSide, 'getNode' | 'getAccount'>,
  accountId: string,
  details: EntityMetadata,
  parsed: { ok: true; key: K } | Refusal,
  written: boolean,
  closed: boolean,
): { ok: true; key: K } | Refusal {
  const refused = unservable(storage, accountId, details, written);
  return refused ?? (parsed.ok && closed ? { ok: false, reason: `"${details.name}" was not served: the SSH agent was closed with its window.` } : parsed);
}

/** A key entity that asks to be served. */
function asksToBeServed(node: TreeNode): boolean {
  return node.type === 'entity' && node.details?.sshAgent === true;
}

/**
 * Every entity across all accounts that asks to be served but is not loaded — and is not in the Trash: another machine
 * may have trashed it with the mark on, and a trashed entry must not be served again at the next start (#257).
 */
export function markedButUnloaded(
  storage: Pick<StorageSide, 'getNode' | 'getAccount'> & { getAccounts(): readonly { accountId: string }[]; getNodes(accountId: string): readonly TreeNode[] },
  isLoaded: (entityId: string) => boolean,
): Array<{ accountId: string; details: EntityMetadata }> {
  return storage.getAccounts().flatMap(({ accountId }) =>
    storage
      .getNodes(accountId)
      .filter((node) => asksToBeServed(node) && !isLoaded(node.id) && whyGone(storage, accountId, node.id) === undefined)
      .map((node) => ({ accountId, details: node.details as EntityMetadata })),
  );
}

/** The refusal of a `load` whose key was removed while the agent's socket was still opening: nothing is published for it (#257). */
export function removedWhileStarting(name: string): Refusal {
  return { ok: false, reason: `"${name}" was removed from the SSH agent while it was starting, so it is not served.` };
}

/**
 * Re-load every key an account marks `sshAgent` that is not served and not in the Trash — at startup (no call follows a sync).
 * A key that stopped being loadable is said once, in the agent's log: it must not open a modal at every window start.
 */
export async function loadMarkedKeys(
  marked: ReadonlyArray<{ accountId: string; details: EntityMetadata }>,
  load: (accountId: string, details: EntityMetadata) => Promise<Served>,
  log: (line: string) => void,
): Promise<number> {
  let loaded = 0;
  for (const { accountId, details } of marked) {
    const result = await load(accountId, details);
    if (result.ok) {
      loaded += 1;
    } else {
      log(`could not load "${details.name}": ${result.reason}`);
    }
  }
  return loaded;
}

/** A bundle apply's two edges (`ProfileScope.apply`): while one writes an account, a replaced key of that account waits to be read. */
const APPLY_EDGE: Readonly<Record<'begins' | 'ended', (applying: Set<string>, accountId: string) => unknown>> = {
  begins: (applying, accountId) => applying.add(accountId),
  ended: (applying, accountId) => applying.delete(accountId),
};

/** `work`, or a rejection once `ms` have passed — the timer is always cleared, and `work` is left to finish on its own. */
function withinBound<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export class KeyReconciler {
  /** One chain per key: a key's re-reads and its mark-clearing write run in order, and no key waits for another. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly waiting = new Map<string, Waiting>();
  /** Keys whose re-read is queued and has not begun, so a second event does not queue it twice. */
  private readonly queuedReads = new Set<string>();
  /** The keys one event has let go so far, for the one notice that event gives. */
  private readonly went: Array<{ name: string; why: Gone }> = [];
  /**
   * Accounts a bundle apply is writing now. A replaced key of one is read only when the apply has ended — also when it failed —
   * so it is opened with the details the apply left: a slot can be written before the entry's PIN mark is.
   */
  private readonly applying = new Set<string>();
  /**
   * The async context this object was made in — outside every writer's lease. A task started from an event would inherit
   * the context of the write that emitted it, and a mark-clearing write made there would nest in that writer's lease
   * (`leasedQueue.ts`) instead of taking its own turn.
   */
  private readonly outside = AsyncLocalStorage.snapshot();

  constructor(
    private readonly agent: AgentSide,
    private readonly storage: StorageSide,
    private readonly log: (line: string) => void,
    private readonly tell: (text: string) => void,
    private readonly readTimeoutMs: number = READ_TIMEOUT_MS,
  ) {}

  /** Resolves when every reconciliation queued so far has ended — for a test, and for the wiring's disposal. */
  async settled(): Promise<void> {
    let seen: Promise<void>[];
    do {
      seen = [...this.chains.values()];
      await Promise.all(seen);
    } while (!this.sameChains(seen)); // a task may queue another while it runs
  }

  private sameChains(seen: readonly Promise<void>[]): boolean {
    const now = [...this.chains.values()];
    return now.length === seen.length && now.every((chain, i) => chain === seen[i]);
  }

  /** The storage's word that something changed. Never throws: a fault lets the keys it concerns go. */
  onChange(change: ProfileChange): void {
    try {
      this.decide(change);
    } catch (error) {
      this.letAllGo(change, error);
    } finally {
      this.flushGone(change.foreign === true ? UNTOLD : TOLD);
    }
  }

  /** A failure that got out of {@link onChange} (the catch there failed too): nothing is known, so no key stays served. */
  onFault(error: unknown): void {
    this.letAllGo({}, error);
  }

  /**
   * The agent was disposed with its window: a read still under way decides nothing. Its answer clears no mark, says nothing and
   * unloads nothing — a closed agent is no verdict on a key, which is served again at the next start.
   */
  stop(): void {
    this.waiting.clear();
    this.queuedReads.clear();
    this.applying.clear();
  }

  /**
   * A keychain word alone (no tree or slot scope from this window) matters only when it is the private-key slot of a key that
   * is served or waiting to be read again — every other secret of the vault changes often and says nothing about a key.
   */
  private worthChecking(change: ProfileChange): boolean {
    const { secretKey } = change;
    return secretKey === undefined || change.entityId !== undefined || change.whole === true || this.holdsSlot(secretKey);
  }

  /** By name first (a word that is no key slot is answered with no lookup), then the agent's slot index; the few keys waiting to be read again are checked one by one. */
  private holdsSlot(secretKey: string): boolean {
    return isPrivateKeySlot(secretKey) && (this.agent.servesSlot(secretKey) || this.isWaitingSlot(secretKey));
  }

  private isWaitingSlot(secretKey: string): boolean {
    for (const [id, entry] of this.waiting) {
      if (privateKeySecretKey(entry.accountId, id) === secretKey) {
        return true;
      }
    }
    return false;
  }

  private decide(change: ProfileChange): void {
    this.agent.noteChange(change); // always: a read of a key not served yet must still see its slot written
    this.noteApply(change);
    if (!this.worthChecking(change)) {
      return;
    }
    this.agent.loadedOf(change.accountId).forEach((key) => this.checkServed(change, key));
    this.dropWaitingThatLeft(change);
    this.waitingNamed(change).forEach(([id]) => this.enqueueRead(id));
  }

  /** An apply began or ended in this account. Its end is a tree change too: the walk that follows queues the waiting keys' reads. */
  private noteApply({ accountId, apply }: ProfileChange): void {
    if (accountId !== undefined && apply !== undefined) {
      APPLY_EDGE[apply](this.applying, accountId);
    }
  }

  /** A re-read of this key, unless one is already queued and has not begun: it reads whatever is stored when it starts. */
  private enqueueRead(id: string): void {
    if (!this.queuedReads.has(id)) {
      this.queuedReads.add(id);
      this.enqueue(id, () => (this.queuedReads.delete(id), this.settleOne(id)));
    }
  }

  private checkServed(change: ProfileChange, key: ServedKey): void {
    const gone = whyGone(this.storage, key.accountId, key.entityId);
    if (gone !== undefined) {
      this.letGo(key.accountId, key.entityId, gone, key.name);
    } else if (this.needsRead(change, key)) {
      this.retire(key.accountId, key.entityId);
    }
  }

  /** Its slot may have been written, or its entry is now under a PIN it was not loaded under: either way it is read again. */
  private needsRead(change: ProfileChange, key: ServedKey): boolean {
    return (isSlotWrite(change) && touchesSlot(change, key.accountId, key.entityId)) || this.pinRaised(key);
  }

  /**
   * The entry went under its own PIN after the key was loaded without one. Another window's apply can write a key in the clear
   * and protect its entry; this window hears the slot first (and reads it with the tree it still has), the PIN only with a
   * later tree change. Read again with the details as they now are, the key is refused for its PIN (#257).
   */
  private pinRaised(key: ServedKey): boolean {
    return !key.pinProtected && this.storage.getNode(key.accountId, key.entityId)?.details?.pinProtected === true;
  }

  /** Step 1 for a key whose slot was written: out of the served list NOW, and written down to be read again. */
  private retire(accountId: string, id: string): void {
    const held = this.agent.retire(id);
    if (held !== undefined) {
      this.waiting.set(id, { accountId, ...held });
    }
  }

  /**
   * A signature was asked of this key: if its entry is gone or in the Trash the key goes NOW. A Trash move or a delete made
   * by ANOTHER window sends this one no event until this window looks (the memento has none), and a signature must not rest
   * on one that never came. The key goes with the notice a look would have given: nobody here saw the entry go (#439).
   * Never throws: what cannot be checked is not served.
   */
  verify(accountId: string, id: string, name: string): void {
    try {
      const gone = whyGone(this.storage, accountId, id);
      if (gone !== undefined) {
        this.letGo(accountId, id, gone, name);
      }
    } catch (error) {
      this.agent.unload(id);
      this.log(`could not check "${name}" against the vault, so it is not served: ${String(error)}`);
    } finally {
      this.flushGone(UNTOLD);
    }
  }

  /** The key was unloaded by someone else (*Remove from SSH Agent*): it is not coming back, so its re-read stops waiting. */
  forget(id: string): void {
    this.waiting.delete(id);
  }

  private waitingFor(change: ProfileChange): Array<[string, Waiting]> {
    return [...this.waiting].filter(([, entry]) => concerns(change, entry.accountId));
  }

  /** The waiting keys a change can have touched: a write that names one key's slot touches that key only; a tree or whole-profile change, every key of its account. */
  private waitingNamed(change: ProfileChange): Array<[string, Waiting]> {
    return this.waitingFor(change).filter(([id, entry]) => change.whole === true || !isSlotWrite(change) || touchesSlot(change, entry.accountId, id));
  }

  /** A retired key whose entry then went too must not come back. */
  private dropWaitingThatLeft(change: ProfileChange): void {
    for (const [id, entry] of this.waitingNamed(change)) {
      const gone = whyGone(this.storage, entry.accountId, id);
      if (gone !== undefined) {
        this.letGo(entry.accountId, id, gone, entry.name);
      }
    }
  }

  /**
   * The entry is gone, trashed or its account removed: the key goes, and a trashed entry's mark goes with it (the same as
   * *Remove from SSH Agent*). What was said of it waits in `went` until the event that caused it is done, so one event
   * says it once ({@link flushGone}).
   */
  private letGo(accountId: string, id: string, why: Gone, name: string): void {
    this.waiting.delete(id);
    this.agent.unload(id);
    this.agent.stopWhenEmpty();
    this.log(`"${name}" is ${GONE_TEXT[why]}: not served`);
    this.went.push({ name, why });
    if (why === 'trashed') {
      this.enqueue(id, () => this.clearMark(accountId, id));
    }
  }

  /**
   * One notice per event: the keys an account's removal took, and the entries that went — at least `least` of them. An entry
   * deleted or trashed here goes without a word when it is the only one (the person just did it, {@link TOLD}); one this
   * window was not told of — another window's write found by a look, or a signature refused for it — is said ({@link UNTOLD}).
   */
  private flushGone(least: number = TOLD): void {
    const gone = this.went.splice(0);
    const ofAccount = gone.filter((one) => one.why === 'account').map((one) => one.name);
    const ofEntries = gone.filter((one) => one.why !== 'account').map((one) => one.name);
    if (ofAccount.length > 0) {
      this.tell(accountGoneNotice(ofAccount));
    }
    if (ofEntries.length >= least) {
      this.tell(goneNotice(ofEntries));
    }
  }

  /**
   * Clear the "serve this key" mark — unless a key is served from the entry by the time this runs. The write waits in the
   * key's chain, maybe behind a read; the person may have restored the entry meanwhile (the mark must still go: nobody chose
   * Add, and the key would be served again at the next start) or added the key again (it is served: its mark is the new one).
   */
  private async clearMark(accountId: string, id: string): Promise<void> {
    if (!this.isServed(id)) {
      await this.storage.updateDetailsFields(accountId, id, { sshAgent: undefined });
    }
  }

  private isServed(id: string): boolean {
    return this.agent.loadedOf(undefined).some((key) => key.entityId === id);
  }

  /**
   * Run a task after the ones before it FOR THIS KEY, in the context this object was made in. A task that rejects is
   * logged and never breaks the key's chain; a chain that has ended is dropped, so the map holds only keys at work.
   */
  private enqueue(id: string, task: () => Promise<void>): void {
    this.outside(() => {
      const tail = (this.chains.get(id) ?? Promise.resolve())
        .then(task)
        .catch((error: unknown) => this.log(`could not reconcile the agent's keys: ${String(error)}`));
      this.chains.set(id, tail);
      void tail.then(() => this.chains.get(id) === tail && this.chains.delete(id));
    });
  }

  /** One key's re-read. A read that fails or never answers lets the key go, and unloads it so a late answer is refused. */
  private async settleOne(id: string): Promise<void> {
    const entry = this.waiting.get(id);
    if (entry !== undefined) {
      await this.read(id, entry).catch((error: unknown) => this.unverified(id, entry, error, false));
    }
  }

  /**
   * A read that failed or never answered. Owned per ATTEMPT: when a load served the key after the attempt began (*Add to SSH
   * Agent*), that load owns the key and this one revokes nothing and says nothing. Otherwise the key goes, and is unloaded,
   * which is what makes `load` refuse the late answer.
   */
  private unverified(id: string, entry: Waiting, error: unknown, superseded: boolean): 'done' {
    if (this.waiting.get(id) !== entry) {
      return 'done'; // the key was removed (and maybe added again) or a newer reconciliation owns it: drop this old read, touch nothing
    }
    if (superseded) {
      this.waiting.delete(id);
      return 'done';
    }
    this.cannotServe(id, entry, `its stored key could not be verified (${String(error)})`, 'unchecked');
    this.agent.unload(id); // the read may still answer after this: unloading is what makes `load` refuse it
    return 'done';
  }

  /** The generation the agent serves this key at now, if it serves it. */
  private servedGeneration(id: string): number | undefined {
    return this.agent.loadedOf(undefined).find((key) => key.entityId === id)?.generation;
  }

  /** Step 2 for one key: read it again, up to {@link READS} times while newer writes keep making the read stale. */
  private async read(id: string, entry: Waiting): Promise<void> {
    for (let attempt = 0; attempt < READS; attempt += 1) {
      if ((await this.readOnce(id, entry)) === 'done') {
        return;
      }
    }
    this.cannotServe(id, entry, 'its stored key kept changing while it was read', 'unchecked');
  }

  private async readOnce(id: string, entry: Waiting): Promise<'again' | 'done'> {
    if (!this.mayRead(id, entry)) {
      return 'done';
    }
    const details = this.storage.getNode(entry.accountId, id)?.details;
    return details === undefined ? this.entryWent(id, entry) : this.attempt(id, entry, details);
  }

  /**
   * Whether this reconciliation may read the key now: not when someone unloaded it or a newer reconciliation owns it, and not
   * while an apply still writes its account — the apply's end reads it again.
   */
  private mayRead(id: string, entry: Waiting): boolean {
    return this.waiting.get(id) === entry && !this.applying.has(entry.accountId);
  }

  /** One read of the key, within the bound; what superseded it is judged against the generation served when it began. */
  private async attempt(id: string, entry: Waiting, details: EntityMetadata): Promise<'again' | 'done'> {
    const before = this.servedGeneration(id);
    try {
      return this.verdict(id, entry, await withinBound(this.agent.load(entry.accountId, details), this.readTimeoutMs));
    } catch (error) {
      const now = this.servedGeneration(id);
      return this.unverified(id, entry, error, now !== undefined && now !== before);
    }
  }

  /** The entry went while its key waited to be read: that is a deletion, not "its key changed". */
  private entryWent(id: string, entry: Waiting): 'done' {
    this.letGo(entry.accountId, id, whyGone(this.storage, entry.accountId, id) ?? 'deleted', entry.name);
    this.flushGone();
    return 'done';
  }

  private verdict(id: string, entry: Waiting, result: Served): 'again' | 'done' {
    if (result.ok) {
      this.served(id, entry, result.fingerprint);
    } else if (result.changed === true) {
      return 'again';
    } else {
      this.cannotServe(id, entry, result.reason, result.pin === true ? 'pin' : 'unusable');
    }
    return 'done';
  }

  /** The replacement is served, with no window: a different key says it replaced the old one, and so does an open window that ended. */
  private served(id: string, entry: Waiting, fingerprint: string): void {
    if (this.waiting.get(id) !== entry) {
      return; // a newer reconciliation owns this key now, or it was let go meanwhile
    }
    this.waiting.delete(id);
    if (entry.windowed || fingerprint !== entry.fingerprint) {
      this.tell(replacedNotice(entry.name, entry.windowed));
    }
  }

  /** The new value cannot be served without asking (or at all): the key goes, its mark goes, the person is told. */
  private cannotServe(id: string, entry: Waiting, reason: string, cause: UnservedCause): void {
    if (this.waiting.get(id) !== entry) {
      return;
    }
    const gone = whyGone(this.storage, entry.accountId, id);
    if (gone !== undefined) {
      this.letGo(entry.accountId, id, gone, entry.name); // it went while its key was read: say that, not "its key changed"
      this.flushGone();
      return;
    }
    this.waiting.delete(id);
    this.agent.stopWhenEmpty();
    this.log(`"${entry.name}" is no longer served: ${reason}`);
    this.tell(unservedNotice(entry.name, cause));
    this.enqueue(id, () => this.clearMark(entry.accountId, id));
  }

  /** The decision itself failed: nothing is known, so nothing stays served for the accounts it concerns. */
  private letAllGo(change: ProfileChange, error: unknown): void {
    this.agent.loadedOf(change.accountId).forEach((key) => this.agent.unload(key.entityId));
    this.waitingFor(change).forEach(([id]) => this.agent.unload(id)); // unloading is what makes a read already under way refuse to serve, and drops the waiting entry
    this.went.length = 0; // whatever was about to be said is moot: nothing is known
    this.agent.stopWhenEmpty();
    this.log(`could not check the agent's keys against the vault, so none stays served: ${String(error)}`);
  }
}
