import type { Memento } from 'vscode';
import { isCredentialId } from './entryKey';

/**
 * Which Windows Hello credentials belong to THIS computer (#290): a short list of credential ids per account.
 *
 * <p>An entry's authenticators travel with the sync, and a Windows Hello credential works only where it was made. The
 * browser cannot be asked quietly whether it has one, so without this list every computer would offer the fingerprint of
 * every other. An id is no secret; it stands in the entry's values anyway. The list is in `globalState` and is not
 * among the keys marked for settings sync. When it is lost, the PIN still opens everything, and *Add Fingerprint or
 * Security Key…* learns the id again.</p>
 *
 * <p>Installed once per window (`registerPinCommands`); before that, and on any system but Windows, nothing is offered.</p>
 */

type State = Pick<Memento, 'get' | 'update'>;

let installed: State | undefined;

export function useHelloCredentials(state: State): void {
  installed = state;
}

/** Windows Hello is offered on Windows only, for now. */
export function helloWorksHere(): boolean {
  return installed !== undefined && process.platform === 'win32';
}

const keyOf = (accountId: string): string => `credSshManager.helloCredentials.${accountId}`;

/** The Hello credentials made on this computer for the account; none where Hello is not offered. */
export function helloCredentialsHere(accountId: string): readonly string[] {
  const kept = helloWorksHere() ? installed?.get<unknown>(keyOf(accountId)) : undefined;
  return Array.isArray(kept) ? kept.filter(isCredentialId) : [];
}

/** A NEW registration replaced whatever Windows held for the account before, so it is the only one now. */
export async function helloRegistered(accountId: string, credentialId: string): Promise<void> {
  await installed?.update(keyOf(accountId), [credentialId]);
}

/** A credential that answered here is one of this computer's, whatever the list said. */
export async function helloAnswered(accountId: string, credentialId: string): Promise<void> {
  const known = helloCredentialsHere(accountId);
  await (known.includes(credentialId) ? undefined : installed?.update(keyOf(accountId), [...known, credentialId]));
}
