import type { ProfileChange } from './profileChanges';
import { isPrivateKeySlot, privateKeySecretKey } from './secretKeys';

/**
 * What a read of ONE key's slot has to survive to be served (#257). `vscode`-free.
 *
 * <p>`load` takes the stamp of its key before it reads the slot and serves only when the stamp is the same after. The
 * stamp moves for exactly the things that can make the read stale: a write of THAT key's slot (this window's, or another
 * window's keychain event), a change of the whole profile the account's keys live in, a change nobody can place, and the
 * key being unloaded meanwhile. A write of ANOTHER entry's slot does not move it — a single global counter did, and three
 * unrelated writes during a slow read could let a good key go.</p>
 *
 * <p>Counters only: the stamp holds no value and no key text.</p>
 */
export class SlotStamps {
  /** A change that names no account or no entry, so no read can be told apart from it. */
  private unplaced = 0;
  /** Whole-profile changes, by account. */
  private readonly accounts = new Map<string, number>();
  /** Writes of a private-key slot, by the slot's keychain name (which carries the account). */
  private readonly slots = new Map<string, number>();
  /** Times a key was unloaded, by entry id. */
  private readonly removals = new Map<string, number>();

  /** Count one change in. A change that is no write of a key slot moves nothing. */
  note(change: ProfileChange): void {
    const slot = slotOf(change);
    if (slot !== undefined) {
      bump(this.slots, slot);
    } else if (change.whole === true) {
      this.wholeProfile(change.accountId);
    } else if (change.entityId !== undefined) {
      this.unplaced += 1; // names an entry but no account: the slot cannot be told
    }
  }

  /** The slots of the keys served now, by entry id and by slot name: a keychain event is placed by name, never by walking the keys. */
  private readonly serving = new Map<string, string>();
  private readonly servingSlots = new Set<string>();
  /** Reads under way, by slot name: a read that fails keeps its slot counted, which costs a keychain read and nothing else. */
  private readonly reading = new Map<string, number>();

  /** A key is served from this entry's slot. */
  served(accountId: string, entityId: string): void {
    this.retired(entityId);
    const slot = privateKeySecretKey(accountId, entityId);
    this.serving.set(entityId, slot);
    this.servingSlots.add(slot);
  }

  /** The key stopped being served (retired, unloaded or replaced). */
  retired(entityId: string): void {
    this.servingSlots.delete(this.serving.get(entityId) ?? '');
    this.serving.delete(entityId);
  }

  /** Whether a key is served from this keychain slot, or one is being read from it right now. */
  serves(slot: string): boolean {
    return this.servingSlots.has(slot) || this.reading.has(slot);
  }

  /** The stamp a read of this key starts from; until {@link end}, the slot counts as one a copy is being made of. */
  begin(accountId: string, entityId: string): string {
    bump(this.reading, privateKeySecretKey(accountId, entityId));
    return this.of(accountId, entityId);
  }

  /** The stamp as the read ends — compare it with the one {@link begin} gave. */
  end(accountId: string, entityId: string): string {
    const slot = privateKeySecretKey(accountId, entityId);
    const left = (this.reading.get(slot) ?? 1) - 1;
    if (left > 0) {
      this.reading.set(slot, left);
    } else {
      this.reading.delete(slot);
    }
    return this.of(accountId, entityId);
  }

  /** The key was unloaded: a read of it that started earlier must not serve it afterwards. */
  removed(entityId: string): void {
    bump(this.removals, entityId);
  }

  /** What a read of this key's slot compares before and after. */
  of(accountId: string, entityId: string): string {
    const slot = this.slots.get(privateKeySecretKey(accountId, entityId)) ?? 0;
    return [this.unplaced, this.accounts.get(accountId) ?? 0, slot, this.removals.get(entityId) ?? 0].join('.');
  }

  private wholeProfile(accountId: string | undefined): void {
    if (accountId === undefined) {
      this.unplaced += 1;
    } else {
      bump(this.accounts, accountId);
    }
  }
}

/** The keychain name of the private-key slot a change wrote, when it names one. */
function slotOf(change: ProfileChange): string | undefined {
  return ownSlot(change) ?? foreignSlot(change);
}

/** A write this window made names the entry and the account. */
function ownSlot(change: ProfileChange): string | undefined {
  return change.entityId !== undefined && change.accountId !== undefined ? privateKeySecretKey(change.accountId, change.entityId) : undefined;
}

/** A keychain write by another window (or the keychain's own word of ours) names only the slot's key. */
function foreignSlot(change: ProfileChange): string | undefined {
  return change.secretKey !== undefined && isPrivateKeySlot(change.secretKey) ? change.secretKey : undefined;
}

function bump(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
