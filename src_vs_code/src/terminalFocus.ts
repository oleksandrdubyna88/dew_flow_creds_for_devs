import * as vscode from 'vscode';

/**
 * `keepFocus` of `creds_open_terminal` (#556): a client that opens tabs at the start of a window must not take the keys from what the person
 * types. What VS Code 1.151 does, measured by typing into it: `show(true)` keeps the keys of an EDITOR, but when the person types in another
 * terminal it puts the new tab in that one's place and the keys go nowhere; and with terminals placed in the editor area
 * (`terminal.integrated.defaultLocation`) `createTerminal` alone takes the keys, into the new session. So such a tab is created in the panel
 * and comes to the front only when there is no other terminal; a live one stays where it is.
 */
export function keepFocusOption(keepFocus: boolean | undefined): { readonly location?: vscode.TerminalLocation } {
  return keepFocus === true ? { location: vscode.TerminalLocation.Panel } : {};
}

/** Show a terminal that was just created. */
export function showNewTerminal(terminal: vscode.Terminal, keepFocus: boolean | undefined): void {
  if (keepFocus !== true) {
    terminal.show();
  } else if (noOtherTerminal(terminal)) {
    terminal.show(true);
  }
}

/** Bring a live terminal of the same call to the front; with `keepFocus` it is open already and nothing moves. */
export function showLiveTerminal(terminal: vscode.Terminal, keepFocus: boolean | undefined): void {
  if (keepFocus !== true) {
    terminal.show();
  }
}

/** No other terminal can hold the keyboard. VS Code does not say which part has the focus, only which terminal had it last. */
function noOtherTerminal(terminal: vscode.Terminal): boolean {
  const active = vscode.window.activeTerminal;
  return active === undefined || active === terminal;
}

/** The one sentence of a `keepFocus` that is not a boolean. */
const KEEP_FOCUS_SENTENCE = 'keepFocus must be true or false.';

/** `keepFocus` as the client sent it (any JSON); `undefined` is "not sent". */
function sentKeepFocus(body: unknown): unknown {
  return typeof body === 'object' && body !== null ? (body as { keepFocus?: unknown }).keepFocus : undefined;
}

/** Why the field of a terminal body is refused: it was sent and is not a boolean. */
export function keepFocusRefusal(body: unknown): string | undefined {
  const sent = sentKeepFocus(body);
  return sent === undefined || typeof sent === 'boolean' ? undefined : KEEP_FOCUS_SENTENCE;
}

/** What the connect is handed and the answer echoes: the field when it was asked for, and nothing for `false` or a call without it. */
export interface KeepFocus {
  readonly keepFocus?: true;
}

export function focusOf(body: unknown): KeepFocus {
  return sentKeepFocus(body) === true ? { keepFocus: true } : {};
}
