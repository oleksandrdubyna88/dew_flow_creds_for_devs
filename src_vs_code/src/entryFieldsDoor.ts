import { EntityFields, parseFields } from './entityFields';
import { openedText } from './pinAdmission';
import { admitEntry } from './pinPrompt';
import type { StorageManager } from './storageManager';
import type { EntityMetadata } from './types';

/**
 * A credential's stored login and URL, opened for a click (issue #104, issue #242) — the one door the context menu's
 * *Open Site in Browser* and *Copy Login* both read through.
 *
 * <p>A PIN-protected entry asks first; declining or a wrong PIN answers `undefined`, the reason already said (the gate says
 * it). An unprotected one is read as it is. Written out in `openSite.ts` until the second click needed it.
 * `purpose` is what the PIN box says pressing OK will do (`entryPinGate`); left out, the box names nothing, as it never
 * did for *Open Site in Browser*.</p>
 */
export async function openedEntryFields(
  storage: StorageManager,
  accountId: string,
  details: EntityMetadata,
  purpose?: string,
): Promise<EntityFields | undefined> {
  const gate = await admitEntry(storage, accountId, details.id, details.name, purpose);
  if (gate === undefined) {
    return undefined;
  }
  return parseFields(await openedText(await storage.getFieldsRaw(accountId, details.id), gate));
}
