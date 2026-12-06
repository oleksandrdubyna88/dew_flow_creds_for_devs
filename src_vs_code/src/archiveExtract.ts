import { execFile } from 'node:child_process';
import { describeError } from './describeError';
import { systemProgram } from './programLookup';

/**
 * Unpack a release archive with the operating system's own `tar` (it reads both a .tar.gz and a .zip, on every platform the matrix
 * builds for). The program is the system's absolute path — never a name looked up in `PATH` (CWE-426, security review 2026-12-06):
 * an earlier `PATH` entry holding a `tar` of its own must not be what unpacks a download that is about to become an executable.
 * `vscode`-free, so a test can run it on a real archive.
 */
export function unpackArchive(
  archive: string,
  into: string,
  options: { readonly platform?: NodeJS.Platform; readonly exists?: (candidate: string) => boolean; readonly env?: NodeJS.ProcessEnv } = {},
): Promise<void> {
  const program = systemProgram('tar', options.platform, options.exists, options.env);
  if (program === undefined) {
    return Promise.reject(new Error('could not unpack the download (this system has no tar in its own folders)'));
  }
  return new Promise((resolve, reject) => {
    execFile(program, ['-xf', archive, '-C', into], { env: options.env, windowsHide: true }, (error) => {
      if (error) {
        reject(new Error(`could not unpack the download (${describeError(error)})`));
        return;
      }
      resolve();
    });
  });
}
