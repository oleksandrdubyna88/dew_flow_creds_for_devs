import { entityFieldReading } from './entityFieldReading';
import type { RefSource } from './secretRef';
import type { StorageManager } from './storageManager';
import { vaultRefLocator } from './vaultRefLocator';

/**
 * Everything the reference resolver needs, built over this window's storage. Entities carry their folder path so an ambiguous name can be
 * disambiguated by writing `Folder/Name`. Moved out of `extension.ts` as it was (change 11.1, S1), so the Remote Bridge's wall can take it.
 * `accounts` and `entities` are the pure locator that the list of entries an agent reads asks too, so the run and the list find one entry
 * by one function (`vaultRefLocator.ts`, from main's N1/N4-N6).
 */
export function vaultRefSource(storage: StorageManager): RefSource {
  return {
    ...vaultRefLocator(storage),
    // Three answers rather than two — a withheld field carries the reason it was withheld, so a
    // reference to a woven password reports THAT instead of inventing an absence.
    fieldReading: (accountId, entityId, field) => entityFieldReading(storage, accountId, entityId, field),
  };
}
