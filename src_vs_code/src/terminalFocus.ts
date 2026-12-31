import * as vscode from 'vscode';

/**
 * `keepFocus` of `creds_open_terminal` (#556): a client that opens tabs at the start of a window must not take the keys from what the person
 * types. What VS Code 1.151 does, measured by typing into it: `show(true)` keeps the keys of an EDITOR, but when the person types in another
 * terminal it puts the new tab in that one's place and the keys go nowhere; and with terminals placed in the editor area
 * (`terminal.integrated.defaultLocation`) `createTerminal` alone takes the keys, into the new session. So such a tab is created in the panel
 * and is never shown, new or live: an extension cannot ask which terminal has the keyboard, and at a start the restored ones are still coming.
 */
export function keepFocusOption(keepFocus: boolean | undefined): { readonly location?: vscode.TerminalLocation } {
  return keepFocus === true ? { location: vscode.TerminalLocation.Panel } : {};
}

/** Bring the terminal of a call to the front, unless the call asked to leave the keyboard where it is. */
export function showUnlessKept(terminal: vscode.Terminal, keepFocus: boolean | undefined): void {
  if (keepFocus !== true) {
    terminal.show();
  }
}
