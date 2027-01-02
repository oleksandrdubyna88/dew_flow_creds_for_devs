import { SECRET_SLOTS } from '../entitySlots';
import type { SecretMapKey } from '../secretMaps';
import type { StorageManager } from '../storageManager';
import { carried } from '../storedSecret';
import type { TreeNode } from '../types';

/**
 * An invented vault with one entry for every kind of value the storage keeps (#632), for the two tests that carry
 * it to an empty computer: `restoreFromFile.test.ts` and, in a real editor, `host/twoWindows.ts`.
 *
 * <p>What must come back is written HERE, not read from `exportBundle`: a value that both the copy and the restore
 * forget would be equal on both sides and lost all the same.</p>
 */

/** The type is total: a kind added later does not compile until it stands here. */
export const VALUES: Record<SecretMapKey, string> = {
  passwords: 'pa55 wörd',
  privateKeys: '-----BEGIN INVENTED KEY-----\nabc\n-----END INVENTED KEY-----\n',
  vpnConfigs: '[Interface]\nAddress = 192.0.2.1/32\n',
  dbConnections: 'postgres://reader:secret@db.example/app',
  notes: 'first line\nsecond line',
  attachments: Buffer.from('an attached file').toString('base64'),
  images: Buffer.from('a picture').toString('base64'),
  totps: 'otpauth://totp/Example:me?secret=JBSWY3DPEHPK3PXP&issuer=Example',
  configs: '{"a":1}\n',
  fields: '{"login":"me","url":"https://example.com"}',
  payments: '{"number":"4111 1111 1111 1111","cvv":"123"}',
  seconds: '{"password":"the second one"}',
};
export const KINDS = Object.keys(VALUES) as SecretMapKey[];

/** Every row of the tree as `parent/name`, and every value under the kind of its entry. */
export const WHOLE = {
  rows: ['null/Servers', ...KINDS.map((kind) => `folder/${kind}`)].sort(),
  values: VALUES as Record<string, string | undefined>,
};

export function entry(id: string, more: object = {}, parentId: string | null = 'folder'): TreeNode {
  return { id, type: 'entity', name: id, parentId, details: { id, name: id, isSshEnabled: false, ...more } };
}

const slotOf = (kind: SecretMapKey): (typeof SECRET_SLOTS)[number] | undefined => SECRET_SLOTS.find((slot) => slot.bundleKey === kind);

/** The two kinds the table of slots leaves out. A third one must be given its own setter and getter here. */
function besideSlots(kind: SecretMapKey): 'images' | 'attachments' {
  if (kind === 'images' || kind === 'attachments') {
    return kind;
  }
  throw new Error(`this test does not know how ${kind} are stored`);
}

/** Store one value through the setter the forms use. */
export function write(storage: StorageManager, accountId: string, kind: SecretMapKey, id: string, value: string): Promise<void> {
  const slot = slotOf(kind);
  if (slot !== undefined) {
    return slot.write(storage as never, accountId, id, value);
  }
  return besideSlots(kind) === 'images' ? storage.setImage(accountId, id, value) : storage.setAttachment(accountId, id, value);
}

export async function read(storage: StorageManager, accountId: string, kind: SecretMapKey, id: string): Promise<string | undefined> {
  const slot = slotOf(kind);
  if (slot !== undefined) {
    return carried(await slot.read(storage, accountId, id));
  }
  return besideSlots(kind) === 'images' ? storage.getImage(accountId, id) : storage.getAttachment(accountId, id);
}

export async function fill(storage: StorageManager, accountId: string): Promise<void> {
  await storage.addNode(accountId, { id: 'folder', type: 'folder', name: 'Servers', parentId: null });
  for (const kind of KINDS) {
    await storage.addNode(accountId, entry(kind));
    await write(storage, accountId, kind, kind, VALUES[kind]);
  }
}

export async function whole(storage: StorageManager, accountId: string): Promise<typeof WHOLE> {
  const values = await Promise.all(KINDS.map(async (kind) => [kind, await read(storage, accountId, kind, kind)] as const));
  return {
    rows: storage.getNodes(accountId).map((node) => `${node.parentId}/${node.name}`).sort(),
    values: Object.fromEntries(values),
  };
}
