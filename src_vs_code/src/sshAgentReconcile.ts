import type { ProfileChange } from './profileChanges';
import { isPrivateKeySlot, privateKeySecretKey } from './secretKeys';
import { replacedNotice, unservedNotice } from './sshAgentTexts';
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

/** The agent, as the reconciler needs it — `SshAgentManager` satisfies it. */
export interface AgentSide {
  loadedOf(accountId: string | undefined): Array<{ entityId: string; accountId: string }>;
  retire(entityId: string): { name: string; fingerprint: string; windowed: boolean } | undefined;
  unload(entityId: string): boolean;
  stopWhenEmpty(): void;
  noteChange(change: ProfileChange): void;
  load(accountId: string, details: EntityMetadata): Promise<Served>;
}

/** The part of the storage the reconciler reads and writes. */
export interface StorageSide {
  getNode(accountId: string, id: string): TreeNode | undefined;
  updateDetailsFields(accountId: string, id: string, fields: Partial<EntityMetadata>): Promise<void>;
}

type Refusal = { ok: false; reason: string; changed?: true };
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
const READS = 3;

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

/** Why an entry may not be served now: gone from the vault, or in the Trash. */
export function whyGone(storage: Pick<StorageSide, 'getNode'>, accountId: string, entityId: string): 'deleted' | 'trashed' | undefined {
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
function unservable(storage: Pick<StorageSide, 'getNode'>, accountId: string, details: EntityMetadata, written: boolean): Refusal | undefined {
  if (whyGone(storage, accountId, details.id) !== undefined) {
    return { ok: false, reason: `"${details.name}" is no longer in the vault (or is in the Trash), so its key is not served.` };
  }
  return written ? { ok: false, reason: `"${details.name}" was written while its key was being read, so the key read may be out of date. Try again.`, changed: true } : undefined;
}

/** What `load` may serve: the parsed key — unless the entry went, or its slot was written, while it was read. */
export function servable<K>(
  storage: Pick<StorageSide, 'getNode'>,
  accountId: string,
  details: EntityMetadata,
  parsed: { ok: true; key: K } | { ok: false; reason: string },
  written: boolean,
): { ok: true; key: K } | Refusal {
  return parsed.ok ? (unservable(storage, accountId, details, written) ?? parsed) : parsed;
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
  storage: Pick<StorageSide, 'getNode'> & { getAccounts(): readonly { accountId: string }[]; getNodes(accountId: string): readonly TreeNode[] },
  isLoaded: (entityId: string) => boolean,
): Array<{ accountId: string; details: EntityMetadata }> {
  return storage.getAccounts().flatMap(({ accountId }) =>
    storage
      .getNodes(accountId)
      .filter((node) => asksToBeServed(node) && !isLoaded(node.id) && whyGone(storage, accountId, node.id) === undefined)
      .map((node) => ({ accountId, details: node.details as EntityMetadata })),
  );
}

export class KeyReconciler {
  private chain: Promise<void> = Promise.resolve();
  private readonly waiting = new Map<string, Waiting>();

  constructor(
    private readonly agent: AgentSide,
    private readonly storage: StorageSide,
    private readonly log: (line: string) => void,
    private readonly tell: (text: string) => void,
  ) {}

  /** Resolves when every reconciliation queued so far has ended — for a test, and for the wiring's disposal. */
  async settled(): Promise<void> {
    let seen: Promise<void>;
    do {
      seen = this.chain;
      await seen;
    } while (seen !== this.chain); // a task may queue another while it runs
  }

  /** The storage's word that something changed. Never throws: a fault lets the keys it concerns go. */
  onChange(change: ProfileChange): void {
    try {
      this.decide(change);
    } catch (error) {
      this.letAllGo(change, error);
    }
  }

  private decide(change: ProfileChange): void {
    this.agent.noteChange(change);
    this.agent.loadedOf(change.accountId).forEach((key) => this.checkServed(change, key.accountId, key.entityId));
    this.dropWaitingThatLeft(change);
    if (this.waitingFor(change).length > 0) {
      this.enqueue();
    }
  }

  private checkServed(change: ProfileChange, accountId: string, id: string): void {
    const gone = whyGone(this.storage, accountId, id);
    if (gone !== undefined) {
      this.letGo(accountId, id, gone);
    } else if (isSlotWrite(change) && touchesSlot(change, accountId, id)) {
      this.retire(accountId, id);
    }
  }

  /** Step 1 for a key whose slot was written: out of the served list NOW, and written down to be read again. */
  private retire(accountId: string, id: string): void {
    const held = this.agent.retire(id);
    if (held !== undefined) {
      this.waiting.set(id, { accountId, ...held });
    }
  }

  /** The key was unloaded by someone else (*Remove from SSH Agent*): it is not coming back, so its re-read stops waiting. */
  forget(id: string): void {
    this.waiting.delete(id);
  }

  private waitingFor(change: ProfileChange): Array<[string, Waiting]> {
    return [...this.waiting].filter(([, entry]) => concerns(change, entry.accountId));
  }

  /** A retired key whose entry then went too must not come back. */
  private dropWaitingThatLeft(change: ProfileChange): void {
    for (const [id, entry] of this.waitingFor(change)) {
      const gone = whyGone(this.storage, entry.accountId, id);
      if (gone !== undefined) {
        this.letGo(entry.accountId, id, gone);
      }
    }
  }

  /** The entry is gone or trashed: the key goes, and a trashed entry's mark goes with it (the same as *Remove from SSH Agent*). */
  private letGo(accountId: string, id: string, why: 'deleted' | 'trashed'): void {
    this.waiting.delete(id);
    this.agent.unload(id);
    this.agent.stopWhenEmpty();
    this.log(`"${id}" is ${why === 'deleted' ? 'no longer in the vault' : 'in the Trash'}: not served`);
    if (why === 'trashed') {
      this.enqueue(() => this.clearMark(accountId, id));
    }
  }

  private clearMark(accountId: string, id: string): Promise<void> {
    return this.storage.updateDetailsFields(accountId, id, { sshAgent: undefined });
  }

  /** Every reconciliation runs after the one before; a task that rejects is logged and never breaks the chain. */
  private enqueue(task: () => Promise<void> = () => this.settleWaiting()): void {
    this.chain = this.chain.then(task).catch((error: unknown) => this.log(`could not reconcile the agent's keys: ${String(error)}`));
  }

  private async settleWaiting(): Promise<void> {
    for (const [id, entry] of [...this.waiting]) {
      await this.read(id, entry).catch((error: unknown) => this.cannotServe(id, entry, `its stored key could not be verified (${String(error)})`));
    }
  }

  /** Step 2 for one key: read it again, up to {@link READS} times while newer writes keep making the read stale. */
  private async read(id: string, entry: Waiting): Promise<void> {
    for (let attempt = 0; attempt < READS; attempt += 1) {
      if ((await this.readOnce(id, entry)) === 'done') {
        return;
      }
    }
    this.cannotServe(id, entry, 'its stored key kept changing while it was read');
  }

  private async readOnce(id: string, entry: Waiting): Promise<'again' | 'done'> {
    const details = this.storage.getNode(entry.accountId, id)?.details;
    if (this.waiting.get(id) !== entry || details === undefined) {
      this.cannotServe(id, entry, 'its entry is gone');
      return 'done';
    }
    return this.verdict(id, entry, await this.agent.load(entry.accountId, details));
  }

  private verdict(id: string, entry: Waiting, result: Served): 'again' | 'done' {
    if (result.ok) {
      this.served(id, entry, result.fingerprint);
    } else if (result.changed === true) {
      return 'again';
    } else {
      this.cannotServe(id, entry, result.reason);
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
  private cannotServe(id: string, entry: Waiting, reason: string): void {
    if (this.waiting.get(id) !== entry) {
      return;
    }
    this.waiting.delete(id);
    this.agent.stopWhenEmpty();
    this.log(`"${entry.name}" is no longer served: ${reason}`);
    this.tell(unservedNotice(entry.name));
    this.enqueue(() => this.clearMark(entry.accountId, id));
  }

  /** The decision itself failed: nothing is known, so nothing stays served for the accounts it concerns. */
  private letAllGo(change: ProfileChange, error: unknown): void {
    this.agent.loadedOf(change.accountId).forEach((key) => this.agent.unload(key.entityId));
    this.waitingFor(change).forEach(([id]) => this.waiting.delete(id));
    this.agent.stopWhenEmpty();
    this.log(`could not check the agent's keys against the vault, so none stays served: ${String(error)}`);
  }
}
