import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { moveOver, restoreAside, sweepAside } from './binaryReplace';

/**
 * The one folder outside the extension's storage that `creds` can live in (#159): where it is, who owns what is in it, and how a
 * program is put there and taken away. No `vscode` import.
 *
 * <p>A marker beside the program says which installation put it there, what its bytes were, and whether the `PATH` entry and the
 * folder are ours to take away. Nothing here touches a program another installation, or a person, put there until that was agreed to.</p>
 */

export const MARKER_FILE = 'creds.owner.json';
const INSTALLED_BY = 'remsoftdev.creds-for-devs';

export interface Marker {
  readonly installedBy: string;
  readonly version: string;
  readonly sha256: string;
  readonly installId: string;
  readonly pathEntryAdded: boolean;
  readonly folderCreated: boolean;
}

/** `%LOCALAPPDATA%\Programs\creds` on Windows, `~/.local/bin` elsewhere; `undefined` when the machine names neither. */
export function stableFolder(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string | undefined {
  if (platform === 'win32') {
    return env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Programs', 'creds') : undefined;
  }
  return home ? path.posix.join(home, '.local', 'bin') : undefined;
}

/**
 * Whose the program in that folder is. `free`: nothing there. `ours`: this installation's marker and the bytes it names, or no
 * program at all. `foreign`: a program with no marker. `claimed`: another installation's marker, or bytes changed since.
 */
export type Standing = 'free' | 'ours' | 'foreign' | 'claimed';

export interface Found {
  readonly standing: Standing;
  readonly marker?: Marker;
  /** Whose marker and which bytes were there: what a consent is given for, and checked against. */
  readonly seen: string;
}

/** Raised instead of touching a program that is not this installation's, until the person has agreed to exactly that. */
export class NeedsConsent extends Error {
  constructor(
    readonly standing: 'foreign' | 'claimed',
    readonly folder: string,
    readonly seen: string,
  ) {
    super(`the creds in ${folder} is not this installation's`);
  }
}

/** `agreed` is the `seen` of the program the person was asked about: one that changed since is asked about again. */
export function mayTouch(found: Found, folder: string, agreed: string | undefined): void {
  if ((found.standing === 'foreign' || found.standing === 'claimed') && found.seen !== agreed) {
    throw new NeedsConsent(found.standing, folder, found.seen);
  }
}

export async function standingOf(folder: string, name: string, installId: string | undefined): Promise<Found> {
  const text = await textOf(path.join(folder, MARKER_FILE));
  const binary = path.join(folder, name);
  if (text === undefined) {
    return { standing: (await there(binary)) ? 'foreign' : 'free', seen: await seenOf(undefined, binary) };
  }
  return markedStanding(binary, markerFrom(text), installId);
}

const writtenBy = (marker: Marker | undefined, installId: string | undefined): marker is Marker => marker !== undefined && marker.installId === installId;

async function markedStanding(binary: string, marker: Marker | undefined, installId: string | undefined): Promise<Found> {
  const ours = writtenBy(marker, installId) && (await unchanged(binary, marker));
  return { standing: ours ? 'ours' : 'claimed', marker, seen: await seenOf(marker, binary) };
}

const seenOf = async (marker: Marker | undefined, binary: string): Promise<string> => `${marker?.installId ?? ''}:${await sha256Of(binary).catch(() => '')}`;

async function unchanged(binary: string, marker: Marker): Promise<boolean> {
  return !(await there(binary)) || (await sha256Of(binary).catch(() => '')) === marker.sha256;
}

function markerFrom(text: string): Marker | undefined {
  try {
    const value = JSON.parse(text) as Partial<Marker> | null;
    return isMarker(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isMarker(value: Partial<Marker> | null): value is Marker {
  return [value?.installId, value?.sha256].every((field) => typeof field === 'string');
}

const notThere = (error: unknown): undefined => {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    throw error;
  }
  return undefined;
};

const textOf = (file: string): Promise<string | undefined> => fs.promises.readFile(file, 'utf8').catch(notThere);

/** A link counts, whatever it points at: it holds the name. */
export const there = async (file: string): Promise<boolean> => (await fs.promises.lstat(file).catch(notThere)) !== undefined;

const sha256Of = async (file: string): Promise<string> => crypto.createHash('sha256').update(await fs.promises.readFile(file)).digest('hex');

/** What the marker of one placement says, but for the bytes, which are read from the file placed. */
export interface Claim {
  readonly version: string;
  readonly installId: string;
  readonly pathEntryAdded: boolean;
  /** Kept from this installation's earlier marker; a folder made now counts whatever this says. */
  readonly folderCreated?: boolean;
}

/** A program and its marker, in place while what they replaced is still beside them. */
export interface Placement {
  /** Write the marker again with another answer about the `PATH` entry. */
  mark(pathEntryAdded: boolean): Promise<void>;
  /** Drop what was replaced; true when an old program is still running and stays aside for a later sweep. */
  commit(): Promise<boolean>;
  /** Everything as it was. */
  undo(): Promise<void>;
}

/** What one file was before this placement: nothing, or the copy kept beside it. */
interface Kept {
  readonly file: string;
  readonly aside?: string;
}

const asideFor = (file: string): string => `${file}.old-${Date.now()}-replaced`;

/** A name about to be written is freed first and then created: a link left under it is never written through. */
async function freed(file: string): Promise<string> {
  await fs.promises.rm(file, { force: true });
  return file;
}

async function writeWhole(file: string, text: string): Promise<void> {
  const draft = await freed(`${file}.writing`);
  await fs.promises.writeFile(draft, text, { encoding: 'utf8', flag: 'wx' });
  await fs.promises.rename(draft, file);
}

/** The marker stays readable while it is being replaced: copied aside, then overwritten by a rename. */
async function copyAside(file: string): Promise<Kept> {
  if (!(await there(file))) {
    return { file };
  }
  const aside = asideFor(file);
  await fs.promises.copyFile(file, aside, fs.constants.COPYFILE_EXCL);
  return { file, aside };
}

async function moveAside(file: string): Promise<Kept> {
  if (!(await there(file))) {
    return { file };
  }
  if ((await fs.promises.lstat(file)).isDirectory()) {
    throw new Error(`${file} is a folder, so no program can be put there`);
  }
  const aside = asideFor(file);
  await fs.promises.rename(file, aside);
  return { file, aside };
}

async function putBack(kept: Kept): Promise<void> {
  if (kept.aside === undefined) {
    await fs.promises.rm(kept.file, { force: true }).catch(() => undefined);
    return;
  }
  await moveOver(kept.aside, kept.file, 'replaced');
}

/** True when the file is still in use and stays. */
const stays = (file: string | undefined): Promise<boolean> =>
  file === undefined ? Promise.resolve(false) : fs.promises.rm(file, { force: true }).then(() => false, () => true);

const removeIfEmpty = (folder: string): Promise<void> => fs.promises.rmdir(folder).catch(() => undefined);

/**
 * `source` copied beside its place and made executable, the old marker and program kept aside, the marker written and the copy
 * renamed into the name. A failure puts everything back. The old program goes aside before the new marker is written, so that a
 * killed window never leaves it beside a marker that describes another.
 */
export async function place(source: string, folder: string, name: string, claim: Claim): Promise<Placement> {
  const created = (await fs.promises.mkdir(folder, { recursive: true })) !== undefined;
  const staged = path.join(folder, `.installing-${name}`);
  const target = path.join(folder, name);
  const markerFile = path.join(folder, MARKER_FILE);
  const kept: Kept[] = [];
  const undo = async (): Promise<void> => {
    for (const one of [...kept].reverse()) {
      await putBack(one);
    }
    await fs.promises.rm(staged, { force: true });
    if (created) {
      await removeIfEmpty(folder);
    }
  };
  try {
    await fs.promises.copyFile(source, await freed(staged), fs.constants.COPYFILE_EXCL);
    await fs.promises.chmod(staged, 0o755);
    const marker: Marker = { installedBy: INSTALLED_BY, ...claim, sha256: await sha256Of(staged), folderCreated: created || claim.folderCreated === true };
    // eslint-disable-next-line no-restricted-syntax -- the text of a marker file, never markup
    const mark = (pathEntryAdded: boolean): Promise<void> => writeWhole(markerFile, `${JSON.stringify({ ...marker, pathEntryAdded })}\n`);
    kept.push(await copyAside(markerFile));
    kept.push(await moveAside(target));
    await mark(claim.pathEntryAdded);
    await fs.promises.rename(staged, target);
    const commit = async (): Promise<boolean> => (await Promise.all(kept.map((one) => stays(one.aside)))).includes(true);
    return { mark, commit, undo };
  } catch (error) {
    await undo();
    throw error;
  }
}

/** A placement a killed process left half done: the program or marker it moved aside comes back, and the leftovers go. */
export async function tidyStable(folder: string, name: string): Promise<void> {
  for (const one of [name, MARKER_FILE]) {
    await restoreAside(path.join(folder, one));
    await sweepAside(folder, one);
  }
}

/**
 * The program, the marker, the `PATH` entry only when `removeEntry` answers it was ours, and the folder only when we made it and it
 * is empty. The program goes first: one that is running refuses, and then nothing else is taken.
 */
export async function removeFrom(folder: string, name: string, marker: Marker | undefined, removeEntry: (() => Promise<void>) | undefined): Promise<void> {
  await fs.promises.rm(path.join(folder, name), { force: true });
  await removeEntry?.();
  await fs.promises.rm(path.join(folder, MARKER_FILE), { force: true });
  await sweepAside(folder, name);
  await sweepAside(folder, MARKER_FILE);
  if (marker?.folderCreated === true) {
    await removeIfEmpty(folder);
  }
}
