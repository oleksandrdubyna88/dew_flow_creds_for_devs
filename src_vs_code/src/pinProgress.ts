import * as vscode from 'vscode';

/** Opening and sealing take about a second per value (scrypt), so a command that does it says so while it runs (#290). */
export function working<T>(title: string, work: () => Promise<T>): Promise<T> {
  return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, work));
}
