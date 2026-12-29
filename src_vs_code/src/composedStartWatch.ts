import * as vscode from 'vscode';
import { WSL_COMPOSED_SHELL, windowKind } from './hostShell';
import { windowSide } from './remoteWindow';
import { failedToStart, shellStartSentence } from './wslShellStart';

/**
 * The `vscode` half of `wslShellStart`: in a WSL window the composed line is typed into `/bin/sh`. If that shell does not start, the
 * terminal ends at once with a failure code: say which distribution and which shell, and offer Retry when the caller can run the same
 * thing again. Nothing is watched in any other window. Its own module so that a world that stands in for `pinnedTerminal` needs no
 * second stand-in.
 */

/** The distribution name of this WSL window as far as its folders say; empty when they do not. */
function wslDistro(): string {
  const side = windowSide(vscode.env.remoteName, (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.authority));
  return side.kind === 'wsl' ? side.distro : '';
}

/** `retry` is the caller's own re-run (a new terminal, the same line); without one the sentence stands alone. */
export function watchComposedStart(terminal: vscode.Terminal, retry?: () => void): void {
  // A stand-in without an `env` is a local window: nothing to watch.
  if (windowKind((vscode.env as { remoteName?: string } | undefined)?.remoteName) !== 'wsl') {
    return;
  }
  const openedAt = Date.now();
  const closing = vscode.window.onDidCloseTerminal((closed) => {
    if (closed === terminal) {
      closing.dispose();
      sayIfNotStarted(closed, openedAt, retry);
    }
  });
}

/** The error that names the distribution and the shell, with *Retry* where the caller can run again — when the terminal ended at once with a failure. */
function sayIfNotStarted(closed: vscode.Terminal, openedAt: number, retry: (() => void) | undefined): void {
  if (!failedToStart(openedAt, Date.now(), closed.exitStatus?.code)) {
    return;
  }
  const buttons = retry === undefined ? [] : ['Retry'];
  void vscode.window.showErrorMessage(shellStartSentence(wslDistro(), WSL_COMPOSED_SHELL), ...buttons).then((choice) => (choice === 'Retry' ? retry?.() : undefined));
}
