import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Putting a new program where an old one may be running (PLAN_session_start_login_shell.md D5). Windows refuses a rename OVER a running executable
 * and allows renaming it away: the old file is renamed aside, the new one takes its name, and the aside file is removed once nothing holds it.
 * No `vscode` import.
 */

/** What a rename or a removal of a file in use fails with. */
const IN_USE: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** A renamed-aside file: `<program>.old-<time of the rename>-<version it was>`. */
const ASIDE = /^(.+)\.old-(\d+)-[^/\\]*$/;

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | undefined)?.code ?? '';

const asideName = (target: string, oldVersion: string): string => `${target}.old-${Date.now()}-${oldVersion === '' ? 'unknown' : oldVersion}`;

/** Renames `staged` over `target`. True when the old file was in use and was renamed aside to make room. */
export async function moveOver(staged: string, target: string, oldVersion: string): Promise<boolean> {
  try {
    await fs.promises.rename(staged, target);
    return false;
  } catch (error) {
    if (!IN_USE.has(codeOf(error)) || !fs.existsSync(target)) {
      throw error;
    }
    await swapAside(staged, target, asideName(target, oldVersion));
    return true;
  }
}

async function swapAside(staged: string, target: string, aside: string): Promise<void> {
  await fs.promises.rename(target, aside);
  try {
    await fs.promises.rename(staged, target);
  } catch (error) {
    await putBack(aside, target);
    throw error;
  }
}

/** The names in `folder`; a folder that is not there holds none. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(folder);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** Removes a file that may still be running: one in use refuses and stays for the next time. */
async function removeUnlessInUse(file: string): Promise<void> {
  try {
    await fs.promises.rm(file, { force: true });
  } catch (error) {
    if (!IN_USE.has(codeOf(error))) {
      throw error;
    }
  }
}

/**
 * Puts a renamed-aside file back where nothing is. A hard link (a copy, where the file system refuses links) never replaces a file, so
 * what another window installed meanwhile stays: a check before a rename could not promise that.
 */
async function putBack(aside: string, target: string): Promise<void> {
  try {
    await fs.promises.link(aside, target).catch(() => fs.promises.copyFile(aside, target, fs.constants.COPYFILE_EXCL));
  } catch (error) {
    if (codeOf(error) === 'EEXIST') {
      return;
    }
    throw error;
  }
  await removeUnlessInUse(aside);
}

const isAsideOf = (name: string, program: string | undefined): boolean => {
  const match = ASIDE.exec(name);
  return match !== null && (program === undefined || match[1] === program);
};

/** Removes what earlier updates renamed aside: of one program, or with none named, of all. */
export async function sweepAside(folder: string, program?: string): Promise<void> {
  for (const name of (await namesIn(folder)).filter((entry) => isAsideOf(entry, program))) {
    await removeUnlessInUse(path.join(folder, name));
  }
}

/** A window that died between the two renames of an update left no program: the newest renamed-aside file of it comes back. */
export async function restoreAside(target: string): Promise<void> {
  if (fs.existsSync(target)) {
    return;
  }
  const folder = path.dirname(target);
  const asides = (await namesIn(folder)).flatMap((name) => {
    const match = ASIDE.exec(name);
    return match !== null && match[1] === path.basename(target) ? [{ name, at: Number(match[2]) }] : [];
  });
  const newest = [...asides].sort((left, right) => right.at - left.at)[0];
  if (newest !== undefined) {
    await putBack(path.join(folder, newest.name), target);
  }
}
