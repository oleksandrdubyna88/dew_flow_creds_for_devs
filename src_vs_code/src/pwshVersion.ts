import * as childProcess from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { findOnWindowsPath, isAbsoluteWindows, pathOf } from './programLookup';

/**
 * The version of a PowerShell 7 (`pwsh`) on this Windows machine, read by running it (`hostShell.nativeArgumentMode` needs it:
 * before 7.3 a native argument with a double quote is split wrong).
 *
 * <p>ASYNCHRONOUS (security re-check of 2026-12-06, finding M10): the program starts in the background and the extension host never
 * waits on it. A decision that needs the version asks `readPwshVersion` (a promise) where it can wait, or `knownPwshVersion` (what is
 * already read) where it cannot; a version not yet read is `undefined`, which `nativeArgumentMode` reads as UNKNOWN and the road
 * refuses, never as new. The program is found by an ABSOLUTE path out of `PATH`, never the current folder (CWE-426). No profile, a
 * short bound; only an answer that is a version is kept, so a failed read is asked again the next time.</p>
 */
const BOUND_MS = 4_000;

const versions = new Map<string, string>();
const asking = new Map<string, Promise<string | undefined>>();

/** The absolute path of the `pwsh` a shell path names, or `undefined` (not a pwsh, not Windows, not found). */
export function pwshProgramOf(shellPath: string | undefined, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (platform !== 'win32' || shellPath === undefined || !/^pwsh(?:\.exe)?$/i.test(path.win32.basename(shellPath))) {
    return undefined;
  }
  return isAbsoluteWindows(shellPath) ? shellPath : findOnWindowsPath('pwsh.exe', pathOf(env), fs.existsSync);
}

function ask(program: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      childProcess.execFile(
        program,
        ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'],
        { encoding: 'utf8', timeout: BOUND_MS, windowsHide: true },
        (error, stdout) => {
          const text = error ? '' : String(stdout).trim();
          resolve(/^\d+\.\d+/.test(text) ? text : undefined);
        },
      );
    } catch {
      resolve(undefined);
    }
  });
}

/** The version of the `pwsh` a shell path names, read now (once at a time per program); `undefined` when it cannot be read. */
export function readPwshVersion(shellPath: string | undefined, platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  const program = pwshProgramOf(shellPath, platform);
  if (program === undefined) {
    return Promise.resolve(undefined);
  }
  const key = program.toLowerCase();
  const kept = versions.get(key);
  if (kept !== undefined) {
    return Promise.resolve(kept);
  }
  const pending = asking.get(key) ?? ask(program).then((version) => {
    asking.delete(key);
    if (version !== undefined) {
      versions.set(key, version);
    }
    return version;
  });
  asking.set(key, pending);
  return pending;
}

/** What is already read of a `pwsh`'s version — and a read is started in the background when it is not, for the next time. */
export function knownPwshVersion(shellPath: string | undefined, platform: NodeJS.Platform = process.platform): string | undefined {
  const program = pwshProgramOf(shellPath, platform);
  if (program === undefined) {
    return undefined;
  }
  const kept = versions.get(program.toLowerCase());
  if (kept === undefined) {
    void readPwshVersion(shellPath, platform);
  }
  return kept;
}
