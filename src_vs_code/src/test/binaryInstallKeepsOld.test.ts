import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { CREDS_CLI, CredsProduct, CredsRid, entryPathIn, ridFor } from '../credsInstall';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { loadWithVscode } from './vscodeStub';

/**
 * An update of an installed tool replaces the old binary only with a file that is already complete and executable: a `chmod` that fails
 * leaves the OLD install in place, readable by the menu as the version it was (CodeRabbit thread CVGIS of PR #467). The editor's file
 * system is stood in for by the real one, the download by a fixed answer, and the unpacking and the mode by the two functions
 * `binaryInstaller` imports from `archiveExtract`.
 */

const scope = cleanupScope();
after(() => scope.close());

const RID = ridFor('linux', 'x64') as CredsRid;
const VERSION = '9.9.9';

interface Uri {
  readonly fsPath: string;
}

interface Installer {
  performInstall(host: { storage: Uri; state: { get(): undefined; update(key: string, value: unknown): Promise<void> } }, product: CredsProduct, rid: CredsRid, version: string): Promise<Uri>;
  binaryPath(host: { storage: Uri }, product: CredsProduct, rid: CredsRid): Uri;
}

/** The file system the module sees: `workspace.fs` over the real one, `Uri.joinPath` as the editor has it. */
/** A synchronous file call as the promise the editor's API returns (a throw becomes a rejection). */
const later = <T>(call: () => T): Promise<T> => Promise.resolve().then(call);
const fsOfTheEditor = {
  stat: (uri: Uri): Promise<fs.Stats> => later(() => fs.statSync(uri.fsPath)),
  createDirectory: (uri: Uri): Promise<void> => later(() => void fs.mkdirSync(uri.fsPath, { recursive: true })),
  writeFile: (uri: Uri, bytes: Uint8Array): Promise<void> => later(() => fs.writeFileSync(uri.fsPath, bytes)),
  copy: (from: Uri, to: Uri): Promise<void> => later(() => fs.copyFileSync(from.fsPath, to.fsPath)),
  rename: (from: Uri, to: Uri): Promise<void> => later(() => fs.renameSync(from.fsPath, to.fsPath)),
  delete: (uri: Uri): Promise<void> => later(() => fs.rmSync(uri.fsPath, { recursive: true, force: true })),
};

/**
 * The editor's `rename` as VS Code 1.93 does it with `overwrite: true`: the target is deleted FIRST, then the provider renames (`FileService.doMoveCopy`).
 * When that rename then fails, the old file is already gone (CodeRabbit thread Czb8r). `renameFails` makes the rename step fail after the delete.
 */
function overwritingRename(renameFails: boolean): (from: Uri, to: Uri, options?: { overwrite?: boolean }) => Promise<void> {
  return (from, to, options) => later(() => {
    if (options?.overwrite === true) {
      fs.rmSync(to.fsPath, { force: true });
    }
    if (renameFails) {
      throw new Error('EBUSY: the provider could not rename');
    }
    fs.renameSync(from.fsPath, to.fsPath);
  });
}

interface Failures {
  readonly modeFails?: boolean;
  readonly renameFails?: boolean;
}

function installer({ modeFails = false, renameFails = false }: Failures): Installer {
  const vscode = {
    Uri: { joinPath: (base: Uri, ...parts: string[]): Uri => ({ fsPath: path.join(base.fsPath, ...parts) }) },
    workspace: { fs: { ...fsOfTheEditor, rename: overwritingRename(renameFails) } },
    window: { showWarningMessage: (): Promise<undefined> => Promise.resolve(undefined) },
  };
  const mocks = {
    './archiveExtract': {
      // The archive "contains" the new binary at the path the release layout names.
      unpackArchive: (_archive: string, into: string): Promise<void> => {
        const file = path.join(into, ...entryPathIn(CREDS_CLI, RID, VERSION).split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'NEW');
        return Promise.resolve();
      },
      makeExecutable: (file: string): Promise<void> => {
        if (modeFails) {
          return Promise.reject(new Error(`could not make ${file} executable (EPERM); the install did not finish`));
        }
        fs.chmodSync(file, 0o755);
        return Promise.resolve();
      },
    },
    // The module's own rename of a local file: a failing one must leave the target as it was (a rename deletes nothing first).
    'node:fs': { ...fs, promises: { ...fs.promises, rename: (from: string, to: string): Promise<void> => (renameFails ? Promise.reject(new Error('EBUSY: could not rename')) : fs.promises.rename(from, to)) } },
    './githubReleases': { latestRelease: () => Promise.resolve(undefined) },
    './wslCliInstall': { wslChoicesFor: () => [] },
    './wslCliSetup': { hasWslRecords: () => false },
  };
  return loadWithVscode<Installer>('../binaryInstaller', vscode, mocks);
}

/** `fetch` answers the asset with fixed bytes and its checksum with the digest of them. */
async function withDownload<T>(body: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const bytes = new TextEncoder().encode('an archive');
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  globalThis.fetch = ((url: string): Promise<Response> => Promise.resolve(String(url).endsWith('.sha256') ? new Response(`${digest}  asset\n`) : new Response(bytes))) as typeof fetch;
  try {
    return await body();
  } finally {
    globalThis.fetch = original;
  }
}

function host(dir: string): { storage: Uri; state: { get(): undefined; update(key: string, value: unknown): Promise<void> }; recorded: string[] } {
  const recorded: string[] = [];
  return { storage: { fsPath: dir }, state: { get: () => undefined, update: (key) => { recorded.push(key); return Promise.resolve(); } }, recorded };
}

function oldInstall(subject: Installer, h: { storage: Uri }): string {
  const target = subject.binaryPath(h, CREDS_CLI, RID).fsPath;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'OLD', { mode: 0o755 });
  return target;
}

test('T42 an update whose chmod fails keeps the old binary, records no version, and leaves no half-made file beside it', async () => {
  const dir = ownedDir(scope, 'installKeepsOld');
  const subject = installer({ modeFails: true });
  const h = host(dir);
  const target = oldInstall(subject, h);
  await withDownload(async () => assert.rejects(subject.performInstall(h, CREDS_CLI, RID, VERSION), /could not make .* executable/));
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD', 'the installed file is still the one that was working');
  assert.deepEqual(h.recorded, [], 'no new version was recorded');
  assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)], 'no staged file is left in the bin folder');
});

test('T42 an update that succeeds replaces the old binary with the new, executable one and records the version (the positive of the same fixture)', async () => {
  const dir = ownedDir(scope, 'installReplaces');
  const subject = installer({});
  const h = host(dir);
  const target = oldInstall(subject, h);
  const returned = await withDownload(() => subject.performInstall(h, CREDS_CLI, RID, VERSION));
  assert.equal(returned.fsPath, target);
  assert.equal(fs.readFileSync(target, 'utf8'), 'NEW');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(target).mode & 0o111, 0o111, 'executable'); // Windows keeps no POSIX execute bits: chmod there changes only the write permission (CodeRabbit thread Czb9s)
  }
  assert.equal(h.recorded.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
});

test('T52 an update whose final rename fails keeps the old binary: the old file is not deleted before the rename (CodeRabbit thread Czb8r)', async () => {
  const dir = ownedDir(scope, 'installRenameFails');
  const subject = installer({ renameFails: true });
  const h = host(dir);
  const target = oldInstall(subject, h);
  await withDownload(async () => assert.rejects(subject.performInstall(h, CREDS_CLI, RID, VERSION), /EBUSY/));
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD', 'the installed file is still the one that was working');
  assert.deepEqual(h.recorded, [], 'no new version was recorded');
  assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)], 'the staged file is gone');
});
