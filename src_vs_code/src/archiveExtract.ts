import * as fs from 'node:fs';
import { describeError } from './describeError';
import { systemProgram } from './programLookup';
import { type SshExecOutcome, runBounded } from './sshExecRunner';

/** An archive unpacks in seconds; a `tar` that has not finished in this time is stopped, whole tree. */
const UNPACK_TIMEOUT_MS = 120_000;

/**
 * Unpack a release archive with the operating system's own `tar` (it reads both a .tar.gz and a .zip, on every platform the matrix
 * builds for). The program is the system's absolute path — never a name looked up in `PATH` (CWE-426, security review 2026-12-06):
 * an earlier `PATH` entry holding a `tar` of its own must not be what unpacks a download that is about to become an executable.
 * It runs through the one bounded launcher (`runBounded`): a timeout, and the whole process tree killed at it. `vscode`-free, so a test
 * can run it on a real archive.
 */
export async function unpackArchive(
  archive: string,
  into: string,
  options: { readonly platform?: NodeJS.Platform; readonly exists?: (candidate: string) => boolean; readonly env?: NodeJS.ProcessEnv; readonly timeoutMs?: number } = {},
): Promise<void> {
  const program = systemProgram('tar', options.platform, options.exists, options.env);
  if (program === undefined) {
    throw new Error('could not unpack the download (this system has no tar in its own folders)');
  }
  reportOutcome(await runTar(program, ['-xf', archive, '-C', into], options));
}

/** Nothing when tar finished and succeeded; otherwise the error that says how it did not. */
function reportOutcome(outcome: SshExecOutcome): void {
  if (outcome.timedOut) {
    throw new Error('could not unpack the download (tar did not finish in time and was stopped)');
  }
  if (outcome.exitCode !== 0) {
    throw new Error(`could not unpack the download (tar exited with ${String(outcome.exitCode)}: ${outcome.stderr.trim().slice(0, 300)})`);
  }
}

/** The one bounded launch; a program that could not even start is reported in the same words. */
async function runTar(program: string, args: string[], options: { readonly env?: NodeJS.ProcessEnv; readonly timeoutMs?: number }): Promise<SshExecOutcome> {
  try {
    return await runBounded(program, args, false, { env: options.env ?? process.env, timeoutMs: options.timeoutMs ?? UNPACK_TIMEOUT_MS });
  } catch (error) {
    throw new Error(`could not unpack the download (${describeError(error)})`);
  }
}

/**
 * The executable bit, which the archive carries and the copy does not. Set by the runtime itself (no `chmod` program, so no `PATH` entry
 * can answer, CWE-426). A failure is REPORTED, with the file and the reason: an install that could not make its binary runnable must not
 * say it succeeded. Windows has no such bit.
 */
export async function makeExecutable(
  file: string,
  platform: NodeJS.Platform = process.platform,
  chmod: (path: string, mode: number) => Promise<void> = fs.promises.chmod,
): Promise<void> {
  if (platform !== 'win32') {
    await setMode(file, chmod);
  }
}

async function setMode(file: string, chmod: (path: string, mode: number) => Promise<void>): Promise<void> {
  try {
    await chmod(file, 0o755);
  } catch (error) {
    throw new Error(`could not make ${file} executable (${describeError(error)}); the install did not finish`);
  }
}
