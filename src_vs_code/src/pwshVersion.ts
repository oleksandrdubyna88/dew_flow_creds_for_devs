import * as childProcess from 'node:child_process';
import { findOnWindowsPath } from './programLookup';
import * as fs from 'node:fs';

/**
 * The version of the PowerShell 7 that this machine's `pwsh.exe` is, read once (`hostShell.isLegacyPowerShell` needs it: before 7.3
 * a native argument with a double quote is split wrong). Windows only; `undefined` when there is no `pwsh` on `PATH`, it does not
 * answer in time, or its answer is not a version. The program is started by its ABSOLUTE path out of `PATH` (never the current folder,
 * CWE-426) with no profile and a short bound.
 */
export function probePwshVersion(pathValue: string | undefined = process.env.PATH ?? process.env.Path): string | undefined {
  const program = findOnWindowsPath('pwsh.exe', pathValue, fs.existsSync);
  if (program === undefined) {
    return undefined;
  }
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
