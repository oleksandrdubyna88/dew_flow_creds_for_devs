import * as nodePath from 'node:path';
import * as vscode from 'vscode';
import { describeError } from './describeError';
import { leasedWrites } from './leasedWrites';
import { SharedState } from './sharedState';
import { isGrant } from './sharedStateKeys';
import { StateCopy } from './sharedStateCopy';
import { nodeStateFs } from './stateFile';
import { StorageManager } from './storageManager';

/** Under `globalStorageUri`, where the lease lives too. */
const STATE_DIR = 'state';

const LAST_CHANGES_MISSING =
  'CredsForDevs could not read a part of its data on this computer and uses its last copy. Your latest changes may be missing: look at the entries you changed last. The next sync brings back what was synced.';
const ASKED_AGAIN = 'CredsForDevs could not read what you allowed on this computer, so you will be asked again.';
const RELOAD_THE_OTHERS = 'CredsForDevs was updated. Reload your other VS Code windows, so that they save the new way too.';

/** The window's storage, and its context with the shared state (`sharedState.ts`) in the place of `globalState`. */
export interface WindowStorage {
  readonly context: vscode.ExtensionContext;
  readonly storage: StorageManager;
  /** What went wrong so far, and from now on: the log is made after the storage. */
  readonly logTo: (warn: (line: string) => void) => void;
}

let copyOfThisWindow: StateCopy | undefined;

/**
 * The one place that holds the real `globalState`. Everything else gets a context whose `globalState` is the shared state, so nothing can
 * write the real one by mistake and put back what another window changed (#582).
 */
export async function openStorage(real: vscode.ExtensionContext): Promise<WindowStorage> {
  const lines: string[] = [];
  let warn = (line: string): void => void lines.push(line);
  const said = new Set<string>(); // many files can fail at once: one message of each kind, every file in the log
  const sayOnce = (text: string): void => void (said.has(text) || (said.add(text), vscode.window.showWarningMessage(text)));
  const folder = real.globalStorageUri.fsPath;
  const writes = leasedWrites(folder, () => state.lookAgain());
  const state: SharedState = new SharedState({
    dir: nodePath.join(folder, STATE_DIR),
    io: nodeStateFs(),
    writes,
    copy: (key) => real.globalState.get(key),
    fault: (name, problem) => {
      warn(`a part of the shared state could not be used: ${name}: ${problem}`);
      sayOnce(isGrant(name) ? ASKED_AGAIN : LAST_CHANGES_MISSING);
    },
  });
  const storage = new StorageManager(state, real.secrets, writes);
  const copy = new StateCopy({
    state,
    memento: real.globalState,
    writes,
    foldTree: (accountId, old) => storage.foldOlderTree(accountId, old),
    unlist: (accountId) => storage.unlist(accountId),
    failed: (error) => warn(`the copy of the shared state was not made: ${describeError(error)}`),
  });
  const moved = await copy.migrate().catch((error: unknown) => {
    warn(`the shared state was not moved into files: ${describeError(error)}`); // it is read from `globalState`, and moved at the next start
    return undefined;
  });
  await storage.init();
  if (moved !== undefined) {
    await copy.now(); // never over what was not moved yet
    copy.start();
    copyOfThisWindow = copy;
  }
  if (moved === true) {
    void vscode.window.showInformationMessage(RELOAD_THE_OTHERS);
  }
  return {
    context: Object.create(real, { globalState: { value: state, enumerable: true } }) as vscode.ExtensionContext,
    storage,
    logTo: (to) => {
      warn = to;
      lines.splice(0).forEach(to);
    },
  };
}

/** At the close of the window: the last copy, when one is due. */
export async function closeStorage(): Promise<void> {
  await copyOfThisWindow?.stop();
  copyOfThisWindow = undefined;
}
