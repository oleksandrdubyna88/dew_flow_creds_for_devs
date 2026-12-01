/**
 * *Unlock Vault…* for an account that has no vault to check against.
 *
 * <p>The unlock reads the vault file from the account's sync location, and with no location there is none:
 * the command said `No vault stored for … yet.` and stopped. On a computer where NO account syncs, the lock then
 * had no way back but closing every VS Code window (the owner's pilot check, 2026-11-27), and a lock ends every
 * SSH login window and every Remote Bridge.</p>
 *
 * <p>What the lock guards there is nothing a PIN or a key could prove: there is no envelope, no wrap and no
 * master key, and the saved credentials work locally while locked. The lock is in memory only, so a restart of
 * VS Code already clears it. So the person is asked once, and the lock opens.</p>
 *
 * <p>Only when NO account of the window syncs. While one does, that account's vault is what a person proves
 * against, and opening the one shared lock from an account with nothing to check would make its lock
 * decorative. The facts are read again after the modal, because one can gain a location while it is open.</p>
 *
 * <p>Pure and `vscode`-free, in the shape of `lockState.ts`; the command wires it.</p>
 */

export interface NoVaultUnlockFacts {
  /** The vaults are locked now. */
  locked: boolean;
  /** The picked account has a sync location (its vault is made by Sync, which asks for the PIN). */
  pickedHasLocation: boolean;
  /** The other accounts of this window that have a sync location. */
  syncedEmails: readonly string[];
}

export type NoVaultAnswer =
  | { kind: 'nothing-stored' }
  | { kind: 'use-synced'; synced: readonly string[] }
  | { kind: 'confirm' };

export function noVaultAnswer(facts: NoVaultUnlockFacts): NoVaultAnswer {
  if (!facts.locked || facts.pickedHasLocation) {
    return { kind: 'nothing-stored' };
  }
  if (facts.syncedEmails.length > 0) {
    return { kind: 'use-synced', synced: facts.syncedEmails };
  }
  return { kind: 'confirm' };
}

export const NO_VAULT_CONFIRM =
  'No account in this window syncs, so there is no PIN or security key to check. Unlock anyway?';
export const NO_VAULT_UNLOCK = 'Unlock';

export interface NoVaultUnlockHost {
  /** Read fresh on every call. */
  facts(): NoVaultUnlockFacts;
  /** The modal: true only for the Unlock button. */
  confirm(): Promise<boolean>;
  unlock(): void;
  refresh(): Promise<unknown>;
  say(kind: 'info' | 'error', text: string): void;
}

function refusal(email: string, answer: Exclude<NoVaultAnswer, { kind: 'confirm' }>): string {
  return answer.kind === 'nothing-stored'
    ? `No vault stored for ${email} yet.`
    : `${email} has no sync location, so it has no vault to unlock with. The lock opens with an account that syncs: ${answer.synced.join(', ')}.`;
}

export async function unlockWithNoVault(email: string, host: NoVaultUnlockHost): Promise<void> {
  const first = noVaultAnswer(host.facts());
  if (first.kind !== 'confirm') {
    host.say('error', refusal(email, first));
    return;
  }
  if (!(await host.confirm())) {
    return;
  }
  const again = noVaultAnswer(host.facts());
  if (again.kind !== 'confirm') {
    host.say('error', refusal(email, again));
    return;
  }
  host.unlock();
  host.say('info', 'Vaults unlocked. No account here syncs, so there was nothing to check.');
  await host.refresh();
}
