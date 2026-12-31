import { EscrowShareWrap, isEscrowShareWrap } from './orgEscrowShareWrap';
import { SecretChest } from './secretMaps';
import { orgEscrowSetupShareSecretKey, orgEscrowShareSecretKey } from './secretKeys';

/**
 * The corporate-recovery shares this officer holds, on this machine: one record per set-up (#554).
 *
 * <p>A share is kept for as long as its set-up may be the one whose key is published, and this machine cannot know when that ends: a set-up
 * that was started again may be abandoned, and then the published key still needs the older share. So accepting one never replaces another's.
 * One record each, and not a list in one record: two windows that accept at once write two records, and a build that knows only the single
 * record (`orgEscrowShareSecretKey`) cannot overwrite the others.</p>
 *
 * <p>That single record stays written: it is the share accepted last, for such a build and for a server that does not name its set-up.</p>
 *
 * <p>Its own module since S1.4, for the reason `storageManager.ts`'s header names: a feature that needs room there takes a concern out rather
 * than growing the file.</p>
 */

/** The share of the set-up the server published, or none; with no set-up named (an older server, or no key yet) the one accepted last. */
export function readOrgEscrowShare(chest: SecretChest, accountId: string, setupId: string | undefined): Promise<EscrowShareWrap | undefined> {
  return setupId === undefined || setupId === '' ? readWrap(chest, orgEscrowShareSecretKey(accountId)) : readOwn(chest, accountId, setupId);
}

/** The share of one set-up: its own record, or the single one of an older build when that is this set-up's. */
async function readOwn(chest: SecretChest, accountId: string, setupId: string): Promise<EscrowShareWrap | undefined> {
  const own = await readWrap(chest, orgEscrowSetupShareSecretKey(accountId, setupId));
  const last = own ?? (await readWrap(chest, orgEscrowShareSecretKey(accountId)));
  return last?.setupId === setupId ? last : undefined;
}

async function readWrap(chest: SecretChest, key: string): Promise<EscrowShareWrap | undefined> {
  const raw = await chest.get(key);
  return raw === undefined ? undefined : parseWrap(raw);
}

function parseWrap(raw: string): EscrowShareWrap | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isEscrowShareWrap(parsed) ? parsed : undefined;
  } catch {
    // A share this build cannot read is one the officer must accept again — saying nothing and
    // returning undefined is what makes the panel report "this machine holds no share".
    return undefined;
  }
}

/** Keep a share beside those of other set-ups. A share that an older build left only in the single record moves to its own first. */
export async function writeOrgEscrowShare(chest: SecretChest, accountId: string, wrap: EscrowShareWrap): Promise<void> {
  const last = await readWrap(chest, orgEscrowShareSecretKey(accountId));
  if (last !== undefined && last.setupId !== wrap.setupId) {
    await storeOwn(chest, accountId, last);
  }
  await storeOwn(chest, accountId, wrap);
  await chest.store(orgEscrowShareSecretKey(accountId), JSON.stringify(wrap));
}

function storeOwn(chest: SecretChest, accountId: string, wrap: EscrowShareWrap): Promise<void> {
  return Promise.resolve(chest.store(orgEscrowSetupShareSecretKey(accountId, wrap.setupId), JSON.stringify(wrap)));
}
