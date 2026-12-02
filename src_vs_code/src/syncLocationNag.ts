/**
 * An account with no sync location keeps its vault on this computer only. Said in red, every 60 minutes.
 *
 * <p>The owner, 2026-12-01: after a reinstall of Windows (2026-10-24) the sync location was gone from the
 * settings, and for five weeks nothing synced and nothing said so; the security key and the PIN live in the
 * synced vault, so the unlock had nothing to check. Every hour that an account has no location, an error
 * notification names it, says that its data can be lost, and offers to set one.</p>
 *
 * <p>Pure and `vscode`-free; `accountCommands.ts` runs the timer.</p>
 */

export const NAG_EVERY_MS = 60 * 60_000;
/** The first one waits a minute, so a window that is opening is not met by it. */
export const NAG_FIRST_MS = 60_000;
export const NAG_SET = 'Set Sync Location…';

export function unsyncedEmails<A extends { email: string }>(
  accounts: readonly A[],
  locationOf: (account: A) => string | undefined,
): string[] {
  return accounts.filter((account) => locationOf(account) === undefined).map((account) => account.email);
}

export function nagText(emails: readonly string[]): string {
  const who = emails.length === 1 ? emails[0] : `${emails.length} accounts (${emails.join(', ')})`;
  return `No sync location for ${who}: the data is stored on this computer only and can be lost (a broken disk or a reinstall removes it). Set a sync location.`;
}
