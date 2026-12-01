/**
 * Saving a sync location, and forgetting the cached key of the vault that was there before.
 *
 * <p>The owner, 2026-12-01: *Sync Now* to a folder made a new vault with a new master key, and the key stayed
 * cached. The location then moved to the vault server, which held the account's older vault. The next sync
 * checked that vault's signature with the cached key, the check failed, and the sync said the file was tampered
 * with and paused. Nothing was tampered with: it was another vault with another master key. A new location
 * means the next sync unlocks the vault that is there, with the PIN or the security key.</p>
 *
 * <p>Pure and `vscode`-free; the command wires it.</p>
 */

import { isServerLocation } from './vaultTransport';

export interface SyncLocationChangeHost {
  /** The location saved now, read when the change is made (not when the dialog opened: a second dialog may have saved another). */
  current(): string | undefined;
  /** Every account with this email: the location is kept per email, so all of them move together. */
  accountIdsOf(email: string): readonly string[];
  save(email: string, location: string): Promise<void>;
  forgetKey(accountId: string): void;
}

/** One spelling per place: a trailing slash is the same place, and a URL's case is not significant. */
function samePlace(a: string, b: string): boolean {
  const norm = (location: string): string => {
    const trimmed = location.trim().replace(/[/\\]+$/, '');
    return isServerLocation(trimmed) ? trimmed.toLowerCase() : trimmed;
  };
  return norm(a) === norm(b);
}

/** Saves the location; true when it is another place, and then the cached key of every account with the email is forgotten. */
export async function changeSyncLocation(
  account: { accountId: string; email: string },
  location: string,
  host: SyncLocationChangeHost,
): Promise<boolean> {
  const before = host.current();
  await host.save(account.email, location);
  const moved = before === undefined || !samePlace(before, location);
  if (moved) {
    new Set([account.accountId, ...host.accountIdsOf(account.email)]).forEach((id) => host.forgetKey(id));
  }
  return moved;
}
