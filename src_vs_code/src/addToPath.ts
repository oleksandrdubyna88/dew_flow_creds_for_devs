import * as path from 'node:path';
import * as vscode from 'vscode';
import { InstallHost, binaryPath, locked, placesFor, removeInstall, stableFolderOf, tidyInstalled } from './binaryInstaller';
import { CREDS_CLI, CredsRid } from './credsInstall';
import { describeError } from './describeError';
import { envCollectionIfSet } from './envCollectionRef';
import { windowKind } from './hostShell';
import {
  PathAnswer,
  Question,
  consentQuestion,
  keptNote,
  moveFailedText,
  pathAnswer,
  posixMovedText,
  removalQuestion,
  shellAdvice,
  windowsMovedText,
} from './pathAnswer';
import { CREDS_RECORD_KEY, CredsPlaces, InstallRecord, MoveFailed, RecordStore, dropStorageCopy, forgetCreds, moveCreds } from './stableCreds';
import { NeedsConsent, there } from './stableInstall';
import { loginShell } from './systemPath';
import { hasWslRecords, repointWsl } from './wslCliSetup';

/**
 * The `vscode` half of *Add to PATH* (#159): the progress, the questions and the answers. The move itself is `stableCreds.ts`;
 * the words are `pathAnswer.ts`.
 */

const ADD_TO_PATH_BUTTON = 'Add to PATH';

const isMoved = (state: RecordStore): boolean => state.get<InstallRecord>(CREDS_RECORD_KEY)?.location === 'stable';

/** What Install `creds` says, offering *Add to PATH* while the program is in the storage folder. Never awaited by the install. */
export function announceInstalled(host: InstallHost, rid: CredsRid, text: string): void {
  const buttons = stableFolderOf(host) !== undefined && !isMoved(host.state) ? [ADD_TO_PATH_BUTTON] : [];
  void vscode.window.showInformationMessage(text, ...buttons).then((picked) => (picked === ADD_TO_PATH_BUTTON ? addToPath(host, rid) : undefined));
}

interface Done {
  readonly added: boolean;
  readonly kept: readonly string[];
}

export async function addToPath(host: InstallHost, rid: CredsRid, agreed?: string): Promise<void> {
  // A button left on screen after Remove offers nothing to move.
  if (host.state.get(CREDS_RECORD_KEY) === undefined) {
    return;
  }
  const places = placesFor(host, rid);
  if (places === undefined) {
    void vscode.window.showErrorMessage('CredsForDevs: there is no stable folder for creds here (LOCALAPPDATA or HOME is not set).');
    return;
  }
  let done: Done;
  try {
    done = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Adding creds to PATH…' },
      () => locked(host, () => moved(host, places, agreed)),
    );
  } catch (error) {
    return notMoved(host, rid, places, error, agreed);
  }
  // Outside the `try`: the move has happened, and a clipboard that refuses is not a move that failed.
  syncTerminalPath(host.state, places.folder);
  await sayMoved(host, places, rid, done);
}

async function moved(host: InstallHost, places: CredsPlaces, agreed: string | undefined): Promise<Done> {
  const { added } = await moveCreds(places, agreed);
  // The program has moved: what follows is said when it fails, and is not a failed move.
  const kept = await afterMove(host, places).catch((error: unknown) => {
    void vscode.window.showWarningMessage(`creds is in ${places.folder} now, but WSL or the old copy could not be updated: ${describeError(error)}`);
    return [];
  });
  return { added, kept };
}

async function afterMove(host: InstallHost, places: CredsPlaces): Promise<string[]> {
  if (process.platform === 'win32' && hasWslRecords(host.state)) {
    await repointWsl(host.state, path.join(places.folder, path.basename(places.storageBinary)));
  }
  return dropStorageCopy(places);
}

/** A fresh read of what a new program would run; `undefined` when that could not be read. */
async function answerNow(places: CredsPlaces, program: string): Promise<PathAnswer | undefined> {
  try {
    const found = await places.paths.finds();
    return pathAnswer(program, await there(program), found, process.platform);
  } catch {
    return undefined;
  }
}

async function sayMoved(host: InstallHost, places: CredsPlaces, rid: CredsRid, done: Done): Promise<void> {
  const program = binaryPath(host, CREDS_CLI, rid).fsPath;
  const answer = await answerNow(places, program);
  if (answer === undefined) {
    return offerPathCopy(`creds is in ${places.folder} now. Whether a new terminal finds it could not be checked.`, program);
  }
  if (process.platform === 'win32') {
    return offerPathCopy(`${windowsMovedText(places.folder, done.added, answer)}${keptNote(done.kept)}`, program);
  }
  return answer.kind === 'offPath' ? offerProfileLine() : offerPathCopy(posixMovedText(answer), program);
}

async function offerPathCopy(text: string, program: string): Promise<void> {
  if ((await vscode.window.showInformationMessage(text, 'Copy the path')) === 'Copy the path') {
    await vscode.env.clipboard.writeText(program);
  }
}

async function offerProfileLine(): Promise<void> {
  const advice = shellAdvice(loginShell(process.env));
  if ((await vscode.window.showInformationMessage(advice.text, 'Copy the line', 'Close')) === 'Copy the line') {
    await vscode.env.clipboard.writeText(advice.line);
  }
}

async function notMoved(host: InstallHost, rid: CredsRid, places: CredsPlaces, error: unknown, agreed: string | undefined): Promise<void> {
  if (error instanceof NeedsConsent) {
    return consented(consentQuestion(error.standing, error.folder), () => addToPath(host, rid, error.seen), () =>
      say('Nothing was changed. Your creds stays in the folder of the extension and is not on your PATH.'),
    );
  }
  const text = moveFailedText(places.folder, describeError(error), error instanceof MoveFailed && error.entryMayStay);
  if ((await vscode.window.showErrorMessage(text, 'Try again', 'Close')) === 'Try again') {
    await addToPath(host, rid, agreed);
  }
}

async function say(text: string): Promise<void> {
  await vscode.window.showInformationMessage(text, 'OK');
}

/** The question's yes, or *Leave it*; a question that was only closed does nothing at all. */
export async function consented(question: Question, yes: () => Promise<void>, no: () => Promise<void>): Promise<void> {
  const picked = await vscode.window.showWarningMessage(question.text, question.yes, 'Leave it');
  if (picked === question.yes) {
    await yes();
  } else if (picked === 'Leave it') {
    await no();
  }
}

/** *Remove creds*: what this installation put there, and nothing it did not. */
export async function removeCredsInstall(host: InstallHost, rid: CredsRid, then: () => Promise<void>, agreed?: string): Promise<void> {
  try {
    await removeInstall(host, CREDS_CLI, rid, agreed);
    syncTerminalPath(host.state, stableFolderOf(host));
    void vscode.window.showInformationMessage(`${CREDS_CLI.label} removed.`);
    await then();
  } catch (error) {
    await notRemoved(host, rid, then, error);
  }
}

async function notRemoved(host: InstallHost, rid: CredsRid, then: () => Promise<void>, error: unknown): Promise<void> {
  if (!(error instanceof NeedsConsent)) {
    void vscode.window.showErrorMessage(`Could not remove creds: ${describeError(error)}`);
    return;
  }
  // A program with no marker is left as it is without a question: there is nothing of ours to replace it with.
  if (error.standing === 'foreign') {
    return leftThere(host, rid, `The creds in ${error.folder} was not put there by CredsForDevs: it stays.`);
  }
  await consented(removalQuestion(error.folder), () => removeCredsInstall(host, rid, then, error.seen), () =>
    leftThere(host, rid, `Nothing in ${error.folder} was changed. CredsForDevs no longer counts that creds as its install.`),
  );
}

async function leftThere(host: InstallHost, rid: CredsRid, text: string): Promise<void> {
  const places = placesFor(host, rid);
  if (places !== undefined) {
    await locked(host, () => forgetCreds(places));
    syncTerminalPath(host.state, places.folder);
  }
  await say(text);
}

/** New terminals of a local window get the stable folder at once, for as long as the program is there. */
export function syncTerminalPath(state: RecordStore, folder: string | undefined): void {
  // Only `activate` gives a window its collection.
  const collection = envCollectionIfSet();
  if (collection === undefined) {
    return;
  }
  const wanted = terminalFolder(state, folder);
  if (wanted === undefined) {
    collection.delete('PATH');
  } else {
    collection.append('PATH', `${path.delimiter}${wanted}`);
  }
}

/** A remote window's terminals run on another machine, where this folder is not. */
function terminalFolder(state: RecordStore, folder: string | undefined): string | undefined {
  return isMoved(state) && windowKind(vscode.env.remoteName) === 'local' ? folder : undefined;
}

/** At window start: tidy what was installed, then the terminals of this window. */
export async function startInstallUpkeep(storageDir: string, state: RecordStore, warn: (message: string) => void): Promise<void> {
  await tidyInstalled(storageDir, state, warn);
  try {
    syncTerminalPath(state, stableFolderOf({}));
  } catch (error) {
    warn(`could not set the terminal PATH: ${describeError(error)}`);
  }
}
