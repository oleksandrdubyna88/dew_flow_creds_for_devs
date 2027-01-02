import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { moveOver, restoreAside, sweepAside } from './binaryReplace';
import { describeError } from './describeError';
import {
  CREDS_CLI,
  CREDS_MCP,
  CredsAction,
  CredsProduct,
  CredsRid,
  InstalledCreds,
  actionFor,
  assetNameFor,
  binaryNameFor,
  choicesFor,
  digestIn,
  entryPathIn,
  ridFor,
} from './credsInstall';
import { makeExecutable, unpackArchive } from './archiveExtract';
import { latestRelease } from './githubReleases';
import { wslChoicesFor } from './wslCliInstall';
import { installLock } from './installLock';
import { CredsPlaces, InstallRecord, RecordStore, assertMayTouch, pathChoices, removeCreds, tidyCreds, updateCreds } from './stableCreds';
import { MARKER_FILE, stableFolder } from './stableInstall';
import { systemPathFor } from './systemPath';
import { hasWslRecords } from './wslCliSetup';

/**
 * Putting a published binary on this machine, and the menu that offers to.
 *
 * <p>The decisions are all next door in `credsInstall.ts`, which is pure and tested; this half
 * is the part that touches the network, the disk and a person. It serves both binaries —
 * `creds` for a terminal, `creds-mcp` for an agent — because the only differences between them
 * are three strings, and a second copy of this would have drifted at the first fix.</p>
 *
 * <p><b>Into the extension's own storage, not onto the PATH.</b> Writing an executable into a
 * directory on somebody's `PATH` is a change to their machine that outlives the extension. The
 * storage folder is ours: uninstalling the extension removes it, and the full path is what gets
 * copied into an MCP client's config anyway. `creds` leaves it only when the person asks for it on
 * their PATH (*Add to PATH*, #159): then it lives in the stable folder, its record says so, and
 * what is put there is recorded well enough to be taken away again (`stableCreds.ts`).</p>
 *
 * <p><b>The download is verified, the way `install.sh` verifies it.</b> Every release publishes a
 * `.sha256` beside each asset, and the shell installer has refused a mismatch since it was
 * written. This path did not check at all until a security pass found the asymmetry (2026-08-27):
 * two ways to install the same binary, one of which trusted whatever arrived. A release cut before
 * checksums existed has none, and that case is reported out loud rather than skipped silently — a
 * quiet skip is indistinguishable from a check that passed, which is the failure mode the shell
 * script already had a comment about.</p>
 *
 * <p><b>Extraction runs `tar`.</b> Node ships gzip but no zip reader, and this extension has
 * zero runtime dependencies — a constraint that has already cost it a file format. `tar` reads
 * both archives and is present on every platform the release matrix builds for: Windows 10 and
 * later ship bsdtar as `tar.exe`, which handles a zip. The alternative was a hand-written zip
 * reader in a credential manager, to save one process launch that happens once.</p>
 *
 * <p><b>A program that is running is replaced too</b> (`binaryReplace.ts`): Windows refuses to overwrite it, so it is renamed aside,
 * the person is told to restart what runs it, and the aside file is removed once it is free.</p>
 */

/** Where the extension remembers what it installed. Keyed per product. */
function stateKey(product: CredsProduct): string {
  return `credsInstall.${product.binary}`;
}

/** What reading the install records takes of a memento. */
interface RecordedInstalls {
  get<T>(key: string): T | undefined;
}

export interface InstallHost {
  /** The extension's own storage — created if absent, removed when the extension is. */
  readonly storage: vscode.Uri;
  readonly state: vscode.Memento;
  /** The stable folder; the machine's own unless the host names another. */
  readonly stable?: string;
}

export function stableFolderOf(host: Pick<InstallHost, 'stable'>): string | undefined {
  return host.stable ?? stableFolder(process.platform, process.env, os.homedir());
}

/** What a move, an update and a removal in the stable folder work on; `undefined` when the machine names no such folder. */
export function placesFor(host: InstallHost, rid: CredsRid): CredsPlaces | undefined {
  const folder = stableFolderOf(host);
  const storageBinary = binaryIn(host.storage, CREDS_CLI, rid).fsPath;
  return folder === undefined ? undefined : { state: host.state, storageBinary, folder, paths: systemPathFor(process.platform) };
}

const recordOf = (state: RecordedInstalls, product: CredsProduct): InstallRecord | undefined => state.get<InstallRecord>(stateKey(product));

/** The stable folder, when this product's record says the program is there. Only `creds` ever moves. */
function movedTo(host: InstallHost, product: CredsProduct): string | undefined {
  return product.binary === CREDS_CLI.binary && recordOf(host.state, product)?.location === 'stable' ? stableFolderOf(host) : undefined;
}

/** Where this product's binary lives once installed: where its record says. */
export function binaryPath(host: InstallHost, product: CredsProduct, rid: CredsRid): vscode.Uri {
  const folder = movedTo(host, product);
  return folder === undefined ? binaryIn(host.storage, product, rid) : vscode.Uri.file(path.join(folder, binaryNameFor(product, rid)));
}

/**
 * The Windows `creds` a WSL relay is started with, or `''`. The stable copy too when the recorded one is gone: another window
 * may have moved it while this one still remembers the old record. With nothing recorded here, another's copy is not taken up.
 */
export function credsForWsl(host: InstallHost): string {
  const rid = ridFor(process.platform, process.arch);
  if (rid === undefined) {
    return '';
  }
  const recorded = binaryPath(host, CREDS_CLI, rid).fsPath;
  return fs.existsSync(recorded) ? recorded : movedSince(host, binaryNameFor(CREDS_CLI, rid));
}

const movedSince = (host: InstallHost, name: string): string => (recordedVersion(host.state, CREDS_CLI) === '' ? '' : movedCopy(stableFolderOf(host), name));

function movedCopy(folder: string | undefined, name: string): string {
  if (folder === undefined || !fs.existsSync(path.join(folder, MARKER_FILE))) {
    return '';
  }
  return fs.existsSync(path.join(folder, name)) ? path.join(folder, name) : '';
}

const waiting = (): (() => void) => {
  const shown = vscode.window.setStatusBarMessage('$(sync~spin) CredsForDevs: another window is installing — waiting for it to finish…');
  return () => shown.dispose();
};

/** Run while no other window installs, moves or removes. */
export function locked<T>(host: Pick<InstallHost, 'storage'>, work: () => Promise<T>): Promise<T> {
  return installLock(host.storage.fsPath, waiting).run(work);
}

/** The same path from the storage folder alone — for a caller that holds no whole `InstallHost`. */
export function binaryIn(storage: vscode.Uri, product: CredsProduct, rid: CredsRid): vscode.Uri {
  return vscode.Uri.joinPath(storage, 'bin', binaryNameFor(product, rid));
}

/**
 * The version recorded when this product was last installed here — `''` when it never was.
 *
 * <p>The stale WSL install check compares against it (plan §5.8): it is the Windows half the copied
 * WSL block points at, so it is what "current" means for a distribution.</p>
 */
export function recordedVersion(state: RecordedInstalls, product: CredsProduct): string {
  return recordOf(state, product)?.version ?? '';
}

async function installedRecord(
  host: InstallHost,
  product: CredsProduct,
  rid: CredsRid,
): Promise<InstalledCreds | undefined> {
  const record = host.state.get<InstallRecord>(stateKey(product));
  if (record === undefined) {
    return undefined;
  }
  return { version: record.version, present: await exists(binaryPath(host, product, rid)) };
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** Where an install put the program, and whether the old one was in use and had to be renamed aside. */
interface Placed {
  readonly target: vscode.Uri;
  readonly replacedRunning: boolean;
}

/**
 * Download the asset, extract the one file, and hand it to `use`.
 *
 * <p>Through a temporary directory that is removed either way: a half-written binary left beside
 * the real one is the kind of thing that gets run six months later.</p>
 */
async function download<T>(
  host: InstallHost,
  product: CredsProduct,
  rid: CredsRid,
  version: string,
  use: (extracted: vscode.Uri) => Promise<T>,
): Promise<T> {
  const asset = assetNameFor(product, rid, version);
  const url = `https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/releases/download/${product.tagPrefix}${version}/${asset}`;
  const response = await fetch(url, { headers: { 'User-Agent': 'creds-for-devs' } });
  if (!response.ok) {
    throw new Error(`the release does not carry ${asset} (HTTP ${response.status})`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const verdict = await verify(bytes, `${url}.sha256`);
  if (verdict.kind === 'mismatch') {
    throw new Error(
      `the download does not match the checksum this release publishes — refusing to install it (expected ${verdict.expected}, got ${verdict.actual})`,
    );
  }
  if (verdict.kind === 'unpublished') {
    // Said out loud rather than skipped silently: a quiet skip is indistinguishable from a check
    // that passed, which is the failure mode `install.sh` already carries a comment about.
    void vscode.window.showWarningMessage(
      `${product.label}: this release publishes no checksum, so the download was NOT verified.`,
    );
  }

  const scratch = vscode.Uri.joinPath(host.storage, `.download-${product.binary}`);
  await vscode.workspace.fs.createDirectory(scratch);
  try {
    const archive = vscode.Uri.joinPath(scratch, asset);
    await vscode.workspace.fs.writeFile(archive, bytes);
    await extract(archive, scratch);

    return await use(vscode.Uri.joinPath(scratch, ...entryPathIn(product, rid, version).split('/')));
  } finally {
    await vscode.workspace.fs.delete(scratch, { recursive: true, useTrash: false });
  }
}

/**
 * The new file in place of the old one only when it is complete and executable: copied beside the target, made executable there, then renamed over
 * it, so a failed `chmod`, copy or rename leaves the old install working (and recorded as the version it was; CodeRabbit threads CVGIS, Czb8r). The
 * staged copy goes either way.
 */
async function placed(extracted: vscode.Uri, target: vscode.Uri, oldVersion: string): Promise<Placed> {
  const staged = vscode.Uri.joinPath(target, '..', `.installing-${path.basename(target.fsPath)}`);
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(target, '..'));
  try {
    await vscode.workspace.fs.copy(extracted, staged, { overwrite: true });
    await makeExecutable(staged.fsPath);
    // A plain rename over the old file: the editor's `rename(..., { overwrite: true })` deletes the target FIRST (VS Code 1.93, `FileService.doMoveCopy`), so a
    // rename that then failed would have lost the working install (CodeRabbit thread Czb8r). The bin folder is a local folder of the extension's own storage.
    const replacedRunning = await moveOver(staged.fsPath, target.fsPath, oldVersion);
    return { target, replacedRunning };
  } catch (error) {
    await vscode.workspace.fs.delete(staged, { useTrash: false }).then(undefined, () => undefined); // the staged copy may not exist; the install's own error is the one to report
    throw error;
  }
}

/**
 * Whether these bytes are what the release says they are.
 *
 * <p>Three outcomes and they are not the same. <b>Matched</b> is the ordinary one. <b>Mismatch</b>
 * refuses the install. <b>Unpublished</b>, a release cut before checksums existed (GitHub answers 404),
 * proceeds, because refusing would break installing a real release over a file that was never published;
 * the caller says so out loud. A sum that could not be READ is none of these: it refuses, because somebody
 * who can hold back one answer could otherwise have any file installed.</p>
 */
async function verify(
  bytes: Uint8Array,
  sumUrl: string,
): Promise<{ kind: 'matched' | 'unpublished' } | { kind: 'mismatch'; expected: string; actual: string }> {
  const expected = await publishedSum(sumUrl);
  if (expected === undefined) {
    return { kind: 'unpublished' };
  }
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  return actual === expected ? { kind: 'matched' } : { kind: 'mismatch', expected, actual };
}

/** The checksum could not be told: neither the sum nor the answer that there is none. */
const unread = (why: string): Error =>
  new Error(`the checksum of this release could not be read (${why}), so the download was not checked and nothing was installed. Try again`);

/** The hex digest a `.sha256` file names, or nothing when the release publishes none. Throws when that cannot be told. */
async function publishedSum(sumUrl: string): Promise<string | undefined> {
  const response = await fetch(sumUrl, { headers: { 'User-Agent': 'creds-for-devs' } }).catch((error: unknown) => {
    throw unread(describeError(error));
  });
  return response.status === 404 ? undefined : digestOf(response);
}

async function digestOf(response: Response): Promise<string> {
  if (!response.ok) {
    throw unread(`HTTP ${response.status}`);
  }
  const digest = digestIn(await response.text());
  if (digest === undefined) {
    throw unread('the answer holds no checksum');
  }
  return digest;
}

/** `tar` reads both a .tar.gz and a .zip, on every platform the matrix builds for; the system's own, by absolute path (`archiveExtract`). */
function extract(archive: vscode.Uri, into: vscode.Uri): Promise<void> {
  return unpackArchive(archive.fsPath, into.fsPath);
}

/** What the menu should say and offer, for this product on this machine. */
export async function installMenu(
  host: InstallHost,
  product: CredsProduct,
): Promise<{ rid: CredsRid | undefined; action: CredsAction; choices: string[] }> {
  const rid = ridFor(process.platform, process.arch);
  const installed = rid === undefined ? undefined : await installedRecord(host, product, rid);
  const action = actionFor(rid, process.platform, await latestRelease(product.tagPrefix), installed);
  // E2: an installed `creds` on Windows can be set up in WSL, and a recorded distribution cleaned up from there.
  const inWsl = wslChoicesFor(product, action, process.platform, hasWslRecords(host.state));
  const choices = choicesFor(product, action);
  const offered = stableFolderOf(host) === undefined ? choices : pathChoices(choices, product, action, recordOf(host.state, product));
  return { rid, action, choices: [...offered, ...inWsl] };
}

/**
 * Perform whichever choice was picked. Answers the path when one is now installed. `agreed` is what the person allowed to be
 * replaced in the stable folder; without it a program there that is not ours raises `NeedsConsent`.
 */
export function performInstall(
  host: InstallHost,
  product: CredsProduct,
  rid: CredsRid,
  version: string,
  agreed?: string,
): Promise<vscode.Uri> {
  return locked(host, async () => {
    const places = movedTo(host, product) === undefined ? undefined : placesFor(host, rid);
    const running = places === undefined ? await intoStorage(host, product, rid, version) : await intoStable(host, places, rid, version, agreed);
    if (running) {
      void vscode.window.showInformationMessage(
        `${product.label} ${version} is installed. The old one was running and was renamed aside: restart the program that runs it (for the MCP server, your MCP client) to use the new one.`,
      );
    }
    return binaryPath(host, product, rid);
  });
}

/** True when the old program was running and was renamed aside. */
async function intoStorage(host: InstallHost, product: CredsProduct, rid: CredsRid, version: string): Promise<boolean> {
  const { target, replacedRunning } = await download(host, product, rid, version, (extracted) =>
    placed(extracted, binaryIn(host.storage, product, rid), recordedVersion(host.state, product)),
  );
  await host.state.update(stateKey(product), { installId: recordOf(host.state, product)?.installId, version } satisfies InstallRecord);
  await sweepBeside(target);
  return replacedRunning;
}

async function intoStable(host: InstallHost, places: CredsPlaces, rid: CredsRid, version: string, agreed: string | undefined): Promise<boolean> {
  await assertMayTouch(places, agreed); // before the download: a question is asked at once
  return download(host, CREDS_CLI, rid, version, (extracted) => updateCreds(places, extracted.fsPath, version, agreed));
}

/** The install or removal is done whatever the sweep meets; a file it could not remove is said, and the next window start tries again. */
async function sweepBeside(target: vscode.Uri): Promise<void> {
  // Only this program's: another one may still need its own back (a window that died in the middle of its update).
  await sweepAside(path.dirname(target.fsPath), path.basename(target.fsPath)).catch((error: unknown) => {
    void vscode.window.showWarningMessage(`An old copy of a program could not be removed: ${describeError(error)}`);
  });
}

/**
 * At window start: a recorded program whose file is missing (the window died in the middle of an update) gets its renamed-aside file back,
 * and then what earlier updates left aside is removed.
 */
export async function tidyInstalled(storageDir: string, state: RecordStore, warn: (message: string) => void): Promise<void> {
  const rid = ridFor(process.platform, process.arch);
  if (rid === undefined) {
    return;
  }
  const tidy = async (): Promise<void> => {
    await tidyStorage(path.join(storageDir, 'bin'), state, rid); // plain paths: a window-start cleanup asks nothing of the editor
    await tidyMoved(storageDir, state, rid);
  };
  try {
    await whileNobodyInstalls(storageDir, state, tidy);
  } catch (error) {
    warn(`could not tidy the installed programs: ${describeError(error)}`);
  }
}

/**
 * Another window holding the lock is installing, between its renames: it tidies after itself. With nothing recorded there is
 * nothing to disturb, and no lock folder is made for it.
 */
function whileNobodyInstalls(storageDir: string, state: RecordedInstalls, tidy: () => Promise<void>): Promise<void> {
  const recorded = [CREDS_MCP, CREDS_CLI].some((one) => recordedVersion(state, one) !== '');
  return recorded ? installLock(storageDir).runOrSkip(tidy, () => undefined) : tidy();
}

const isMoved = (state: RecordedInstalls): boolean => recordOf(state, CREDS_CLI)?.location === 'stable';

async function tidyStorage(bin: string, state: RecordedInstalls, rid: CredsRid): Promise<void> {
  // A program that moved to the stable folder has nothing to get back here.
  const here = [CREDS_MCP, CREDS_CLI].filter((one) => recordedVersion(state, one) !== '' && !(one === CREDS_CLI && isMoved(state)));
  for (const product of here) {
    await restoreAside(path.join(bin, binaryNameFor(product, rid)));
  }
  await sweepAside(bin);
}

/** The stable folder of a moved `creds`, and its storage copy when nothing names it any more. */
async function tidyMoved(storageDir: string, state: RecordStore, rid: CredsRid): Promise<void> {
  const folder = stableFolderOf({});
  if (folder === undefined || !isMoved(state)) {
    return;
  }
  const storageBinary = path.join(storageDir, 'bin', binaryNameFor(CREDS_CLI, rid));
  // Tidying edits no PATH.
  await tidyCreds({ state, folder, storageBinary, paths: systemPathFor(process.platform) });
}

/** Take it away again, record included — a removal that left the record would read as installed. */
export function removeInstall(host: InstallHost, product: CredsProduct, rid: CredsRid, agreed?: string): Promise<void> {
  return locked(host, async () => {
    const places = reachedStable(host, product, rid);
    return places === undefined ? removeFromStorage(host, product, rid) : removeCreds(places, agreed);
  });
}

/** A record that names an installation has moved, or was stopped on the way: then the stable folder is looked at too. */
function reachedStable(host: InstallHost, product: CredsProduct, rid: CredsRid): CredsPlaces | undefined {
  const named = product === CREDS_CLI && recordOf(host.state, product)?.installId !== undefined;
  return named ? placesFor(host, rid) : undefined;
}

async function removeFromStorage(host: InstallHost, product: CredsProduct, rid: CredsRid): Promise<void> {
  const binary = binaryIn(host.storage, product, rid);
  try {
    await vscode.workspace.fs.delete(binary, { useTrash: false });
  } catch {
    // Already gone is the outcome asked for.
  }
  await sweepBeside(binary);
  await host.state.update(stateKey(product), undefined);
}
