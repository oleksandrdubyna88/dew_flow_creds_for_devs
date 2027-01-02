import * as vscode from 'vscode';
import { interruptedReason } from './pinGate';
import { pinEpoch } from './pinSession';

/** Opening and sealing take about a second per value (scrypt), so a command that does it says so while it runs (#290). */
export function working<T>(title: string, work: () => Promise<T>): Promise<T> {
  return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, work));
}

/** Said, and true, when the vault was locked or signed out since the command began (`since`: its `pinEpoch()`, #446). */
export function lockedSince(since: number, name: string): boolean {
  const locked = pinEpoch() !== since;
  if (locked) {
    void vscode.window.showWarningMessage(interruptedReason(name));
  }
  return locked;
}
