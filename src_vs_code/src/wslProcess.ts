import * as childProcess from 'node:child_process';
import { killChild } from './childKill';
import { system32Tool } from './programLookup';
import { withTimeout } from './withTimeout';
import { wslPathArgv } from './wslMcpInstall';
import { SOCKET_ALIVE, parseDistros, socketAliveArgv } from './wslRelay';

/**
 * Running `wsl.exe` and reading what it said.
 *
 * <p>Extracted from `extension.ts` when a second feature needed it — the MCP install, which puts
 * the Linux half of the bridge into a distribution. A second copy of a spawn that has one
 * measured encoding rule in it is exactly the drift the shared-implementation rule exists for.</p>
 *
 * <p>Neither ever rejects. A missing `wsl.exe` is the ordinary case on a machine without WSL, and
 * a caller asking "which distributions are there" wants an empty answer, not an exception to
 * catch. Every failure therefore reads as "it said nothing".</p>
 */

/**
 * The launcher to spawn — by its full path, never by the bare name.
 *
 * <p><b>CWE-426, and this repository has already had it once.</b> `spawn(name, …, { shell: false })`
 * resolves a relative name the way `CreateProcess` does, and `CreateProcess` searches the CURRENT
 * DIRECTORY **before** `PATH`. A `wsl.exe` left in the extension host's working directory is then the
 * program that runs — with our arguments, on every distribution listing, path translation and relay
 * start. `sshProgram.ts` names the same defect for `ssh.exe` and fixes it the same way; flagged here
 * by SonarCloud (`typescript:S4036`) on the one new call site, and fixed at all four, because leaving
 * three behind would be fixing the instance and not the class.</p>
 *
 * <p><b>ALWAYS absolute, with no fallback to the bare name</b> — a review caught the first version
 * returning `'wsl.exe'` when the absolute file was missing, which hands the search back to
 * `CreateProcess` in precisely the case the guard exists for. There is nothing to fall back TO: a
 * machine with no `wsl.exe` in System32 has no WSL, and pointing `spawn` at a path that is not there
 * produces an `error` event, which every caller in this module already answers with "it said
 * nothing". `SystemRoot` is read rather than hard-coded, and `windir` after it, because a Windows
 * that is not on C: is unusual and not impossible. The root is taken from the environment only when it names a drive or a
 * share (`system32Tool`, the one road for a System32 program; re-check of 2026-12-06, finding L12): a `SystemRoot` of `\tools` or an
 * empty one is ignored, so it can never make the launcher a path that depends on the current folder or drive.</p>
 */
export function wslBinary(env: NodeJS.ProcessEnv = process.env): string {
  return system32Tool('wsl', 'win32', env);
}

/** Text out of a WSL child, with whatever it wrote to stdin first. Empty when it could not run. */
export function runWsl(args: readonly string[], stdin?: string): Promise<string> {
  return new Promise((resolve) => {
    const child = childProcess.spawn(wslBinary(), [...args], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(out));
    child.stdin.end(stdin ?? '');
  });
}

/**
 * The same child, but handing back BYTES.
 *
 * <p>`wsl -l -q` answers in UTF-16LE — measured, the bytes begin `55 00 62 00`. Decoding it as
 * UTF-8 gives names interleaved with NULs that match nothing, and the symptom is "no
 * distributions found" rather than anything that points at an encoding.</p>
 */
export function runWslRaw(args: readonly string[]): Promise<Buffer> {
  return new Promise((resolve) => {
    const child = childProcess.spawn(wslBinary(), [...args], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => resolve(Buffer.alloc(0)));
    child.on('close', () => resolve(Buffer.concat(chunks)));
  });
}

/**
 * How a `wsl.exe` child is started, injectable so the bounded path can be tested.
 *
 * <p>The precedent is `RelaySpawner` in `wslRelayManager.ts`: CI is Linux and has no `wsl.exe`, so
 * a hang test that could only run on a Windows machine with WSL installed is a test that never
 * runs. Both defaults below are the real thing.</p>
 */
export type WslSpawner = (args: readonly string[], io?: WslStepIo) => childProcess.ChildProcess;

/**
 * What a step hands its child besides argv (E2.1 of `PLAN_creds_cli_reachable_from_every_caller_E2.md`).
 *
 * <p>`input` goes to stdin and stdin is then closed: it is how data reaches a program inside a distribution without
 * ever being part of a command line (the WSL pointer write). `withoutWslenv` spawns with the extension host's
 * environment minus `WSLENV`, so no Windows variable crosses into the distribution — the probes of the CLI setup must
 * start `creds` as a client inside the distribution would, which inherits nothing from the editor.</p>
 */
export interface WslStepIo {
  readonly input?: string;
  readonly withoutWslenv?: boolean;
}

/** The host's environment with `WSLENV` taken out: a new object, the host's own left as it is. */
export function withoutWslenv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== 'WSLENV'));
}

const spawnWsl: WslSpawner = (args, io = {}) =>
  childProcess.spawn(wslBinary(), [...args], {
    stdio: [io.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
    ...(io.withoutWslenv === true ? { env: withoutWslenv(process.env) } : {}),
  });

/**
 * `runWsl` with a deadline, and a child that is actually killed when the deadline passes.
 *
 * <p><b>Why this exists beside `runWsl`.</b> `runWsl` never rejects, which is the right shape for
 * "which distributions are there" — but it also never gives up. A stopped distribution, or one
 * waiting on a lock, leaves the promise pending for ever; when that promise is on the path of a
 * button click the person sees an editor that has simply stopped answering, with no error anywhere.
 * Raised by the plan round, and the code it is built from was already here: `withTimeout` for the
 * deadline, `killChild(child, {tree: true})` for the part a bare timeout gets wrong — `wsl.exe`
 * starts a distribution process that outlives the signal, so without the tree step the deadline
 * abandons a child rather than ending it.</p>
 *
 * <p>Every failure is the same answer — the empty string — because every one of them means the same
 * thing to a caller: the distribution did not tell us. A non-zero exit is a failure too: `wslpath`
 * prints its complaint on stderr and exits 1, and treating that as an answer would hand a caller
 * the empty stdout as though it were a path.</p>
 */
export async function runWslBounded(
  args: readonly string[],
  ms: number,
  spawn: WslSpawner = spawnWsl,
): Promise<string> {
  const outcome = await runWslOutcome(args, ms, spawn);
  return outcome.kind === 'exited' && outcome.code === 0 ? outcome.stdout : '';
}

/** How a bounded `wsl.exe` run ended: it exited (with its code, `null` when it never started), or it timed out. */
export type WslOutcome = { kind: 'timeout' } | { kind: 'exited'; code: number | null; stdout: string };

/**
 * The bounded run, without folding its endings together.
 *
 * <p><b>Widened out of `runWslBounded`, not written beside it</b> (plan §5.8, E4.S2): the stale WSL
 * install check needs the one difference that function deliberately discards — a non-zero exit is a
 * `creds-mcp` older than `--version`, while a timeout is a distribution that did not answer, and the
 * second is no evidence of the first. Same spawn, same deadline, same tree kill.</p>
 */
export async function runWslOutcome(
  args: readonly string[],
  ms: number,
  spawn: WslSpawner = spawnWsl,
): Promise<WslOutcome> {
  const outcome = await runWslBytes(args, ms, spawn);
  return outcome.kind === 'timeout'
    ? outcome
    : { kind: 'exited', code: outcome.code, stdout: outcome.bytes.toString('utf8') };
}

type ByteOutcome = { kind: 'timeout' } | { kind: 'exited'; code: number | null; bytes: Buffer; errBytes: Buffer };

/** How a bounded step ended, stderr kept — the CLI setup names what a program inside the distribution said. */
export type WslStepOutcome = { kind: 'timeout' } | { kind: 'exited'; code: number | null; stdout: string; stderr: string };

/**
 * The bounded run with stdin and stderr (E2.1): the same spawn, deadline, tree kill and output cap as
 * `runWslOutcome`, through the same core — one launcher, widened, not a second one beside it.
 */
export async function runWslStep(
  args: readonly string[],
  ms: number,
  io: WslStepIo = {},
  spawn: WslSpawner = spawnWsl,
): Promise<WslStepOutcome> {
  const outcome = await runWslBytes(args, ms, spawn, io);
  return outcome.kind === 'timeout'
    ? outcome
    : {
        kind: 'exited',
        code: outcome.code,
        stdout: outcome.bytes.toString('utf8'),
        stderr: outcome.errBytes.toString('utf8'),
      };
}

/**
 * How much of a child's stdout is kept — the rest is read and dropped (code round, finding 2).
 *
 * <p>The stale-install check runs a recorded binary unattended at activation; one that printed without
 * end would otherwise grow the extension host's memory until the deadline. Every answer this module
 * reads — a path, a distribution list, two version lines — sits far inside the first 64 KiB.</p>
 */
export const OUTPUT_CAP_BYTES = 64 * 1024;

/** The one bounded spawn under both readings: text (above) and the UTF-16 a listing answers in (below). */
async function runWslBytes(
  args: readonly string[],
  ms: number,
  spawn: WslSpawner,
  io: WslStepIo = {},
): Promise<ByteOutcome> {
  const child = spawn(args, io);
  const answered = withTimeout(collect(child), ms);
  feed(child, io.input);
  return finish(child, await answered);
}

/** Write the step's input and close stdin; a step with none got no stdin pipe. */
function feed(child: childProcess.ChildProcess, input: string | undefined): void {
  if (input === undefined || child.stdin === null) {
    return;
  }
  // A child that exits before reading closes the pipe: EPIPE is its answer, read from its exit, not a crash here.
  child.stdin.on('error', () => undefined);
  child.stdin.end(input);
}

function finish(child: childProcess.ChildProcess, answered: ByteOutcome | undefined): ByteOutcome {
  if (answered === undefined) {
    killChild(child, { tree: true });
    return { kind: 'timeout' };
  }
  return answered;
}

/**
 * Stdout as bytes and the exit code. Never rejects — `withTimeout` forbids it.
 *
 * <p>Bytes, decoded by the caller, because the two readers disagree: `wsl -l` answers in UTF-16LE
 * (`parseDistros`), everything run INSIDE a distribution answers in UTF-8. A chunk that already
 * arrives as text is taken as it is.</p>
 */
function collect(child: childProcess.ChildProcess): Promise<ByteOutcome> {
  return new Promise((resolve) => {
    const out = cappedSink(child.stdout);
    const err = cappedSink(child.stderr);
    child.on('error', () => resolve({ kind: 'exited', code: null, bytes: Buffer.alloc(0), errBytes: Buffer.alloc(0) }));
    child.on('close', (code: number | null) => resolve({ kind: 'exited', code, bytes: out(), errBytes: err() }));
  });
}

/** Read a stream to its end, keeping the first `OUTPUT_CAP_BYTES` — the rest is read and dropped, so the child never blocks. */
function cappedSink(stream: NodeJS.ReadableStream | null | undefined): () => Buffer {
  const chunks: Buffer[] = [];
  let kept = 0;
  stream?.on('data', (chunk: Buffer | string) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    const room = OUTPUT_CAP_BYTES - kept;
    if (room > 0) {
      chunks.push(bytes.subarray(0, room));
      kept += Math.min(room, bytes.length);
    }
  });
  return () => Buffer.concat(chunks);
}

/** How long listing the running distributions may take. */
export const LIST_TIMEOUT_MS = 5_000;

/**
 * The distributions that are RUNNING right now — `wsl -l --running -q`, bounded.
 *
 * <p>The stale-install check at activation asks only these (plan §5.8): running anything inside a
 * stopped distribution starts its VM, which is seconds of the person's machine for a check nobody
 * asked for. Listing does not start one. Every failure — no `wsl.exe`, a timeout, a non-zero exit —
 * answers "none running", so the check then does nothing.</p>
 */
export async function runningDistros(ms: number = LIST_TIMEOUT_MS, spawn: WslSpawner = spawnWsl): Promise<string[]> {
  const listing = await listRunning(ms, spawn);
  return listing.kind === 'listed' ? listing.distros : [];
}

/** A listing that answered — possibly with nothing running — or one that did not answer at all. */
export type RunningList = { kind: 'listed'; distros: string[] } | { kind: 'failed' };

/**
 * The same listing, keeping a FAILURE apart from an empty answer (pre-merge checkpoint round): the
 * command must not tell a person "no distribution is running" when `wsl.exe` merely did not answer.
 * The activation check reads both as "nothing to ask", which is right for a reminder.
 */
export async function listRunning(ms: number = LIST_TIMEOUT_MS, spawn: WslSpawner = spawnWsl): Promise<RunningList> {
  return listingOf(await runWslBytes(['-l', '--running', '-q'], ms, spawn));
}

/** Every installed distribution, bounded the same way (E2.6's pick): a hang or a failure is `failed`, not "none". */
export async function listInstalled(ms: number = LIST_TIMEOUT_MS, spawn: WslSpawner = spawnWsl): Promise<RunningList> {
  return listingOf(await runWslBytes(['-l', '-q'], ms, spawn));
}

function listingOf(outcome: ByteOutcome): RunningList {
  return outcome.kind === 'exited' && outcome.code === 0
    ? { kind: 'listed', distros: parseDistros(outcome.bytes) }
    : { kind: 'failed' };
}

/** How long a path translation may take before the click is refused instead of waiting. */
export const TRANSLATE_TIMEOUT_MS = 5_000;

/**
 * Where a Windows path is, as the distribution itself reports it — `''` when it would not say.
 *
 * <p><b>Asked, never composed.</b> `/mnt/c/...` is the DEFAULT automount root and not a rule: it is
 * configurable in `/etc/wsl.conf`, so composing the path is a guess that breaks on the first machine
 * that moved it — the same reasoning `mcpInstallTarget.ts` records for the MCP install, and the
 * reason `wslPathArgv` is imported rather than re-written here.</p>
 *
 * <p>One absolute POSIX line or nothing. A timeout, a non-zero exit, empty output and anything that
 * is not a single absolute path all answer `''`, so the caller has ONE failure to handle and cannot
 * accidentally pass a greeting to `ssh`.</p>
 */
export async function translateWindowsPath(
  distro: string,
  windowsPath: string,
  ms: number = TRANSLATE_TIMEOUT_MS,
  spawn?: WslSpawner,
): Promise<string> {
  return onlyAbsolutePath(await runWslBounded(wslPathArgv(distro, windowsPath), ms, spawn));
}

/** One absolute POSIX line or `''` — the parse `translateWindowsPath` applies, shared with the CLI setup (E2.3). */
export function onlyAbsolutePath(text: string): string {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  const only = lines.length === 1 ? lines[0] : '';
  return only.startsWith('/') ? only : '';
}

/** How long a socket probe may take before the adopted relay is treated as gone. */
export const SOCKET_PROBE_TIMEOUT_MS = 3_000;

/**
 * Whether an ADOPTED relay's socket is still there.
 *
 * <p>Asked only for a socket this window did not open — our own child is watched, and its exit
 * removes the entry. An adopted one belongs to another window, which can close at any time without
 * telling us; `serving()` would go on advertising a socket that is gone and Connect would point
 * `SSH_AUTH_SOCK` at nothing. Raised by a review of the adoption change.</p>
 *
 * <p>One `wsl.exe`, bounded, and only on a click that would actually use the socket — so the cost
 * lands on the rare case rather than on every connection. Every failure answers `false`: the probe
 * has to be positively told the socket is there, because "it said nothing" is what a stopped
 * distribution, a timeout and a dead socket all look like from here.</p>
 */
export async function socketIsAlive(
  distro: string,
  socket: string,
  ms: number = SOCKET_PROBE_TIMEOUT_MS,
  spawn?: WslSpawner,
): Promise<boolean> {
  const argv = socketAliveArgv(distro, socket);
  if (argv.length === 0) {
    return false; // a path we cannot put in a command safely is not a path we can vouch for
  }
  return (await runWslBounded(argv, ms, spawn)).includes(SOCKET_ALIVE);
}
