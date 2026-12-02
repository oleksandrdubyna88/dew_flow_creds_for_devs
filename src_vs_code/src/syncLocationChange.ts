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

/**
 * One spelling per place: a trailing slash is the same place, and so is another case of a URL's scheme and host. The
 * path and the query are kept as written: the transport sends them as saved, and a server or a proxy may hold another
 * vault there (CodeRabbit and coai, #400).
 */
function samePlace(a: string, b: string): boolean {
  return spelling(a) === spelling(b);
}

function spelling(location: string): string {
  const trimmed = location.trim().replace(/[/\\]+$/, '');
  return isServerLocation(trimmed) ? urlSpelling(trimmed) : trimmed;
}

function urlSpelling(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch {
    return url;
  }
}

/**
 * One change at a time, in this window: the read of the saved place, the save, and the forgetting run together. Two
 * changes at once (the hourly warning's *Set Sync Location…* beside another) could each compare with a place the other
 * was replacing, and a key of the other vault stayed cached (coai and CodeRabbit, #400).
 */
let queue: Promise<unknown> = Promise.resolve();

/** Saves the location; true when it is another place, and then the cached key of every account with the email is forgotten. */
export function changeSyncLocation(
  account: { accountId: string; email: string },
  location: string,
  host: SyncLocationChangeHost,
): Promise<boolean> {
  const run = queue.then(() => change(account, location, host));
  queue = run.catch(() => undefined);
  return run;
}

async function change(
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
