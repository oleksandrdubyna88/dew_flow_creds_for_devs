import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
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
 * directory on somebody's `PATH` is a change to their machine that outlives the extension and
 * that nothing here would ever clean up. The storage folder is ours: uninstalling the extension
 * removes it, and the full path is what gets copied into an MCP client's config anyway.</p>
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

interface InstallRecord {
  version: string;
}

/** What reading the install records takes of a memento. */
interface RecordedInstalls {
  get<T>(key: string): T | undefined;
}

export interface InstallHost {
  /** The extension's own storage — created if absent, removed when the extension is. */
  readonly storage: vscode.Uri;
  readonly state: vscode.Memento;
}

/** Where this product's binary lives once installed. */
export function binaryPath(host: InstallHost, product: CredsProduct, rid: CredsRid): vscode.Uri {
  return binaryIn(host.storage, product, rid);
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
  return state.get<InstallRecord>(stateKey(product))?.version ?? '';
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
 * Download the asset, extract the one file, and put it where it belongs.
 *
 * <p>Through a temporary directory that is removed either way: a half-written binary left beside
 * the real one is the kind of thing that gets run six months later.</p>
 */
async function download(
  host: InstallHost,
  product: CredsProduct,
  rid: CredsRid,
  version: string,
): Promise<Placed> {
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

    const extracted = vscode.Uri.joinPath(scratch, ...entryPathIn(product, rid, version).split('/'));
    return await placed(extracted, binaryPath(host, product, rid), recordedVersion(host.state, product));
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
 * refuses the install. <b>Unpublished</b> — a release cut before checksums existed, or a network
 * that answered the asset and not the sum — proceeds, because refusing would break installing a
 * real release over a file that was never published; the caller says so out loud.</p>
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

/** The hex digest a `.sha256` file names, or nothing when the release publishes none. */
async function publishedSum(sumUrl: string): Promise<string | undefined> {
  try {
    const response = await fetch(sumUrl, { headers: { 'User-Agent': 'creds-for-devs' } });
    if (!response.ok) {
      return undefined;
    }
    return digestIn(await response.text());
  } catch {
    return undefined;
  }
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
  return { rid, action, choices: [...choicesFor(product, action), ...inWsl] };
}

/** Perform whichever choice was picked. Answers the path when one is now installed. */
export async function performInstall(
  host: InstallHost,
  product: CredsProduct,
  rid: CredsRid,
  version: string,
): Promise<vscode.Uri> {
  const { target, replacedRunning } = await download(host, product, rid, version);
  await host.state.update(stateKey(product), { version } satisfies InstallRecord);
  if (replacedRunning) {
    void vscode.window.showInformationMessage(
      `${product.label} ${version} is installed. The old one was running and was renamed aside: restart the program that runs it (for the MCP server, your MCP client) to use the new one.`,
    );
  }
  await sweepBeside(target);
  return target;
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
export async function tidyInstalled(storageDir: string, state: RecordedInstalls, warn: (message: string) => void): Promise<void> {
  const rid = ridFor(process.platform, process.arch);
  if (rid === undefined) {
    return;
  }
  const bin = path.join(storageDir, 'bin'); // plain paths: a window-start cleanup asks nothing of the editor
  try {
    for (const product of [CREDS_MCP, CREDS_CLI].filter((one) => recordedVersion(state, one) !== '')) {
      await restoreAside(path.join(bin, binaryNameFor(product, rid)));
    }
    await sweepAside(bin);
  } catch (error) {
    warn(`could not tidy the installed programs: ${describeError(error)}`);
  }
}

/** Take it away again, record included — a removal that left the record would read as installed. */
export async function removeInstall(
  host: InstallHost,
  product: CredsProduct,
  rid: CredsRid,
): Promise<void> {
  try {
    await vscode.workspace.fs.delete(binaryPath(host, product, rid), { useTrash: false });
  } catch {
    // Already gone is the outcome asked for.
  }
  await sweepBeside(binaryPath(host, product, rid));
  await host.state.update(stateKey(product), undefined);
}
