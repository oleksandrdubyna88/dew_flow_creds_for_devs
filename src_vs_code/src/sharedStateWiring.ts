import * as nodePath from 'node:path';
import * as vscode from 'vscode';
import { describeError } from './describeError';
import { FreshSecrets } from './freshSecrets';
import { leasedWrites } from './leasedWrites';
import { RecordFiles } from './recordFiles';
import { SharedState } from './sharedState';
import { isGrant } from './sharedStateKeys';
import { StateCopy } from './sharedStateCopy';
import { nodeStateFs } from './stateFile';
import { METADATA_KEY_SLOT, StorageManager } from './storageManager';
import { thisProcess } from './windowNumbers';

/** Under `globalStorageUri`, where the lease lives too. */
const STATE_DIR = 'state';
/** The records of changed keychain values (`freshSecrets.ts`). */
const SECRETS_DIR = 'secret-records';

const LAST_CHANGES_MISSING =
  'CredsForDevs could not read a part of its data on this computer and uses its last copy. Your latest changes may be missing: look at the entries you changed last. The next sync brings back what was synced.';
const ASKED_AGAIN = 'CredsForDevs could not read what you allowed on this computer, so you will be asked again.';
const RELOAD_THE_OTHERS = 'CredsForDevs was updated. Reload your other VS Code windows, so that they save the new way too.';

/**
 * The window's storage, and its context with the shared state (`sharedState.ts`) in the place of `globalState` and the keychain that knows
 * an old value from a new one (`freshSecrets.ts`) in the place of `secrets`.
 */
export interface WindowStorage {
  readonly context: vscode.ExtensionContext;
  readonly storage: StorageManager;
  /** What went wrong so far, and from now on: the log is made after the storage. */
  readonly logTo: (warn: (line: string) => void) => void;
}

/** How often this window looks for records that nobody needs any more. */
const TIDY_EVERY_MS = 10_000;

let copyOfThisWindow: StateCopy | undefined;
let tidying: ReturnType<typeof setInterval> | undefined;

/**
 * The one place that holds the real `globalState`. Everything else gets a context whose `globalState` is the shared state, so nothing can
 * write the real one by mistake and put back what another window changed (#582).
 */
export async function openStorage(real: vscode.ExtensionContext): Promise<WindowStorage> {
  const { warn, logTo } = startupLog();
  const sayOnce = onceEach((text) => void vscode.window.showWarningMessage(text)); // many files can fail at once: one message of each kind, every file in the log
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
  const secrets = new FreshSecrets({
    raw: real.secrets,
    files: new RecordFiles(nodePath.join(folder, SECRETS_DIR), nodeStateFs(false)), // not flushed: a record matters to the windows that are open now
    writes,
    here: thisProcess(),
    nameOf: (key) => nameOfSecret(storage, key),
  });
  const storage: StorageManager = new StorageManager(state, secrets, writes);
  keepTidy(secrets, onceEach(warn));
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
  await secrets.start(METADATA_KEY_SLOT).catch((error: unknown) => warn(`values that another window has just changed are not recognised: ${describeError(error)}`));
  await storage.init();
  if (moved !== undefined) {
    await copy.now(); // never over what was not moved yet
    copy.start();
    copyOfThisWindow = copy;
  }
  void (moved === true && vscode.window.showInformationMessage(RELOAD_THE_OTHERS));
  return {
    context: Object.create(real, { globalState: { value: state, enumerable: true }, secrets: { value: secrets, enumerable: true } }) as vscode.ExtensionContext,
    storage, logTo,
  };
}

function keepTidy(secrets: FreshSecrets, warn: (line: string) => void): void {
  const failed = (error: unknown): void => warn(`old records of changed values were not removed: ${describeError(error)}`);
  let isAtIt = false; // after a large sync one look may take longer than the time to the next
  tidying = setInterval(() => {
    isAtIt = isAtIt || (void secrets.tidy().catch(failed).finally(() => (isAtIt = false)), true);
  }, TIDY_EVERY_MS);
  tidying.unref();
}

/** Lines are kept until there is a log to write them to. */
function startupLog(): { warn: (line: string) => void; logTo: WindowStorage['logTo'] } {
  const lines: string[] = [];
  let write = (line: string): void => void lines.push(line);
  return {
    warn: (line) => write(line),
    logTo: (to) => {
      write = to;
      lines.splice(0).forEach(to);
    },
  };
}

function onceEach(say: (text: string) => void): (text: string) => void {
  const said = new Set<string>();
  return (text) => void (said.has(text) || (said.add(text), say(text)));
}

/** The entry a keychain value belongs to, by the name the person gave it. */
function nameOfSecret(storage: StorageManager, key: string): string {
  const nodes = storage.getAccounts().flatMap(({ accountId }) => storage.getNodes(accountId));
  const name = nodes.find((node) => key.includes(node.id))?.name;
  return name === undefined ? 'this computer\'s settings' : `"${name}"`;
}

/** At the close of the window: the last copy, when one is due. */
export async function closeStorage(): Promise<void> {
  clearInterval(tidying);
  await copyOfThisWindow?.stop();
  copyOfThisWindow = undefined;
}
