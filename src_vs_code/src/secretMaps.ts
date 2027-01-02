import {
  attachmentSecretKey,
  configSecretKey,
  dbConnSecretKey,
  fieldsSecretKey,
  historySecretKey,
  imageSecretKey,
  notesSecretKey,
  paymentSecretKey,
  privateKeySecretKey,
  secondSecretKey,
  secretKey,
  totpSecretKey,
  vpnConfigSecretKey,
} from './secretKeys';

interface KindOfSecret {
  bundleKey: SecretMapKey;
  key: (accountId: string, entityId: string) => string;
}

/**
 * Every per-entity secret kept as ONE string under ONE key, by the bundle field that carries it.
 *
 * <p>Export, import, snapshot and the delete-with-the-entry all walk THIS list. It used to be
 * ten hand-written blocks per site — the audit's "seven kinds walked by hand" — and a kind added
 * to one site and forgotten in another exported silently incomplete files. Now a kind is a row.</p>
 *
 * <p>Its own module since S1.4, and not only for the size ratchet: five other files carry lists
 * that must AGREE with this one (`syncMerge`'s snapshot, `syncManager`'s vault read-back,
 * `idQuarantine`'s remap, `revisionHistory`, `externalSecretsApply`), and a shared truth living
 * inside the one class that happens to use it is a shared truth nothing else can be checked
 * against. Free of `vscode`, so a test can walk it.</p>
 *
 * <p>Not to be confused with `secretKinds.ts`, which is about what this extension can GENERATE.</p>
 */
export type SecretMapKey =
  | 'passwords'
  | 'privateKeys'
  | 'vpnConfigs'
  | 'dbConnections'
  | 'notes'
  | 'attachments'
  | 'images'
  | 'totps'
  | 'configs'
  | 'fields'
  | 'payments'
  | 'seconds';

export type SecretMaps = Record<SecretMapKey, Record<string, string>>;

export const SECRET_KINDS: readonly KindOfSecret[] = [
  { bundleKey: 'passwords', key: (a, e) => secretKey(a, e) },
  { bundleKey: 'privateKeys', key: (a, e) => privateKeySecretKey(a, e) },
  { bundleKey: 'vpnConfigs', key: (a, e) => vpnConfigSecretKey(a, e) },
  { bundleKey: 'dbConnections', key: (a, e) => dbConnSecretKey(a, e) },
  { bundleKey: 'notes', key: (a, e) => notesSecretKey(a, e) },
  { bundleKey: 'attachments', key: (a, e) => attachmentSecretKey(a, e) },
  { bundleKey: 'images', key: (a, e) => imageSecretKey(a, e) },
  { bundleKey: 'totps', key: (a, e) => totpSecretKey(a, e) },
  { bundleKey: 'configs', key: (a, e) => configSecretKey(a, e) },
  { bundleKey: 'fields', key: (a, e) => fieldsSecretKey(a, e) },
  // ONE row is the whole of a new secret kind's storage — export, import, snapshot and delete all
  // walk this list, so a kind reaches four sites with no line written at any of them.
  { bundleKey: 'payments', key: (a, e) => paymentSecretKey(a, e) },
  // And the warning the `payments` row earned the hard way, because it applies to every row after
  // it: ONE row here is the whole of a kind's STORAGE, and not the whole of a kind. `ProfileSnapshot`
  // in `syncMerge.ts` is hand-maintained, and a kind present here and absent there does not fail to
  // sync — `dropAbsentKinds` DELETES it. The `seconds` field went into that interface in the same
  // commit as this line, and the two must never again be split across stories.
  { bundleKey: 'seconds', key: (a, e) => secondSecretKey(a, e) },
];

/**
 * A full set of empty maps — DERIVED from the rows above, not written out again.
 *
 * <p>It used to be an eleventh hand-kept list, and the kind of list that is wrong for a release
 * before anyone notices: a key missing here reads as "this bundle carried no payments" rather
 * than as a mistake.</p>
 */
export function emptySecretMaps(): SecretMaps {
  return Object.fromEntries(SECRET_KINDS.map((kind) => [kind.bundleKey, {}])) as SecretMaps;
}

/** Just enough of `vscode.SecretStorage` to move maps in and out of it, and not a line more. */
export interface SecretChest {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
}

/** The bundle's maps with every absent one an empty record — a pre-0.57 file has no totps at all. */
export function secretMapsOf(bundle: Partial<Record<SecretMapKey, Record<string, string>>>): SecretMaps {
  const maps = emptySecretMaps();
  for (const kind of SECRET_KINDS) {
    maps[kind.bundleKey] = bundle[kind.bundleKey] ?? {};
  }
  return maps;
}

/** The maps of a bundle that comes in, with the notes of a file from before 0.20, which stand in the entry itself (#632). */
export function incomingMaps(bundle: Parameters<typeof secretMapsOf>[0] & { readonly nodes: readonly LegacyNoted[] }): SecretMaps {
  const maps = secretMapsOf(bundle);
  const old = bundle.nodes.flatMap((node) => [legacyNoteOf(node, maps)].filter((note) => note !== undefined).map((note) => [node.id, note]));
  return { ...maps, notes: { ...maps.notes, ...(Object.fromEntries(old) as Record<string, string>) } };
}

/** One entity's secrets, kind by kind, into the maps — absent kinds leave no entry. */
export async function readKindsInto(
  chest: SecretChest,
  accountId: string,
  entityId: string,
  maps: SecretMaps,
): Promise<void> {
  for (const kind of SECRET_KINDS) {
    const value = await chest.get(kind.key(accountId, entityId));
    if (value !== undefined) {
      maps[kind.bundleKey][entityId] = value;
    }
  }
}

/** Told, right after the fact, that an entity's private-key slot was written or deleted (#257). */
export type KeySlotWritten = (entityId: string) => void;

/**
 * Every map's entries into the keychain, kind by kind — the values that DIFFER from what is stored, and no others (#257). Everything is
 * read before the first value is stored: a read may end the turn of the lease, which then begins again (`freshSecrets.ts`, #582).
 *
 * <p>A sync apply used to rewrite every slot, which told every other window of the profile that every slot had changed and
 * left the SSH agent no way to tell a key that was replaced from one that was not. `onKeySlot` hears each private-key slot
 * the moment it is written.</p>
 */
export async function storeSecretMaps(chest: SecretChest, accountId: string, maps: SecretMaps, onKeySlot: KeySlotWritten): Promise<void> {
  const due: Change[] = [];
  for (const kind of SECRET_KINDS) {
    due.push(...(await changesOf(chest, accountId, kind, maps)));
  }
  for (const { kind, entityId, value } of due) {
    await chest.store(kind.key(accountId, entityId), value);
    tellFor(kind.bundleKey, onKeySlot)?.(entityId);
  }
}

interface Change {
  readonly kind: KindOfSecret;
  readonly entityId: string;
  readonly value: string;
}

async function changesOf(chest: SecretChest, accountId: string, kind: KindOfSecret, maps: SecretMaps): Promise<Change[]> {
  const changes: Change[] = [];
  for (const [entityId, value] of Object.entries(maps[kind.bundleKey])) {
    if ((await chest.get(kind.key(accountId, entityId))) !== value) {
      changes.push({ kind, entityId, value });
    }
  }
  return changes;
}

/** Only the private-key kind is told to the agent. */
function tellFor(bundleKey: SecretMapKey, onKeySlot: KeySlotWritten): KeySlotWritten | undefined {
  return bundleKey === 'privateKeys' ? onKeySlot : undefined;
}

/** The kinds the incoming maps do not carry for this entity are gone from the keychain. */
export async function dropAbsentKinds(
  chest: SecretChest,
  accountId: string,
  entityId: string,
  maps: SecretMaps,
  onKeySlot: KeySlotWritten,
): Promise<void> {
  for (const kind of SECRET_KINDS) {
    if (maps[kind.bundleKey][entityId] === undefined) {
      await dropOne(chest, kind.key(accountId, entityId), entityId, tellFor(kind.bundleKey, onKeySlot));
    }
  }
}

/**
 * Delete one slot, with no read of it. For the private-key kind (`tell` given) every completed deletion is told, whatever the
 * slot held: a read of the old value that began before the delete landed — also one that began after another window stored a
 * key the apply never saw — must end stale (#257).
 */
async function dropOne(chest: SecretChest, key: string, entityId: string, tell: KeySlotWritten | undefined): Promise<void> {
  await chest.delete(key);
  tell?.(entityId);
}

/**
 * Every entity's secrets, kind by kind — plus any legacy plaintext note, migrated into the map.
 *
 * <p>A note written before 0.20 is still sitting in the node's plaintext metadata. It is read here
 * so that a backup carries it as a proper secret, and only when no STORED note has replaced it —
 * otherwise a restore would resurrect the old text over the new.</p>
 */
export async function readSecretMaps(
  chest: SecretChest,
  accountId: string,
  nodes: readonly { id: string; type: string; details?: { notes?: string } }[],
): Promise<SecretMaps> {
  const maps = emptySecretMaps();
  for (const node of nodes.filter((n) => n.type === 'entity')) {
    await readKindsInto(chest, accountId, node.id, maps);
    const legacyNote = legacyNoteOf(node, maps);
    if (legacyNote !== undefined) {
      maps.notes[node.id] = legacyNote;
    }
  }
  return maps;
}

interface LegacyNoted {
  readonly id: string;
  readonly details?: { readonly notes?: string };
}

/** A pre-0.20 note still in plaintext metadata, when no stored note has replaced it. */
function legacyNoteOf(node: LegacyNoted, maps: SecretMaps): string | undefined {
  const stored = maps.notes[node.id];
  return stored === undefined ? nonEmpty(node.details?.notes) : undefined;
}

function nonEmpty(text: string | undefined): string | undefined {
  return text !== undefined && text.length > 0 ? text : undefined;
}

/** Drop, for every entity the replaced tree held, the secrets the new one does not carry. */
export async function dropVanishedSecrets(
  chest: SecretChest,
  accountId: string,
  entityIds: readonly string[],
  maps: SecretMaps,
  onKeySlot: KeySlotWritten,
): Promise<void> {
  for (const id of entityIds) {
    await dropAbsentKinds(chest, accountId, id, maps, onKeySlot);
  }
}

/**
 * Drop the kept versions of entities that are GONE from the replaced tree. No bundle carries history (it is
 * local to this machine), so its silence about an entry that stays says nothing. Until #574 an apply deleted
 * the history of every entry with no attachment, a losing edit recorded a moment earlier included.
 */
export async function dropVanishedHistory(chest: SecretChest, accountId: string, vanished: readonly string[]): Promise<void> {
  for (const id of vanished) {
    await chest.delete(historySecretKey(accountId, id));
  }
}
