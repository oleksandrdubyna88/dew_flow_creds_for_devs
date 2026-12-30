import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { type DbClientVerdict, type DbDriverFile, dbClientVerdict, driverVersionOf } from './bridgedDbClient';
import type { DbClient, DbProfileRow } from './bridgedDbProfile';
import { CLIENTS_UNLOADABLE } from './bridgedDbSentences';
import { NOBODYS_KEY } from './containerDbLaunch';
import { MAX_EXEC_TIMEOUT_MS } from './brokerProtocol';

/**
 * A bridged database query's client in a Linux container on the laptop (change 11.1, the 72-hour slice, S3). Pure of `vscode`.
 *
 * <p>On Windows no (client, system) pair is served, so the client runs in an image built from `containers/db-clients.Containerfile` and started
 * with the laptop's container tool (`wslc`). The profile table names the container as a platform of its own; its rows serve only the builds of
 * that recipe, and the image is asked, before it serves a query, which clients it carries ({@link containerVerdict}).</p>
 *
 * <p><b>The password never stands on a command line.</b> It goes in an env file ({@link writeEnvFile}): owner-only, in the extension's own
 * storage folder, named at random, removed when the run ends, and swept at activation for a run a crash interrupted. The tool's `--env-file`
 * keeps spaces and `=` (measured 2026-11-25); a value with a line break cannot be said in that file and is refused.</p>
 *
 * <p><b>The run is held short.</b> `--rm`, `--pull never` (only the image the registration built), `--cap-drop ALL`, the user nobody (65534);
 * the probe also has no network. Measured on `wslc` 3.0.5: it has no `--read-only` and no `--security-opt`, and `--memory` makes it print a
 * swap warning on the run's stderr (which would reach the agent), so no memory limit is set.</p>
 */

/** Where each client stands in the image. */
export const CLIENTS_IN_IMAGE: Readonly<Record<DbClient, string>> = { psql: '/opt/creds/psql', mysql: '/opt/creds/mysql', sqlcmd: '/opt/mssql-tools18/bin/sqlcmd' };

/** The user the client runs as: nobody. */
export const CONTAINER_USER = '65534:65534';

/** The image recipe, shipped with the extension. */
export const DB_CONTAINERFILE = 'db-clients.Containerfile';

/** The folder of the env files, under the extension's storage folder. */
export const ENV_FILES_DIR = 'db-env';

/** The container tool and the image this window runs a bridged client in. */
export interface ContainerRuntime {
  /** The tool's absolute path (`wslc.exe`); a test names another tool with the same `run` words. */
  readonly tool: string;
  /** The image's reference: the tag {@link imageTagOf} gives the recipe. */
  readonly image: string;
}

/** The image's tag: named after the recipe's own bytes, so a changed recipe is a new image and never the old one under its name. */
export function imageTagOf(containerfile: string): string {
  return `creds-db-clients:${crypto.createHash('sha256').update(containerfile).digest('hex').slice(0, 16)}`;
}

/** The tool on Windows: `%ProgramFiles%\WSL\wslc.exe`, when it is there. */
export function wslcPath(env: NodeJS.ProcessEnv, exists: (file: string) => boolean = fs.existsSync): string | undefined {
  const tool = wslcUnder(programFilesOf(env));
  return tool !== undefined && exists(tool) ? tool : undefined;
}

const programFilesOf = (env: NodeJS.ProcessEnv): string | undefined => env.ProgramFiles ?? env.PROGRAMFILES;

const wslcUnder = (programFiles: string | undefined): string | undefined => (programFiles === undefined ? undefined : path.win32.join(programFiles, 'WSL', 'wslc.exe'));

/** What every run says first: removed after it ends, only the local image, no capability, as nobody. */
const HELD = ['run', '--rm', '--pull', 'never', '--cap-drop', 'ALL', '--user', CONTAINER_USER];

/**
 * The probe: every client's version lines after a line `== <client>`, the driver file the ODBC configuration names, and how many files or libraries
 * of the clients, the driver, `socat` and the name wrapper cannot be found (`missing <n>`). The last is measured, not assumed: an image whose
 * `apt-get autoremove` took a library the driver loads printed the right version and driver, and every query then ended "Can't open lib". The key
 * `mysql` encrypts to counts as well: without it `mysql` gives the password to a server that asks (`containerDbLaunch.ts`).
 */
export const PROBE_SCRIPT = [
  `echo '== psql'; ${CLIENTS_IN_IMAGE.psql} --version`,
  `echo '== mysql'; ${CLIENTS_IN_IMAGE.mysql} --version`,
  `echo '== sqlcmd'; ${CLIENTS_IN_IMAGE.sqlcmd} -? 2>&1 | head -3`,
  "echo '== files'; d=$(sed -n 's/^Driver=//p' /etc/odbcinst.ini); echo \"$d\"",
  `missing=$( (openssl pkey -pubin -noout -in ${NOBODYS_KEY} 2>/dev/null || echo 'not found'; for f in ${Object.values(CLIENTS_IN_IMAGE).join(' ')} "$d" /usr/bin/socat /usr/lib/x86_64-linux-gnu/libnss_wrapper.so; do [ -f "$f" ] || echo 'not found'; ldd "$f" 2>&1; done) | grep -c 'not found')`,
  'echo "missing $missing"',
].join('; ');

/** The arguments of the probe. */
export function probeArgv(runtime: ContainerRuntime): string[] {
  return [...HELD, '--network', 'none', runtime.image, '/bin/sh', '-c', PROBE_SCRIPT];
}

/** The arguments that build the image from the shipped recipe (the registration command). */
export function buildArgv(runtime: ContainerRuntime, containerfile: string): string[] {
  return ['build', '-t', runtime.image, '-f', containerfile, path.dirname(containerfile)];
}

/**
 * The image's answer to the probe, read against the `container` rows: a verdict whose file is the client's path IN the image. The image is
 * named by a tag of the recipe and run with `--pull never`, so what answered is what a query of the same window starts.
 */
export function containerVerdict(rows: readonly DbProfileRow[], client: DbClient, exit: number | null, stdout: string): DbClientVerdict {
  const lines = stdout.split(/\r?\n/);
  return lines.includes('missing 0') ? readVerdict(rows, client, exit, lines) : { ok: false, sentence: CLIENTS_UNLOADABLE };
}

/** The client's own version lines read against its row, for `sqlcmd` with the driver the probe named. */
function readVerdict(rows: readonly DbProfileRow[], client: DbClient, exit: number | null, lines: readonly string[]): DbClientVerdict {
  const driver = client === 'sqlcmd' ? driverOfProbe(sectionOf(lines, 'files')) : undefined;
  const verdict = dbClientVerdict(rows, client, 'container', exit, sectionOf(lines, client).join('\n'), driver);
  const file = CLIENTS_IN_IMAGE[client];
  return verdict.ok ? { ...verdict, file: { program: client, path: file, realPath: file, size: 0, mtimeMs: 0, launcher: false } } : verdict;
}

/** The lines after `== <name>`, up to the next such line. */
function sectionOf(lines: readonly string[], name: string): readonly string[] {
  const rest = lines.slice(lines.indexOf(`== ${name}`) + 1);
  const end = rest.findIndex((line) => line.startsWith('== '));
  return !lines.includes(`== ${name}`) ? [] : rest.slice(0, end < 0 ? undefined : end);
}

/** The driver file the probe printed (the one line that is a path), with the version its name gives; `undefined` when there is none. */
function driverOfProbe(lines: readonly string[]): DbDriverFile | undefined {
  const driverPath = lines.find((line) => line.startsWith('/')) ?? '';
  const version = driverVersionOf(driverPath);
  return version === undefined ? undefined : { path: driverPath, realPath: driverPath, size: 0, mtimeMs: 0, version };
}

/** The label of a query's container: the process id of the window it belongs to. */
export const CONTAINER_LABEL = 'creds-db-window';

/** A little over the longest call: a container ends by itself after it, and an env file older than it serves no run. */
export const LONGEST_RUN_MS = MAX_EXEC_TIMEOUT_MS + 60_000;

/** The arguments that start a query's container: no network, and nothing in it but a `sleep` that ends it when nobody else does. */
export function startArgv(runtime: ContainerRuntime, name: string): string[] {
  return ['run', '-d', ...HELD.slice(1), '--network', 'none', '--name', name, '--label', `${CONTAINER_LABEL}=${process.pid}`, runtime.image, 'sleep', String(LONGEST_RUN_MS / 1000)];
}

/** What a window names its things by: its process id and a random word. */
export const windowWord = (): string => `${process.pid}-${crypto.randomBytes(12).toString('hex')}`;

/**
 * Whether the process of a window is gone. Signal 0 only asks; `EPERM` means that it is there under another user. The number can be another
 * program's by now: that is met by the age of an env file and by the container's own end.
 */
export function windowGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'EPERM';
  }
}

/** An env file written for one run, and its removal. */
export interface EnvFile {
  readonly path: string;
  remove(): void;
}

/**
 * Writes `env` as `NAME=value` lines into a new owner-only file in `<storageDir>/db-env`, or answers why it cannot: a value with a line break
 * (or a NUL) cannot be said in an env file, and a name must be a plain variable name.
 */
export function writeEnvFile(storageDir: string, env: Readonly<Record<string, string>>): EnvFile | { readonly refused: string } {
  const refused = envRefusal(env);
  if (refused !== undefined) {
    return { refused };
  }
  const dir = path.join(storageDir, ENV_FILES_DIR);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${windowWord()}.env`);
  fs.writeFileSync(file, Object.entries(env).map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600, flag: 'wx' });
  return { path: file, remove: () => fs.rmSync(file, { force: true }) };
}

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

/** Why `env` cannot be written as an env file: a name that is not a plain variable name, or a value with a line break or a NUL. */
function envRefusal(env: Readonly<Record<string, string>>): string | undefined {
  const bad = Object.entries(env).find(([name, value]) => !ENV_NAME.test(name) || /[\r\n\0]/.test(value));
  return bad === undefined ? undefined : `the value of ${ENV_NAME.test(bad[0]) ? bad[0] : 'a variable'} cannot be handed to the container (a line break)`;
}

/**
 * Removes the env files that no run needs (a crash, a killed host): at activation, before any bridged query of this window can run. The storage
 * folder is shared by the windows, so the file of a live window stays, unless it is older than any run. The count removed.
 */
export function sweepEnvFiles(storageDir: string): number {
  const dir = path.join(storageDir, ENV_FILES_DIR);
  const left = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((name) => name.endsWith('.env') && envFileIsLeft(path.join(dir, name)));
  left.forEach((name) => fs.rmSync(path.join(dir, name), { force: true }));
  return left.length;
}

/**
 * Whether no run needs the file. This window's own number is an earlier process's: nothing of this window runs yet. A name with no number was
 * written by an older version, and nothing says whose it is.
 */
function envFileIsLeft(file: string): boolean {
  const named = /^(\d+)-/.exec(path.basename(file));
  return named === null || named[1] === String(process.pid) || windowGone(Number(named[1])) || isOlderThanAnyRun(file);
}

/** A file that went away meanwhile (its own window removed it) needs nothing more. */
function isOlderThanAnyRun(file: string): boolean {
  const written = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  return written !== undefined && Date.now() - written > LONGEST_RUN_MS;
}
