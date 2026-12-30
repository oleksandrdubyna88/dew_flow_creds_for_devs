import * as vscode from 'vscode';
import { EnvApplyResult, envAppliedNotice } from './envApplyNotice';
import { boundFieldsOf, sweepEnvCollection, sweptNotice } from './envCollectionSweep';
import type { TreeNode } from './types';

/**
 * The window's environment-variable collection, kept where every command module can reach it.
 * Set once in `activate`; read where a secret is exposed as a terminal variable or the bindings
 * of an entry are re-applied. It used to be a module-level `let` in `extension.ts`, which is the
 * one place a function moved out of that file could not see.
 */
let collection: vscode.GlobalEnvironmentVariableCollection | undefined;

/**
 * `vscode.env.remoteName`, kept beside the collection and not read at the call: the test stubs of the
 * save surfaces have no `env` and reach `showEnvNotice` through real code, so they read as local.
 */
let windowRemoteName: string | undefined;

export function setEnvCollection(value: vscode.GlobalEnvironmentVariableCollection, remoteName?: string): void {
  collection = value;
  windowRemoteName = remoteName;
  // A variable an earlier build left under a name this one refuses is cleared and said, once (re-check 2026-12-06, finding M9).
  sayDropped(sweepEnvCollection(value));
}

/**
 * The second half of the sweep, once the stored entries can be read: a name an entry binds is judged by the field that binds it, so a
 * value an earlier build wrote under a name its own field refuses (a `FOO_URL` for a password) does not wait for the next apply to leave
 * the terminals the window opens (code review of 2026-12-07).
 */
export function sweepAgainstStoredBindings(storage: { getAccounts(): readonly { accountId: string }[]; getNodes(accountId: string): readonly TreeNode[] }): void {
  if (collection !== undefined) {
    sayDropped(sweepEnvCollection(collection, boundFieldsOf(storage.getAccounts().flatMap((account) => storage.getNodes(account.accountId)))));
  }
}

function sayDropped(swept: readonly string[]): void {
  if (swept.length > 0) {
    void vscode.window.showWarningMessage(sweptNotice(swept));
  }
}

/** The collection, or `undefined` before `activate` set it. */
export function envCollectionIfSet(): vscode.GlobalEnvironmentVariableCollection | undefined {
  return collection;
}

export function envCollection(): vscode.GlobalEnvironmentVariableCollection {
  if (collection === undefined) {
    throw new Error('The environment collection is read before activate set it.');
  }
  return collection;
}

/**
 * Say what applying the bindings did — the one sentence pair, on every surface that applies one:
 * the create, the edit, and the viewer's `ENV` button (issue #48). Nothing is said for a save that
 * bound nothing, so the notice never becomes noise on an ordinary save.
 *
 * <p>Here and not in `envApply.ts`, deliberately. That module names `vscode` only in TYPE positions,
 * so the compiler elides the import and the module is pure at run time — which is what lets
 * `wovenPasswordForm.test.ts` and its neighbours import `automaticRefusal` with no stub. A single
 * `vscode.window` call there brought the `require` back and failed those tests at load. The
 * sentences themselves are `envApplyNotice.ts`, pure and tested; this is only the edge.</p>
 */
export function showEnvNotice(result: EnvApplyResult): void {
  const notice = envAppliedNotice(result, windowRemoteName);
  if (notice.info !== undefined) {
    void vscode.window.showInformationMessage(notice.info);
  }
  if (notice.warning !== undefined) {
    void vscode.window.showWarningMessage(notice.warning);
  }
}
