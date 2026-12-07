import * as vscode from 'vscode';
import type { EntityFields } from './entityFields';
import { openedEntryFields } from './entryFieldsDoor';
import { resolveKind } from './entityKind';
import { loginToCopy } from './entryLogin';
import type { StorageManager } from './storageManager';
import type { EntityMetadata } from './types';

/**
 * The context menu's *Copy Login* (issue #242) — the entry's login on the clipboard, as plain text.
 *
 * <p>Not a secret, so no clipboard timer and no PIN of its own for a record that carries its login in the open (SSH, VPN):
 * the viewer shows it in the clear too. A credential's login is stored beside its URL, so that one is read through the
 * entry's door like *Open Site in Browser* — the menu token was only the flag walk's hint, and what is copied is what is
 * stored now. Every outcome is said: a login that turns out to be absent is a warning, never a click that did nothing.
 * Returns whether a login reached the clipboard.</p>
 */
export async function copyEntryLogin(storage: StorageManager, accountId: string, clicked: EntityMetadata): Promise<boolean> {
  // The STORED record, not the row's: a sync can change a user between the draw and the click, and the row would copy the old one.
  const details = storedOr(storage, accountId, clicked);
  const fields = await storedFields(storage, accountId, details);
  if (fields === undefined) {
    return false;
  }
  const login = loginToCopy(details, fields);
  if (login === undefined) {
    void vscode.window.showWarningMessage(`"${details.name}" has no login.`);
    return false;
  }
  await vscode.env.clipboard.writeText(login);
  void vscode.window.showInformationMessage(`Login of "${details.name}" copied.`);
  return true;
}

function storedOr(storage: StorageManager, accountId: string, clicked: EntityMetadata): EntityMetadata {
  return storage.getNode(accountId, clicked.id)?.details ?? clicked;
}

/** Only a credential keeps its login in the keychain, and asks the PIN for it; the other kinds carry it on the record. */
async function storedFields(storage: StorageManager, accountId: string, details: EntityMetadata): Promise<EntityFields | undefined> {
  return resolveKind(details) === 'credential' ? openedEntryFields(storage, accountId, details, 'copy its login') : {};
}
