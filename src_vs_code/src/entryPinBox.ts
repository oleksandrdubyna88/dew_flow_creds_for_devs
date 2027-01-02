import * as vscode from 'vscode';
import { EXTENSION } from './extensionId';
import { Question, askInBox } from './signedBox';

/**
 * The box that takes the PIN of an ENTRY, with a green closed lock in its title row (#639): the person sees at a glance what is
 * asked. No other box has the lock — not the vault's, not the Sync PIN's, not a share's — so that it always means the same.
 *
 * <p>The lock is a pair of files because the editor draws a coloured `ThemeIcon` in this place without its colour.</p>
 */
export function askInEntryPinBox(question: Omit<Question<never>, 'signs'>, token?: vscode.CancellationToken): Promise<string | undefined> {
  const iconPath = entryPinLock();
  const signs = iconPath === undefined ? [] : [{ iconPath, tooltip: 'The PIN of an entry' }];
  return askInBox<vscode.QuickInputButton>(() => vscode.window.createInputBox(), { ...question, signs }, token);
}

/** The lock for either theme. Without the package's folder there is no picture, and the PIN is still asked. */
export function entryPinLock(): { readonly light: vscode.Uri; readonly dark: vscode.Uri } | undefined {
  const root = vscode.extensions.getExtension(EXTENSION)?.extensionUri;
  return root === undefined ? undefined : { light: vscode.Uri.joinPath(root, 'media', 'lock-green-light.svg'), dark: vscode.Uri.joinPath(root, 'media', 'lock-green.svg') };
}
