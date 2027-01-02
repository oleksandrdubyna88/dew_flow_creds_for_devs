import { NOTHING_OPENED } from './editPrefill';
import { protectEntity, sealValue } from './entityPin';
import { SECRET_SLOTS, SecretSlot } from './entitySlots';
import { stillOpenedBy, withLiveHeader } from './entryHeader';
import type { EntryHeader, Opener } from './entryKey';
import { whileAsDecided, writerFor } from './entryWriter';
import { Revision } from './revisionHistory';
import { snapshotForRevision } from './revisionSnapshot';
import type { Sealing } from './sealingAtWrite';
import { isEmptySecret, readSecret } from './secretEnvelope';
import type { StorageManager } from './storageManager';
import { StoredSecret, carried } from './storedSecret';
import { EntityMetadata } from './types';

/**
 * Bringing an entry back to one of its kept versions — the writes, in the order that keeps every rule
 * (entry-PIN plan §5.7, D11; the command around it is `revisionRestore.ts`).
 *
 * <p>Until 1.12 the history row's tooltip said *"Clone it to bring it back"*, and Clone copies the
 * metadata only; the one surviving copy of what an Edit had deleted (D2) was unreachable. Restore
 * writes the version's values into the SAME entry, in this order:</p>
 *
 * <ol>
 *   <li><b>Every value is prepared in memory first</b> — sealed under the entry's PIN when the live
 *       entry is protected, so a version from before the PIN comes back SEALED (rule R3). Nothing is
 *       written until all of it is ready (plan gate, finding 1): an interruption can only leave a
 *       mixture of two already-sealed states, never plaintext.</li>
 *   <li><b>Today's state is recorded as the newest kept version</b> before anything changes, so a
 *       restore is undone the same way it was done.</li>
 *   <li>The values (the password last, as the slot table orders them), the node, then the removals of
 *       every value the version did not hold — through each slot's own deleter, because
 *       `setPassword('')` KEEPS. Into an unprotected entry the values go through the plain writer
 *       `writerFor` gives Restore's plain proof: every write under the cross-window lease and re-checked,
 *       so an entry another window protects between the decision and a write refuses that write (the E2
 *       security review, finding 2). The node is rebuilt from the node AS IT IS at its write, inside the
 *       lease — a mark another window set meanwhile is today's, and stays.</li>
 *   <li>The `protectEntity` sweep, for a protected entry: idempotent, it seals anything a racing
 *       writer left in the clear.</li>
 * </ol>
 *
 * <p><b>Idempotent, not atomic.</b> `SecretStorage` has no transaction. Running it again with the same
 * version converges on that version, which is what finishes an interrupted run.</p>
 *
 * <p>Pure of `vscode`: the storage arrives as an argument.</p>
 */

/**
 * What a restore keeps from TODAY rather than from the version: who may use the entry and how
 * (agent access, the not-for-export switch, the code-access key — a revoked key is never revived),
 * when it expires or burns, the SSH-agent switch, its colour, and the PIN mark. And every attachment
 * and image claim, because a revision keeps no files: the version's claim would name a file that is
 * not there.
 */
const TODAY: readonly (keyof EntityMetadata)[] = [
  'pinProtected',
  'mcp',
  'mcpCreatedByAgent',
  'notForExport',
  'configKeyHash',
  'expiresAt',
  'burnPolicy',
  'sshAgent',
  'depColor',
];
const TODAY_PREFIXES = ['attachment', 'image'];

function isToday(key: string): boolean {
  return (TODAY as readonly string[]).includes(key) || TODAY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * The version's content with today's switches — `hasTotp` derived from the seed the restore writes,
 * never taken from a flag that may describe a seed that is not coming back.
 */
export function restoredDetails(version: Revision, live: EntityMetadata): EntityMetadata {
  const content = Object.entries(version.details).filter(([key]) => !isToday(key));
  const today = Object.entries(live).filter(([key]) => isToday(key));
  const hasTotp = version.secrets.totp === undefined ? undefined : true;
  return { ...Object.fromEntries(content), ...Object.fromEntries(today), id: live.id, name: version.name, hasTotp } as EntityMetadata;
}

/** The version's values, SEALED in memory before the first write when the entry is protected. */
type Wanted = readonly (readonly [SecretSlot, StoredSecret | undefined])[];

function wantedValues(accountId: string, version: Revision, by: Opener | undefined): Promise<Wanted> {
  return Promise.all(SECRET_SLOTS.map(async (slot) => [slot, await wantedValue(version.secrets[slot.revisionField], accountId, by)] as const));
}

async function wantedValue(value: StoredSecret | undefined, accountId: string, by: Opener | undefined): Promise<StoredSecret | undefined> {
  if (value === undefined || isEmptySecret(value)) {
    return undefined;
  }
  return by === undefined ? value : sealValue(value, accountId, by);
}

/** Every slot's fate, decided over the entry as it is at the write. */
interface RestorePlan {
  readonly writes: readonly (readonly [SecretSlot, StoredSecret])[];
  readonly removals: readonly SecretSlot[];
}

async function planned(storage: StorageManager, accountId: string, entityId: string, wanted: Wanted): Promise<RestorePlan> {
  const held = await Promise.all(SECRET_SLOTS.map((slot) => slot.read(storage, accountId, entityId)));
  return {
    // A value already equal to the version's is left byte-identical (no sync churn).
    writes: wanted.flatMap(([slot, value], at) => (value === undefined || value === held[at] ? [] : [[slot, value] as const])),
    // The version held nothing here: whatever the entry holds now goes.
    removals: wanted.flatMap(([slot, value], at) => (value === undefined && held[at] !== undefined ? [slot] : [])),
  };
}

/**
 * Whether the version holds a value in any slot the entry PIN covers — the same test
 * `wantedValue` writes by. A restore into an entry protected while empty asks for the entry's first PIN only when it does.
 */
export function holdsValue(version: Revision): boolean {
  return SECRET_SLOTS.some((slot) => !isEmptySecret(version.secrets[slot.revisionField]));
}

/** How a restore writes: what opened the entry (a protected one — every value sealed first), or the plain proof its decision made. */
export type RestoreUnder = Opener | Extract<Sealing, { readonly kind: 'plain' }>;

/** What a restore into a protected entry seals with; nothing for the plain proof. */
export function sealsUnder(under: RestoreUnder): Opener | undefined {
  return isPlainProof(under) ? undefined : under;
}

function isPlainProof(under: RestoreUnder): under is Extract<Sealing, { readonly kind: 'plain' }> {
  return typeof under === 'object' && 'kind' in under;
}

/**
 * Restore `version` — already OPENED (`historyPin.openRevision`) — into the live entry `entityId`.
 * `under` is the entry's PIN or key when it is protected, and the plain proof `sealingAtWrite` gave when it is
 * not. Answers the details it wrote, for the terminal bindings the caller refreshes.
 *
 * <p>Everything is sealed first; then today's state is recorded and the version written as ONE step under the
 * cross-window lease (#290), so a value another window saved a moment ago is in the recorded state and not lost.</p>
 */
export async function restoreVersion(
  storage: StorageManager,
  accountId: string,
  entityId: string,
  version: Revision,
  under: RestoreUnder,
): Promise<EntityMetadata> {
  const by = sealsUnder(under);
  liveEntry(storage, accountId, entityId); // before the slow part: an entry that is gone is said at once
  const wanted = await wantedValues(accountId, version, by);
  const details = await storage.writes.run(() => writeVersion(storage, accountId, entityId, version, wanted, under));
  await sweep(storage, accountId, entityId, by);
  return details;
}

async function writeVersion(storage: StorageManager, accountId: string, entityId: string, version: Revision, wanted: Wanted, under: RestoreUnder): Promise<EntityMetadata> {
  const live = liveEntry(storage, accountId, entityId);
  const header = await headerNow(storage, accountId, entityId, under); // before anything is recorded
  const plan = await planned(storage, accountId, entityId, wanted);
  const today = await snapshotForRevision(storage, accountId, live);
  stillHeld(sealsUnder(under)); // the last moment a lock stops it: from here on it ends whole
  await storage.recordRevision(accountId, entityId, today);
  await (isPlainProof(under) ? writePlain(storage, accountId, entityId, plan, under) : writeSealed(storage, accountId, entityId, plan, (value) => withLiveHeader(value, under, header)));
  let details = restoredDetails(version, live.details);
  await storage.updateNodeFields(accountId, entityId, (node) => {
    details = restoredDetails(version, node.details ?? live.details);
    return { name: version.name, details };
  });
  for (const slot of plan.removals) {
    await slot.remove(storage, accountId, entityId);
  }
  return details;
}

function stillHeld(by: Opener | undefined): void {
  if (typeof by === 'object') {
    by.mustBeHeld();
  }
}

/** The header every value of this restore takes. An entry protected otherwise meanwhile gets nothing restored, and nothing recorded. */
async function headerNow(storage: StorageManager, accountId: string, entityId: string, under: RestoreUnder): Promise<EntryHeader | undefined> {
  if (!isPlainProof(under)) {
    return stillOpenedBy(storage, accountId, entityId, under);
  }
  // A version that held nothing reaches no setter, which would ask this, and only takes values out. Same turn of the lease.
  await whileAsDecided(storage, accountId, entityId, under, () => Promise.resolve());
  return undefined;
}

/** A protected entry: every value was sealed in memory by `wantedValues`, before the first write (R3). */
async function writeSealed(storage: StorageManager, accountId: string, entityId: string, plan: RestorePlan, live: (value: StoredSecret) => StoredSecret): Promise<void> {
  for (const [slot, value] of plan.writes) {
    await slot.store(storage, accountId, entityId, live(value));
  }
}

/** An unprotected entry: through the plain writer — each write under the lease, re-checked against the decision. */
async function writePlain(
  storage: StorageManager,
  accountId: string,
  entityId: string,
  plan: RestorePlan,
  proof: Extract<Sealing, { readonly kind: 'plain' }>,
): Promise<void> {
  const writer = writerFor(storage, accountId, entityId, proof, NOTHING_OPENED);
  for (const [slot, value] of plan.writes) {
    // A raw carry: the kept version's stored bytes, handed to the plain writer to store as they are
    // (an unprotected version holds plain and woven-plain forms only — `openRevision` opened the rest).
    await slot.write(writer, accountId, entityId, carried(value));
  }
}

function liveEntry(storage: StorageManager, accountId: string, entityId: string): { id: string; name: string; details: EntityMetadata } {
  const live = storage.getNode(accountId, entityId);
  if (live?.details === undefined) {
    throw new Error('the entry this version belongs to no longer exists');
  }
  return { id: entityId, name: live.name, details: live.details };
}

function sweep(storage: StorageManager, accountId: string, entityId: string, by: Opener | undefined): Promise<unknown> {
  return by === undefined ? Promise.resolve() : protectEntity(storage, accountId, entityId, by);
}

/**
 * The labels of the live slots whose wrap is damaged. A restore over one of them would overwrite the
 * only copy of whatever it was (R4), so the command refuses before anything is written.
 */
export async function damagedSlots(storage: StorageManager, accountId: string, entityId: string): Promise<string[]> {
  const reads = await Promise.all(SECRET_SLOTS.map((slot) => slot.read(storage, accountId, entityId)));
  return SECRET_SLOTS.filter((_slot, at) => readSecret(reads[at]).kind === 'corrupt').map((slot) => slot.label);
}
