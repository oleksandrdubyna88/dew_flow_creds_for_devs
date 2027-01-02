import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CredsProduct, CredsRid, entryPathIn } from '../credsInstall';
import { loadWithVscode } from './vscodeStub';

/**
 * The world the installer tests stand in: the editor's file system over the real one, the download answered by fixed bytes, and the unpacking
 * and the mode by the two functions `binaryInstaller` imports from `archiveExtract`. A rename or a removal of the module's own can be made to
 * fail the way a running program makes it fail on Windows.
 */

export const VERSION = '9.9.9';

export interface Uri {
  readonly fsPath: string;
}

export interface Host {
  readonly storage: Uri;
  readonly state: { get(key: string): unknown; update(key: string, value: unknown): Promise<void> };
  readonly recorded: string[];
}

export interface Installer {
  credsForWsl(host: Host): string;
  performInstall(host: Host, product: CredsProduct, rid: CredsRid, version: string): Promise<Uri>;
  removeInstall(host: Host, product: CredsProduct, rid: CredsRid): Promise<void>;
  tidyInstalled(storageDir: string, state: Host['state'], warn: (message: string) => void): Promise<void>;
  binaryPath(host: { storage: Uri }, product: CredsProduct, rid: CredsRid): Uri;
}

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

export interface Failures {
  readonly modeFails?: boolean;
  readonly renameFails?: boolean;
  /** The module's own rename, asked before it runs: a code to fail with, or nothing to let it through. */
  readonly renameRefuses?: (from: string, to: string) => string | undefined;
  /** The module's own removal, the same way. */
  readonly removalRefuses?: (file: string) => string | undefined;
  /** False leaves the module's own file calls real: the test of a really running program. */
  readonly stubNodeFs?: boolean;
}

function refused(code: string | undefined, call: () => Promise<void>): Promise<void> {
  return code === undefined ? call() : Promise.reject(Object.assign(new Error(`${code}: refused`), { code }));
}

function nodeFs({ renameFails = false, renameRefuses, removalRefuses }: Failures): typeof fs {
  const rename = (from: string, to: string): Promise<void> =>
    renameFails ? Promise.reject(new Error('EBUSY: could not rename')) : refused(renameRefuses?.(from, to), () => fs.promises.rename(from, to));
  const rm = (file: string, options?: fs.RmOptions): Promise<void> => refused(removalRefuses?.(file), () => fs.promises.rm(file, options));
  return { ...fs, promises: { ...fs.promises, rename, rm } } as unknown as typeof fs;
}

export interface World {
  readonly subject: Installer;
  /** What the module told the person. */
  readonly told: string[];
}

export function installerWorld(product: CredsProduct, rid: CredsRid, failures: Failures = {}): World {
  const told: string[] = [];
  const say = (message: string): Promise<undefined> => {
    told.push(message);
    return Promise.resolve(undefined);
  };
  const vscode = {
    Uri: { file: (fsPath: string): Uri => ({ fsPath }), joinPath: (base: Uri, ...parts: string[]): Uri => ({ fsPath: path.join(base.fsPath, ...parts) }) },
    workspace: { fs: { ...fsOfTheEditor, rename: overwritingRename(failures.renameFails === true) } },
    window: { showWarningMessage: say, showInformationMessage: say },
  };
  const mocks = {
    './archiveExtract': {
      // The archive "contains" the new binary at the path the release layout names.
      unpackArchive: (_archive: string, into: string): Promise<void> => {
        const file = path.join(into, ...entryPathIn(product, rid, VERSION).split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'NEW');
        return Promise.resolve();
      },
      makeExecutable: (file: string): Promise<void> => {
        if (failures.modeFails === true) {
          return Promise.reject(new Error(`could not make ${file} executable (EPERM); the install did not finish`));
        }
        fs.chmodSync(file, 0o700);
        return Promise.resolve();
      },
    },
    ...(failures.stubNodeFs === false ? {} : { 'node:fs': nodeFs(failures) }),
    './githubReleases': { latestRelease: () => Promise.resolve(undefined) },
    './wslCliInstall': { wslChoicesFor: () => [] },
    './wslCliSetup': { hasWslRecords: () => false },
  };
  return { subject: loadWithVscode<Installer>('../binaryInstaller', vscode, mocks), told };
}

/** `fetch` answers the asset with fixed bytes and its checksum with the digest of them, or with `sum`. */
export async function withDownload<T>(body: () => Promise<T>, sum?: () => Response): Promise<T> {
  const original = globalThis.fetch;
  const bytes = new TextEncoder().encode('an archive');
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  const answer = (url: string): Response => (url.endsWith('.sha256') ? (sum?.() ?? new Response(`${digest}  asset\n`)) : new Response(bytes));
  globalThis.fetch = ((url: string): Promise<Response> => later(() => answer(String(url)))) as typeof fetch;
  try {
    return await body();
  } finally {
    globalThis.fetch = original;
  }
}

/** A host whose memento holds `installed` as the version of every product, and records which keys were written. */
export function hostIn(dir: string, installed?: string): Host {
  const recorded: string[] = [];
  return {
    storage: { fsPath: dir },
    state: {
      get: () => (installed === undefined ? undefined : { version: installed }),
      update: (key) => {
        recorded.push(key);
        return Promise.resolve();
      },
    },
    recorded,
  };
}

/** A working install of the old program, as the folder holds it before an update. */
export function oldInstall(subject: Installer, host: { storage: Uri }, product: CredsProduct, rid: CredsRid): string {
  const target = subject.binaryPath(host, product, rid).fsPath;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'OLD', { mode: 0o700 });
  return target;
}
