/**
 * *Unlock Vault…* for an account that has no vault to check against.
 *
 * <p>The unlock reads the account's vault file from its sync location: the PIN and every security key are
 * slots in that file. With no file there is nothing to prove against, and the command said
 * `No vault stored for … yet.` and stopped. A window locked with no vault then had no way back but closing every
 * VS Code window (the owner's pilot check, 2026-11-27), and a lock ends every SSH login window and every Remote
 * Bridge. "No file" is not only "no location": on 2026-12-01 a location was set but held only dated backups,
 * because sync was off, and sync does not run while the window is locked, so the file could not appear.</p>
 *
 * <p>What the lock guards there is nothing a PIN or a key could prove: there is no envelope, no wrap and no
 * master key, and the saved credentials work locally while locked. The lock is in memory only, so a restart of
 * VS Code already clears it. So the person is asked once, and the lock opens.</p>
 *
 * <p>Only when NO account of the window has a vault. While one does, that vault is what a person proves
 * against, and opening the one shared lock from an account with nothing to check would make its lock
 * decorative. The facts are read again after the modal, because a vault can appear while it is open.</p>
 *
 * <p>Pure and `vscode`-free, in the shape of `lockState.ts`; the command wires it.</p>
 */

export interface NoVaultUnlockFacts {
  /** The vaults are locked now. */
  locked: boolean;
  /** The picked account's sync location, or undefined when it has none. Its vault file is not there. */
  pickedLocation: string | undefined;
  /** The other accounts of this window whose vault file can be read now. */
  vaultEmails: readonly string[];
}

export type NoVaultAnswer =
  | { kind: 'nothing-stored' }
  | { kind: 'use-vault'; withVault: readonly string[] }
  | { kind: 'confirm' };

export function noVaultAnswer(facts: NoVaultUnlockFacts): NoVaultAnswer {
  if (!facts.locked) {
    return { kind: 'nothing-stored' };
  }
  if (facts.vaultEmails.length > 0) {
    return { kind: 'use-vault', withVault: facts.vaultEmails };
  }
  return { kind: 'confirm' };
}

export const NO_VAULT_CONFIRM =
  'No account in this window has a sync vault yet, so there is no PIN or security key to check. Unlock anyway?';
export const NO_VAULT_UNLOCK = 'Unlock';

export interface NoVaultUnlockHost {
  /** Read fresh on every call: the vault files are read again. */
  facts(): Promise<NoVaultUnlockFacts>;
  /** The modal: true only for the Unlock button. */
  confirm(): Promise<boolean>;
  unlock(): void;
  refresh(): Promise<unknown>;
  say(kind: 'info' | 'error', text: string): void;
}

/** What is missing, and the step that makes it. */
export function noVaultSentence(email: string, location: string | undefined): string {
  return location === undefined
    ? `No vault stored for ${email} yet: it has no sync location. Set one, then run Sync Now (NAS).`
    : `No vault stored for ${email} in ${location} yet. Run Sync Now (NAS) to make it.`;
}

function refusal(email: string, facts: NoVaultUnlockFacts, answer: Exclude<NoVaultAnswer, { kind: 'confirm' }>): string {
  return answer.kind === 'nothing-stored'
    ? noVaultSentence(email, facts.pickedLocation)
    : `${email} has no vault yet, so it cannot open the lock. Unlock with an account that has one: ${answer.withVault.join(', ')}.`;
}

export async function unlockWithNoVault(email: string, host: NoVaultUnlockHost): Promise<void> {
  const before = await host.facts();
  const first = noVaultAnswer(before);
  if (first.kind !== 'confirm') {
    host.say('error', refusal(email, before, first));
    return;
  }
  if (!(await host.confirm())) {
    return;
  }
  const after = await host.facts();
  const again = noVaultAnswer(after);
  if (again.kind !== 'confirm') {
    host.say('error', refusal(email, after, again));
    return;
  }
  host.unlock();
  host.say('info', 'Vaults unlocked. No account here has a vault yet, so there was nothing to check.');
  await host.refresh();
}
