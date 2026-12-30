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

/** What one read of a vault file found. A read that failed is not "no vault" (coai, 2026-12-01): an offline server
 * or a disconnected share hides a vault whose key would be skipped. */
export type VaultSeen = 'absent' | 'present' | 'unknown';

export interface NoVaultUnlockFacts {
  /** The vaults are locked now. */
  locked: boolean;
  /** The picked account's sync location, or undefined when it has none. */
  pickedLocation: string | undefined;
  /** The picked account's vault, read again: `absent` when the command began. */
  pickedVault: VaultSeen;
  /** The other accounts of this window whose vault file was read. */
  vaultEmails: readonly string[];
  /** The other accounts whose vault could not be read now. */
  unreadEmails: readonly string[];
}

export type NoVaultAnswer =
  | { kind: 'nothing-stored' }
  | { kind: 'picked-changed' }
  | { kind: 'unread'; unread: readonly string[] }
  | { kind: 'use-vault'; withVault: readonly string[] }
  | { kind: 'confirm' };

/** In order: the first rule that holds answers. */
const RULES: readonly ((facts: NoVaultUnlockFacts) => NoVaultAnswer | undefined)[] = [
  (facts) => (facts.locked ? undefined : { kind: 'nothing-stored' }),
  (facts) => (facts.pickedVault === 'absent' ? undefined : { kind: 'picked-changed' }),
  (facts) => (facts.unreadEmails.length === 0 ? undefined : { kind: 'unread', unread: facts.unreadEmails }),
  (facts) => (facts.vaultEmails.length === 0 ? undefined : { kind: 'use-vault', withVault: facts.vaultEmails }),
];

export function noVaultAnswer(facts: NoVaultUnlockFacts): NoVaultAnswer {
  for (const rule of RULES) {
    const answer = rule(facts);
    if (answer !== undefined) {
      return answer;
    }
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

type Refused = Exclude<NoVaultAnswer, { kind: 'confirm' }>;

const SENTENCES: { readonly [K in Refused['kind']]: (email: string, facts: NoVaultUnlockFacts, answer: Extract<Refused, { kind: K }>) => string } = {
  'nothing-stored': (email, facts) => noVaultSentence(email, facts.pickedLocation),
  'picked-changed': (email) =>
    `The vault of ${email} changed while you were asked (it is there now, or it could not be read). Run Unlock Vault… again.`,
  unread: (_email, _facts, answer) =>
    `The vault of ${answer.unread.join(', ')} could not be read now, so the lock is not opened without a check. Try again when it can be read, or unlock with that account.`,
  'use-vault': (email, _facts, answer) =>
    `${email} has no vault yet, so it cannot open the lock. Unlock with an account that has one: ${answer.withVault.join(', ')}.`,
};

function refusal(email: string, facts: NoVaultUnlockFacts, answer: Refused): string {
  const sentence = SENTENCES[answer.kind] as (email: string, facts: NoVaultUnlockFacts, answer: Refused) => string;
  return sentence(email, facts, answer);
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
  host.say('info', 'Vaults unlocked in this VS Code window only. No account here has a vault yet, so there was nothing to check.');
  await host.refresh();
}
