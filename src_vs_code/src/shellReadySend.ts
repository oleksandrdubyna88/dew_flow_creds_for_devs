import * as vscode from 'vscode';
import { noteSent } from './terminalActivityTracker';

/**
 * Typing a long line into a terminal that was just made (#593). On macOS a terminal keeps at most 1,024 bytes of what comes before its
 * shell reads, and the rest of the line is lost. So there a longer line waits until the shell says that it is ready. A shell that says
 * nothing for ten seconds gets nothing, and a notice offers to type the line then.
 */
const KEPT_BYTES = 1_000;
const SHELL_BUDGET_MS = 10_000;
export const TYPE_IT_NOW = 'Type It Now';

/** What ends the wait for each terminal that has one: a newer line for it, or its close. */
const waits = new WeakMap<vscode.Terminal, () => void>();

/** Types `line` with Enter now. A line that still waits for this terminal is dropped: the newer one was asked for. */
export function sendNow(terminal: vscode.Terminal, line: string): void {
  waits.get(terminal)?.();
  noteSent(terminal);
  terminal.sendText(line, true);
}

/** The same for a terminal that was just made, where the line may have to wait for the shell. */
export function sendToNew(terminal: vscode.Terminal, line: string): void {
  if (process.platform !== 'darwin' || Buffer.byteLength(line) <= KEPT_BYTES || terminal.shellIntegration !== undefined) {
    sendNow(terminal, line);
    return;
  }
  noteSent(terminal); // not free for another line while this one waits
  waitForShell(terminal, line);
}

function waitForShell(terminal: vscode.Terminal, line: string): void {
  const ready = vscode.window.onDidChangeTerminalShellIntegration((event) => {
    if (event.terminal === terminal) {
      sendNow(terminal, line);
    }
  });
  const closed = vscode.window.onDidCloseTerminal((gone) => {
    if (gone === terminal) {
      end();
    }
  });
  const timer = setTimeout(() => {
    ready.dispose();
    void offer(terminal, line, () => waits.get(terminal) === end);
  }, SHELL_BUDGET_MS);
  const end = (): void => {
    clearTimeout(timer);
    ready.dispose();
    closed.dispose();
    waits.delete(terminal);
  };
  waits.set(terminal, end);
}

async function offer(terminal: vscode.Terminal, line: string, stillWaits: () => boolean): Promise<void> {
  const text = `The shell of "${terminal.name}" has not said that it is ready, so its line was not typed. Type it when you see the prompt.`;
  const choice = await vscode.window.showWarningMessage(text, TYPE_IT_NOW);
  if (choice === TYPE_IT_NOW && stillWaits()) {
    sendNow(terminal, line);
  }
}
