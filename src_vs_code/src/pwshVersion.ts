import * as childProcess from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { findOnWindowsPath } from './programLookup';

/**
 * The version of a PowerShell 7 (`pwsh`) on this Windows machine, read by running it once (`hostShell.nativeArgumentMode` needs it:
 * before 7.3 a native argument with a double quote is split wrong). `undefined` off Windows, when the program cannot be found
 * (by an ABSOLUTE path out of `PATH`, never the current folder, CWE-426), when it does not answer in time or when its answer is not a
 * version: the caller then says so (`unknownPowerShellSentence`) instead of guessing. No profile, a short bound.
 */
function versionOf(program: string): string | undefined {
  try {
    const out = childProcess.execFileSync(program, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], {
      encoding: 'utf8',
      timeout: 4_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const text = out.trim();
    return /^\d+\.\d+/.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

/** The first `pwsh` on `PATH`. */
export function probePwshVersion(pathValue: string | undefined = process.env.PATH ?? process.env.Path): string | undefined {
  const program = findOnWindowsPath('pwsh.exe', pathValue, fs.existsSync);
  return program === undefined ? undefined : versionOf(program);
}

const known = new Map<string, string | undefined>();

/**
 * The version of the `pwsh` a shell path names (an absolute path, or a bare `pwsh`/`pwsh.exe` found on `PATH`), asked once per
 * program. `undefined` for anything that is not a `pwsh`, and off Windows.
 */
export function pwshVersionOfShell(shellPath: string | undefined, platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform !== 'win32' || shellPath === undefined || !/^pwsh(?:\.exe)?$/i.test(path.win32.basename(shellPath))) {
    return undefined;
  }
  const program = path.win32.isAbsolute(shellPath) ? shellPath : findOnWindowsPath('pwsh.exe', process.env.PATH ?? process.env.Path, fs.existsSync);
  if (program === undefined) {
    return undefined;
  }
  if (!known.has(program.toLowerCase())) {
    known.set(program.toLowerCase(), versionOf(program));
  }
  return known.get(program.toLowerCase());
}
