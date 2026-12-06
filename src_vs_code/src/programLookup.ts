import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Where a bare program name is looked for when a child is started WITHOUT a shell (CWE-426, security review 2026-12-06).
 *
 * <p>On Windows `CreateProcess` — and Node's `spawn` with `shell: false` on top of it — searches the CURRENT folder first for a
 * program named without a directory (`git`, `psql`, `ssh-keyscan`), and only then `PATH`. A caller that starts a program in a
 * folder the vault does not control (a working folder holding a repository somebody else wrote: `git ls-files` with
 * `cwd`, `psql` with the entry's password in its environment) then runs the folder's own `git.exe` or `psql.exe`, handing it the
 * password. The cure is one rule at the one road: a bare name is looked up in the ABSOLUTE folders of `PATH` only, and
 * the child is started by its full path. Pure: the platform, the `PATH` text and the file test are arguments.</p>
 */

/** A name with no folder part and no drive: the shape Windows searches the current folder for before `PATH`. */
export function isBareProgram(name: string): boolean {
  return name.length > 0 && !/[\\/:]/.test(name);
}

/** The extensions a child started without a shell can run: the others (.bat, .cmd) need a shell, and Node refuses them without one. */
const RUNNABLE_EXTENSIONS: readonly string[] = ['.exe', '.com'];

/** The first existing `.exe`/`.com` of `name` in an ABSOLUTE folder of `pathValue` (`;`-separated); a relative or empty entry (`.`) is skipped. */
export function findOnWindowsPath(name: string, pathValue: string | undefined, exists: (candidate: string) => boolean): string | undefined {
  const spellings = /\.(?:exe|com)$/i.test(name) ? [name] : RUNNABLE_EXTENSIONS.map((extension) => `${name}${extension}`);
  for (const folder of (pathValue ?? '').split(';')) {
    const trimmed = unquoted(folder.trim());
    if (trimmed.length === 0 || !path.win32.isAbsolute(trimmed)) {
      continue;
    }
    const found = spellings.map((spelling) => path.win32.join(trimmed, spelling)).find((candidate) => exists(candidate));
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** What a spawn is given for a program: the name as it is, its absolute path, or the refusal that no such program is on `PATH`. */
export type SpawnProgram = { readonly program: string } | { readonly missing: string };

/**
 * The program to hand to `spawn(…, { shell: false })`. Off Windows, or with a shell, or with a name that already names a
 * place, the name stands. On Windows a bare name becomes its absolute path in `PATH`, or `missing` — never the bare name, which
 * would be found in the current folder.
 */
export function spawnProgram(
  command: string,
  shell: boolean,
  env: NodeJS.ProcessEnv | undefined,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync,
): SpawnProgram {
  if (platform !== 'win32' || shell || !isBareProgram(command)) {
    return { program: command };
  }
  const source = env ?? process.env;
  const key = Object.keys(source).find((name) => name.toUpperCase() === 'PATH');
  const found = findOnWindowsPath(command, key === undefined ? undefined : source[key], exists);
  return found === undefined ? { missing: command } : { program: found };
}

/** A PATH entry may be written inside double quotes (`"C:\Program Files\Git\cmd"`): the quotes are not part of the folder. */
function unquoted(text: string): string {
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
}

/** The folders of a POSIX system that hold its own tools, in the order a distribution lays them out (`/bin` is a link to `/usr/bin` on most). */
const POSIX_SYSTEM_FOLDERS: readonly string[] = ['/usr/bin', '/bin'];

/**
 * The absolute path of a tool that ships with the operating system (`tar`, `chmod`), looked for in the system's own folders and
 * NEVER in `PATH`: an earlier `PATH` entry (a user-writable folder, a repository's `node_modules/.bin`) holding a program of the same
 * name would otherwise run in its place (CWE-426). Windows: `<SystemRoot>\System32\<name>.exe` (the root is taken from the
 * environment only when it is an absolute path). `undefined` when the system folders hold no such file.
 */
export function systemProgram(
  name: string,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (platform === 'win32') {
    const root = [env.SystemRoot, env.windir].find((value) => value !== undefined && path.win32.isAbsolute(value)) ?? 'C:\\Windows';
    const candidate = path.win32.join(root, 'System32', `${name}.exe`);
    return exists(candidate) ? candidate : undefined;
  }
  return POSIX_SYSTEM_FOLDERS.map((folder) => `${folder}/${name}`).find((candidate) => exists(candidate));
}
