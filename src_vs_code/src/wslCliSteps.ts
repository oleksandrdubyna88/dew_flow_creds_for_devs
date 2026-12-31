import { installArgv, installFailure, installedPathFrom, wslPathArgv } from './wslMcpInstall';
import {
  INSTALL_TIMEOUT_MS,
  CliCheck,
  ProbeResult,
  RecordedCliInstall,
  STEP_TIMEOUT_MS,
  catArgv,
  cliHelpArgv,
  configEnvArgv,
  configHomeFrom,
  directoryOf,
  isSafePath,
  loginFindsArgv,
  loginRow,
  mkdirArgv,
  mktempArgv,
  mvArgv,
  otherRoutesArgv,
  otherRoutesRow,
  plainFindsArgv,
  plainRow,
  pointerNames,
  pointerPathsIn,
  pointerText,
  readsPointerRow,
  readsThePointer,
  rmArgv,
  roundTripArgv,
  roundTripRow,
  saidLine,
  stoppedRow,
  teeArgv,
  tempFrom,
  testArgv,
} from './wslCliInstall';
import { onlyAbsolutePath } from './wslProcess';

/**
 * The CLI setup inside one distribution, step by step (E2.2–E2.4 of `PLAN_creds_cli_reachable_from_every_caller_E2.md`).
 *
 * <p>No `vscode`, and the process is injected: `run` is `wslProcess.runWslStep` in the extension and a fake in the
 * tests. Nothing here throws on an expected failure — each one becomes a row that names the step and what the program
 * said, and a distribution whose pointer was not written is not recorded.</p>
 */

/** One bounded `wsl.exe` step: argv, a deadline, and what goes to stdin. Every step spawns without `WSLENV`. */
export type StepRunner = (argv: readonly string[], ms: number, input?: string) => Promise<ProbeResult>;

/** What a setup produced: its rows in order, and the record when the pointer was written. */
export interface CliSetupResult {
  readonly rows: readonly CliCheck[];
  readonly record?: RecordedCliInstall;
}

type Failed = { readonly kind: 'failed'; readonly step: string; readonly said: string };

const REFUSED = 'a path that cannot be passed safely was refused';

const ok = (result: ProbeResult): result is Extract<ProbeResult, { kind: 'exited' }> =>
  result.kind === 'exited' && result.code === 0;

/** A refused argv (`[]`) is never run: it answers like a program that could not start. */
async function runChecked(run: StepRunner, argv: readonly string[], ms: number, input?: string): Promise<ProbeResult> {
  return argv.length === 0 ? { kind: 'exited', code: null, stdout: '', stderr: REFUSED } : run(argv, ms, input);
}

function said(result: ProbeResult): string {
  return result.kind === 'timeout' ? `no answer in ${STEP_TIMEOUT_MS / 1000} s` : saidLine(result.stderr) || `exit ${String(result.code)}`;
}

const failed = (step: string, result: ProbeResult): Failed => ({ kind: 'failed', step, said: said(result) });

/** One step's wanted value, or the row that stops the setup. */
const stopped = (value: string | CliCheck): value is CliCheck => typeof value !== 'string';

// ---------- the pointer write (E2.2, cornerstone) ----------

export type WriteOutcome = { kind: 'written' } | Failed;

/**
 * `mkdir -p`, `mktemp`, `tee` (the path on stdin), `mv -f` — the pointer replaced whole or not at all.
 *
 * <p>A failure after `mktemp` removes the temporary file; the pointer that was there stays byte for byte, because
 * nothing but the final rename ever touches it.</p>
 */
export async function writePointer(run: StepRunner, distro: string, pointer: string, windowsBinaryInWsl: string): Promise<WriteOutcome> {
  if (![pointer, windowsBinaryInWsl].every(isSafePath)) {
    return { kind: 'failed', step: 'check the paths', said: REFUSED };
  }
  const temp = await mintTemp(run, distro, directoryOf(pointer));
  return typeof temp === 'string' ? fill(run, distro, temp, pointer, windowsBinaryInWsl) : temp;
}

/** The directory made, and a temporary file in it named — or why not. */
async function mintTemp(run: StepRunner, distro: string, dir: string): Promise<string | Failed> {
  const made = await runChecked(run, mkdirArgv(distro, dir), STEP_TIMEOUT_MS);
  if (!ok(made)) {
    return failed(`create ${dir}`, made);
  }
  const minted = await runChecked(run, mktempArgv(distro, dir), STEP_TIMEOUT_MS);
  const temp = ok(minted) ? tempFrom(minted.stdout, dir) : '';
  return temp === '' ? failed(`create a temporary file in ${dir}`, minted) : temp;
}

async function fill(run: StepRunner, distro: string, temp: string, pointer: string, windowsBinaryInWsl: string): Promise<WriteOutcome> {
  const written = await runChecked(run, teeArgv(distro, temp), STEP_TIMEOUT_MS, pointerText(windowsBinaryInWsl));
  const failure = ok(written) ? await moveInto(run, distro, temp, pointer) : failed(`write ${temp}`, written);
  return failure === undefined ? { kind: 'written' } : discard(run, distro, temp, failure);
}

/** Remove the temporary file after a failed write; a removal that failed too is said, not swallowed (code gate, finding 2). */
async function discard(run: StepRunner, distro: string, temp: string, failure: Failed): Promise<Failed> {
  const removed = await runChecked(run, rmArgv(distro, temp), STEP_TIMEOUT_MS);
  return ok(removed) ? failure : { ...failure, said: `${failure.said}; the temporary file ${temp} stays: ${said(removed)}` };
}

async function moveInto(run: StepRunner, distro: string, temp: string, pointer: string): Promise<Failed | undefined> {
  const moved = await runChecked(run, mvArgv(distro, temp, pointer), STEP_TIMEOUT_MS);
  return ok(moved) ? undefined : failed(`rename it to ${pointer}`, moved);
}

// ---------- the flow (E2.3, cornerstone) ----------

/** Install the Linux half, check it, translate the Windows path, write the pointer, probe. */
export async function setUpCliInDistro(run: StepRunner, distro: string, windowsBinary: string): Promise<CliSetupResult> {
  const linuxBinary = await installLinuxHalf(run, distro);
  if (stopped(linuxBinary)) {
    return { rows: [linuxBinary] };
  }
  const help = await runChecked(run, cliHelpArgv(distro, linuxBinary), STEP_TIMEOUT_MS);
  const readsRow = readsPointerRow(ok(help) && readsThePointer(help.stdout), linuxBinary);
  const rest = await pointAndProbe(run, distro, windowsBinary, linuxBinary);
  return { rows: [readsRow, ...rest.rows], record: rest.record };
}

async function installLinuxHalf(run: StepRunner, distro: string): Promise<string | CliCheck> {
  const installed = await run(installArgv(distro, 'creds'), INSTALL_TIMEOUT_MS);
  const linuxBinary = installed.kind === 'exited' ? installedPathFrom(installed.stdout) : '';
  return linuxBinary !== '' ? linuxBinary : stoppedRow('the Linux `creds` is installed', installFailure(distro, outputOf(installed), 'creds'));
}

const outputOf = (result: ProbeResult): string => (result.kind === 'exited' ? `${result.stdout}\n${result.stderr}` : '');

async function pointAndProbe(run: StepRunner, distro: string, windowsBinary: string, linuxBinary: string): Promise<CliSetupResult> {
  const inWsl = await translate(run, distro, windowsBinary);
  if (stopped(inWsl)) {
    return { rows: [inWsl] };
  }
  const pointers = await placesOfPointer(run, distro);
  if (!Array.isArray(pointers)) {
    return { rows: [pointers] };
  }
  const failure = await writePointers(run, distro, pointers, inWsl);
  return failure !== undefined
    ? { rows: [stoppedRow(`the pointer ${pointers.join(' and ')} is written`, `could not ${failure.step}: ${failure.said}`)] }
    : { rows: await probe(run, distro, linuxBinary, pointers[0], inWsl), record: { linuxBinary, pointers, windowsBinary: inWsl } };
}

/** Each place in turn, each replaced whole; the first that fails stops the rest. */
async function writePointers(run: StepRunner, distro: string, pointers: readonly string[], inWsl: string): Promise<Failed | undefined> {
  for (const pointer of pointers) {
    const outcome = await writePointer(run, distro, pointer, inWsl);
    if (outcome.kind === 'failed') {
      return outcome;
    }
  }
  return undefined;
}

/** The distribution's own `wslpath` translates the Windows path (O4): no `/mnt/` is composed here. */
async function translate(run: StepRunner, distro: string, windowsBinary: string): Promise<string | CliCheck> {
  const answer = await run(wslPathArgv(distro, windowsBinary), STEP_TIMEOUT_MS);
  const inWsl = ok(answer) ? onlyAbsolutePath(answer.stdout) : '';
  return inWsl !== '' ? inWsl : stoppedRow('the distribution translates the Windows path', `wslpath could not translate ${windowsBinary}: ${said(answer)}`);
}

/** Where the Linux `creds` will look: E1's rule over a login shell's XDG_CONFIG_HOME and HOME, plus `$HOME/.config`. */
async function placesOfPointer(run: StepRunner, distro: string): Promise<string[] | CliCheck> {
  const env = await run(configEnvArgv(distro), STEP_TIMEOUT_MS);
  const home = ok(env) ? configHomeFrom(env.stdout) : undefined;
  const pointers = home === undefined ? [] : pointerPathsIn(home.xdg, home.home);
  return pointers.length > 0 ? pointers : stoppedRow('the pointer file has a place', 'a login shell there has neither an absolute XDG_CONFIG_HOME nor an absolute HOME');
}

// ---------- the probes (E2.4, O7) ----------

/** The four rows, run one after another: each starts `creds` the way a client inside the distribution does. */
export async function probe(run: StepRunner, distro: string, linuxBinary: string, pointer: string, inWsl: string): Promise<CliCheck[]> {
  const login = loginRow(await run(loginFindsArgv(distro), STEP_TIMEOUT_MS), linuxBinary);
  const plain = plainRow(await run(plainFindsArgv(distro), STEP_TIMEOUT_MS), linuxBinary);
  const routes = otherRoutesRow(await run(otherRoutesArgv(distro, inWsl), STEP_TIMEOUT_MS), inWsl);
  const trip = roundTripRow(await run(roundTripArgv(distro), STEP_TIMEOUT_MS), pointer, inWsl);
  return [login, plain, routes, trip];
}

// ---------- after a move of the Windows program (#159) ----------

export type Repoint = { kind: 'written'; record: RecordedCliInstall } | { kind: 'elsewhere' } | Failed;

/** What one pointer holds after the move: the old path (ours to rewrite), nothing left to do, or another installation's. */
type PointerNow = 'ours' | 'done' | 'other' | Failed;

/**
 * Point a recorded distribution at the program's new place — only the pointers that still name what this extension wrote.
 * One that names anything else means another installation set the distribution up since (`elsewhere`).
 */
export async function repointInDistro(run: StepRunner, distro: string, install: RecordedCliInstall, windowsBinary: string): Promise<Repoint> {
  const inWsl = await translate(run, distro, windowsBinary);
  if (stopped(inWsl)) {
    return { kind: 'failed', step: 'translate the new path', said: inWsl.fix };
  }
  const found: PointerNow[] = [];
  for (const pointer of install.pointers) {
    found.push(await pointerNow(run, distro, pointer, install.windowsBinary, inWsl));
  }
  return repointed(run, distro, install, inWsl, found);
}

async function pointerNow(run: StepRunner, distro: string, pointer: string, old: string, now: string): Promise<PointerNow> {
  const read = await runChecked(run, catArgv(distro, pointer), STEP_TIMEOUT_MS);
  if (ok(read)) {
    return namedBy(read.stdout, old, now);
  }
  // An absent pointer is left absent; one that cannot be read may name the old path, so it counts as not done.
  return (await absent(run, distro, pointer)) ? 'done' : failed(`read ${pointer}`, read);
}

function namedBy(text: string, old: string, now: string): PointerNow {
  if (pointerNames(text, old)) {
    return 'ours';
  }
  return pointerNames(text, now) ? 'done' : 'other';
}

async function repointed(run: StepRunner, distro: string, install: RecordedCliInstall, inWsl: string, found: readonly PointerNow[]): Promise<Repoint> {
  const unread = found.find((one): one is Failed => typeof one !== 'string');
  if (unread !== undefined) {
    return unread;
  }
  // Ours are moved whatever the others name: the old program is about to go.
  const failure = await writePointers(run, distro, install.pointers.filter((_, at) => found[at] === 'ours'), inWsl);
  return failure ?? settled(install, inWsl, found);
}

function settled(install: RecordedCliInstall, inWsl: string, found: readonly PointerNow[]): Repoint {
  return found.includes('other') ? { kind: 'elsewhere' } : { kind: 'written', record: { ...install, windowsBinary: inWsl } };
}

// ---------- Remove (E2.6) ----------

export type RemoveOutcome = { kind: 'removed' } | { kind: 'kept'; reason: string } | Failed;

/**
 * Take the Linux half and the pointer out of one distribution — only while the pointer still names what this extension
 * wrote. Another installation that set the distribution up since may use that Linux half, so then both stay (plan gate,
 * finding 0). A missing pointer counts as ours: nothing else claims the distribution.
 */
export async function removeFromDistro(run: StepRunner, distro: string, install: RecordedCliInstall): Promise<RemoveOutcome> {
  for (const pointer of install.pointers) {
    const stop = await stillOurs(run, distro, install, pointer);
    if (stop !== undefined) {
      return stop;
    }
  }
  return removeAll(run, distro, [...install.pointers, install.linuxBinary]);
}

/** `undefined` when this pointer names what this extension wrote, or is absent; otherwise why nothing is removed. */
async function stillOurs(run: StepRunner, distro: string, install: RecordedCliInstall, pointer: string): Promise<RemoveOutcome | undefined> {
  const read = await runChecked(run, catArgv(distro, pointer), STEP_TIMEOUT_MS);
  return ok(read) ? ownedElsewhere(read.stdout, distro, install, pointer) : goOnIfAbsent(run, distro, pointer, read);
}

function ownedElsewhere(stdout: string, distro: string, install: RecordedCliInstall, pointer: string): RemoveOutcome | undefined {
  return pointerNames(stdout, install.windowsBinary)
    ? undefined
    : { kind: 'kept', reason: `${pointer} now names another binary — another installation set ${distro} up since` };
}

/**
 * `cat` failed: go on only when the pointer is really not there (code gate, finding 6). `cat` exits 1 for an absent
 * file and an unreadable one alike, and an unreadable pointer may be another installation's — so absence is
 * `test -e` and `test -L` both answering 1; anything else, a timeout included, keeps both files.
 */
async function goOnIfAbsent(run: StepRunner, distro: string, pointer: string, read: ProbeResult): Promise<Failed | undefined> {
  return (await absent(run, distro, pointer)) ? undefined : failed(`read ${pointer}`, read);
}

async function absent(run: StepRunner, distro: string, path: string): Promise<boolean> {
  const exists = await runChecked(run, testArgv(distro, '-e', path), STEP_TIMEOUT_MS);
  return answered(exists, 1) && answered(await runChecked(run, testArgv(distro, '-L', path), STEP_TIMEOUT_MS), 1);
}

const answered = (result: ProbeResult, code: number): boolean => result.kind === 'exited' && result.code === code;

async function removeAll(run: StepRunner, distro: string, paths: readonly string[]): Promise<RemoveOutcome> {
  for (const path of paths) {
    const gone = await runChecked(run, rmArgv(distro, path), STEP_TIMEOUT_MS);
    if (!ok(gone)) {
      return failed(`remove ${path}`, gone);
    }
  }
  return { kind: 'removed' };
}
