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

/**
 * A Windows path that names its own drive or share: `C:\x` or `\\server\share`. NOT `\tools` (rooted on the current drive, so it
 * depends on where the process is) and not `C:tools` (relative to the drive's current folder), both of which `path.win32.isAbsolute`
 * calls absolute (security re-check of 2026-12-06, finding L12).
 */
export function isAbsoluteWindows(candidate: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(candidate) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(candidate);
}

/** The `PATH` of an environment: Windows spells it `Path`, and a block holding both is read as `Path` first (the spelling its own tools write). */
export function pathOf(env: NodeJS.ProcessEnv): string | undefined {
  const keys = Object.keys(env).filter((name) => name.toUpperCase() === 'PATH');
  const key = keys.find((name) => name === 'Path') ?? keys.find((name) => name === 'PATH') ?? keys[0];
  return key === undefined ? undefined : env[key];
}

/** A name with no folder part and no drive: the shape Windows searches the current folder for before `PATH`. */
export function isBareProgram(name: string): boolean {
  return name.length > 0 && !/[\\/:]/.test(name);
}

/** The extensions a child started without a shell can run: the others (.bat, .cmd) need a shell, and Node refuses them without one. */
const RUNNABLE_EXTENSIONS: readonly string[] = ['.exe', '.com'];

/** The first existing `.exe`/`.com` of `name` in an ABSOLUTE folder of `pathValue` (`;`-separated); a relative or empty entry (`.`) is skipped. */
export function findOnWindowsPath(name: string, pathValue: string | undefined, exists: (candidate: string) => boolean): string | undefined {
  const spellings = /\.(?:exe|com)$/i.test(name) ? [name] : RUNNABLE_EXTENSIONS.map((extension) => `${name}${extension}`);
  for (const folder of absoluteFolders(pathValue)) {
    const found = spellings.map((spelling) => path.win32.join(folder, spelling)).find((candidate) => exists(candidate));
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The folders of a `;`-separated PATH that are absolute (drive or share), unquoted; a relative or empty entry (`.`) is not one. */
function absoluteFolders(pathValue: string | undefined): string[] {
  return (pathValue ?? '').split(';').map((folder) => unquoted(folder.trim())).filter((folder) => folder.length > 0 && isAbsoluteWindows(folder));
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
  exists?: (candidate: string) => boolean,
): SpawnProgram {
  return startsAsNamed(command, shell, platform) ? { program: command } : lookedUpInPath(command, env, exists);
}

/** Whether the name is handed to the system as it is: off Windows, with a shell, or when it already names a place. */
function startsAsNamed(command: string, shell: boolean, platform: NodeJS.Platform): boolean {
  return platform !== 'win32' || shell || !isBareProgram(command);
}

function lookedUpInPath(command: string, env: NodeJS.ProcessEnv | undefined, exists: ((candidate: string) => boolean) | undefined): SpawnProgram {
  const found = findOnWindowsPath(command, pathOf(env ?? process.env), exists ?? fs.existsSync);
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
  exists?: (candidate: string) => boolean,
  env?: NodeJS.ProcessEnv,
): string | undefined {
  return platform === 'win32' ? existingOf(system32Path(name, env), exists) : POSIX_SYSTEM_FOLDERS.map((folder) => `${folder}/${name}`).find((candidate) => existingOf(candidate, exists) !== undefined);
}

function existingOf(candidate: string, exists: ((candidate: string) => boolean) | undefined): string | undefined {
  return (exists ?? fs.existsSync)(candidate) ? candidate : undefined;
}

/** `<SystemRoot>\System32\<name>.exe`: the root is taken from the environment only when it is an absolute path, else `C:\Windows`. */
function system32Path(name: string, env: NodeJS.ProcessEnv | undefined): string {
  return path.win32.join(windowsRoot(env ?? process.env), 'System32', `${name}.exe`);
}

function windowsRoot(env: NodeJS.ProcessEnv): string {
  return [env.SystemRoot, env.windir].find((value) => value !== undefined && isAbsoluteWindows(value)) ?? 'C:\\Windows';
}

/** What decides whether a program word names an executable: the extensions Windows tries, in its order, where it looks, and the file test. */
export interface ProgramProbe {
  readonly pathValue: string | undefined;
  readonly pathExt: string | undefined;
  readonly exists: (candidate: string) => boolean;
}

/** The probe of this process: its `PATH` (spelled `Path` on Windows), its `PATHEXT`, and the real file system. */
export function processProbe(env: NodeJS.ProcessEnv = process.env): ProgramProbe {
  return { pathValue: pathOf(env), pathExt: env.PATHEXT, exists: fs.existsSync };
}

/** What a spawn is given as its `shell`: the shell, as an absolute path or as `true` off Windows, or the refusal that none is found. */
export type ShellProgram = { readonly shell: string | true } | { readonly missing: string };

/**
 * The shell to hand to `spawn(…, { shell })` (finding H5). On Windows a shell named without a folder (`pwsh.exe`, `powershell.exe`) or `true`
 * (Node's `cmd.exe`) is looked for by `CreateProcess` in the CURRENT folder first, and Run with Secrets starts it in the workspace — a
 * `pwsh.exe` in a repository would run with the secrets in its environment. So a bare shell becomes its absolute path out of `PATH`
 * (Windows PowerShell also from its own folder), `true` becomes `System32\cmd.exe`, and a relative path is `missing`. Off Windows it stands.
 */
export function shellProgram(
  shell: string | true,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists?: (candidate: string) => boolean,
): ShellProgram {
  return platform === 'win32' ? windowsShell(shell, env, exists) : { shell };
}

/** The Windows half of `shellProgram`: `true` is Node's `cmd.exe`, a path stands when absolute, a bare name is looked for. */
function windowsShell(shell: string | true, env: NodeJS.ProcessEnv, exists: ((candidate: string) => boolean) | undefined): ShellProgram {
  if (shell === true) {
    const cmd = systemProgram('cmd', 'win32', exists, env);
    return cmd === undefined ? { missing: 'cmd.exe' } : { shell: cmd };
  }
  return isBareProgram(shell) ? namedShell(shell, env, exists) : absoluteShell(shell);
}

/** A path with a folder stands when it is absolute; a relative one is refused. */
function absoluteShell(shell: string): ShellProgram {
  return isAbsoluteWindows(shell) ? { shell } : { missing: shell };
}

/** A shell named without a folder: out of `PATH`, and Windows PowerShell also from its own folder. */
function namedShell(shell: string, env: NodeJS.ProcessEnv, existsOrDefault: ((candidate: string) => boolean) | undefined): ShellProgram {
  const exists = existsOrDefault ?? fs.existsSync;
  const found = findOnWindowsPath(shell, pathOf(env), exists) ?? ownPowerShell(shell, env, exists);
  return found === undefined ? { missing: shell } : { shell: found };
}

function ownPowerShell(shell: string, env: NodeJS.ProcessEnv, exists: (candidate: string) => boolean): string | undefined {
  const candidate = path.win32.join(windowsRoot(env), 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  return /^powershell(?:\.exe)?$/i.test(shell) && exists(candidate) ? candidate : undefined;
}

/**
 * The absolute path of a tool of Windows' own `System32` folder, for an argv that is started WITHOUT a shell (`taskkill`, `icacls`,
 * `where`). Built, not probed: the file is the system's, and the point is that the name is never left bare for `CreateProcess` to
 * look up in the current folder (CWE-426, re-check of 2026-12-06, finding L12). The root is taken from the environment only when it names a
 * drive or share. Off Windows the name stands.
 */
export function system32Tool(name: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  return platform === 'win32' ? system32Path(name, env) : name;
}
