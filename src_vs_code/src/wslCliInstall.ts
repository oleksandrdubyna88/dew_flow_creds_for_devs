import { EXIT } from './agentCliOutcome';
import { CREDS_CLI, CredsAction, CredsProduct } from './credsInstall';
import { distroOfAuthority } from './remoteWindow';
import { ReadinessCheck } from './wslRelayReadiness';

/**
 * Making the terminal `creds` work inside WSL: the argv, the parses and the words (E2 of
 * `PLAN_creds_cli_reachable_from_every_caller.md`, stories in its `_E2` document). Pure — the process is
 * `wslCliSteps.ts`, the dialogs are `wslCliSetup.ts`.
 *
 * <p><b>The pointer.</b> The Linux `creds` inside a distribution re-executes the Windows `creds.exe`; since cli E1 it
 * finds that binary through one user-owned file, `<config home>/creds/windows-binary`, holding the path as WSL sees it
 * (`src_broker_client/src/WindowsPointer.cs`). This extension installed that `creds.exe`, so it writes the file.</p>
 *
 * <p><b>No shell sees a path.</b> Every step below is `wsl.exe -d <d> --cd ~ -e <program> -- <args>`: `mkdir`,
 * `mktemp`, `tee` (the path arrives on its STDIN), `mv`. A path that is not absolute, or holds a NUL, a line break or
 * a `..` segment, is REFUSED (`[]`), never quoted. The only shell lines here are constants that carry no data: the
 * login environment's two values, and the probes, which must start `creds` the way a client inside the distribution
 * does — through a login shell's PATH (plan §3, decision 6; O7).</p>
 */

/** The pointer's directory below the config home, and its name — `WindowsPointer.DirectoryName` / `FileName`. */
export const POINTER_DIRECTORY = 'creds';
export const POINTER_FILE = 'windows-binary';

/**
 * What a Linux `creds` that reads the pointer prints in its help: `WindowsPointer.Marker` of the CLI, whose VALUE is
 * the contract (`wslCliInstall.test.ts` reads the C# line and compares).
 */
export const POINTER_HELP_MARKER = `${POINTER_DIRECTORY}/${POINTER_FILE}`;

/** Set, the Linux half answers `--help` itself instead of relaying it to the Windows half (`WslInterop.RelayedVariable`). */
export const RELAYED_VARIABLE = 'CREDS_RELAYED_FROM_WSL';

/** The override the Linux half reads before the pointer (`WslInterop.Creds`); named only to say it is set. */
export const OVERRIDE_VARIABLE = 'CREDS_WINDOWS_BINARY';

/** How long the published one-liner may take: it downloads the binary. */
export const INSTALL_TIMEOUT_MS = 300_000;

/** How long every other step may take. A distribution that is starting answers within it. */
export const STEP_TIMEOUT_MS = 15_000;

/** `-d <name>` only when there is a name, and always `--cd ~`: a client inside the distribution starts in a folder of its own, not in the editor's Windows folder. */
export function inDistro(distro: string): string[] {
  return [...(distro.length > 0 ? ['-d', distro] : []), '--cd', '~'];
}

// ---------- where the pointer goes ----------

/** Fences the two values the login shell prints, so a profile that greets on stdout is not read as them. */
export const CONFIG_HOME_MARKER = 'creds-config-home';

/**
 * Ask a LOGIN shell for `XDG_CONFIG_HOME` and `HOME`: the environment a terminal, and an MCP client started from one,
 * reads the pointer in. NUL-separated, after a marker. A constant: no data goes in.
 */
export function configEnvArgv(distro: string): string[] {
  return [
    ...inDistro(distro),
    '-e',
    'bash',
    '-lc',
    `printf '%s\\0%s\\0%s\\0' ${CONFIG_HOME_MARKER} "\${XDG_CONFIG_HOME-}" "\${HOME-}"`,
  ];
}

/** The two values after the LAST marker, or `undefined` when the answer holds no whole pair. */
export function configHomeFrom(stdout: string): { xdg: string; home: string } | undefined {
  const values = afterMarker(stdout, CONFIG_HOME_MARKER, 2);
  return values === undefined ? undefined : { xdg: values[0], home: values[1] };
}

/**
 * The `count` NUL-terminated values that END the answer, behind the marker, or `undefined` when the answer is not
 * that shape. Read by position from the end, never by searching: a value that itself ends with the marker's text
 * (a `HOME` whose last segment is the marker text) is still a value (PR #465 review). The marker is matched at the END of its part,
 * because a profile's greeting printed without a newline sits in front of it.
 */
export function afterMarker(stdout: string, marker: string, count: number): string[] | undefined {
  const parts = stdout.split('\0');
  // [..., <greeting>marker, value 1, …, value count, ''] — the last part is what follows the final NUL.
  const at = parts.length - 2 - count;
  const shaped = at >= 0 && parts[parts.length - 1] === '' && parts[at].endsWith(marker);
  return shaped ? parts.slice(at + 1, at + 1 + count) : undefined;
}

/**
 * The pointer's path by the reader's rule (`WindowsPointer.PointerPath`): below an absolute `XDG_CONFIG_HOME`, else
 * below `$HOME/.config` when `HOME` is absolute, else none. A relative `XDG_CONFIG_HOME` is ignored, as the XDG
 * specification says — the reader never looks there.
 */
export function pointerPathIn(xdg: string, home: string): string | undefined {
  const base = xdg.startsWith('/') ? xdg : home.startsWith('/') ? `${trimSlash(home)}/.config` : undefined;
  return base === undefined ? undefined : `${trimSlash(base)}/${POINTER_DIRECTORY}/${POINTER_FILE}`;
}

/**
 * Every place the pointer is written, the login shell's first (PR #465 review). The reader takes `XDG_CONFIG_HOME`
 * from ITS OWN environment, and a program `wsl.exe -e` starts has none of what a profile exports — it looks in
 * `$HOME/.config`. So when a login shell's absolute `XDG_CONFIG_HOME` puts the pointer elsewhere, a copy goes to
 * `$HOME/.config/creds/windows-binary` too, and both readers find one.
 */
export function pointerPathsIn(xdg: string, home: string): string[] {
  const candidates = [pointerPathIn(xdg, home), pointerPathIn('', home)].filter((path): path is string => path !== undefined);
  return [...new Set(candidates)];
}

function trimSlash(path: string): string {
  return path.replace(/\/+$/, '');
}

/** The directory a path is in. Only ever given a path `isSafePath` accepted. */
export function directoryOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

/** An absolute path with no NUL, no line break and no `..` segment — the only kind that goes into an argv here. */
export function isSafePath(path: string): boolean {
  return path.startsWith('/') && !/[\0\r\n]/.test(path) && !path.split('/').includes('..');
}

// ---------- the write: argv only, the path on stdin ----------

function step(distro: string, paths: readonly string[], program: readonly string[]): string[] {
  return paths.every(isSafePath) ? [...inDistro(distro), '-e', ...program, '--', ...paths] : [];
}

export const mkdirArgv = (distro: string, dir: string): string[] => step(distro, [dir], ['mkdir', '-p']);

/**
 * `test -e <path>` or `test -L <path>`: exit 0 yes, 1 no. No `--` here — `test` would read it as an operand — and none
 * is needed: a safe path is absolute, so it cannot be taken for an option.
 */
export function testArgv(distro: string, flag: '-e' | '-L', path: string): string[] {
  return isSafePath(path) ? [...inDistro(distro), '-e', 'test', flag, path] : [];
}
export const mktempArgv = (distro: string, dir: string): string[] =>
  step(distro, [`${dir}/${POINTER_FILE}.XXXXXX`], ['mktemp']);
/** `tee` writes its stdin — the path — to the temporary file. Its echo on stdout is read and dropped. */
export const teeArgv = (distro: string, temp: string): string[] => step(distro, [temp], ['tee']);
/**
 * `mv -fT`: the destination is the pointer FILE, never a directory to move into — a `windows-binary` that is a
 * directory fails the rename (PR #465 review) instead of swallowing the temporary file and reporting success.
 * `-T` is GNU coreutils'; a `mv` without it rejects the option, which fails the step with what it said.
 */
export const mvArgv = (distro: string, temp: string, pointer: string): string[] => step(distro, [temp, pointer], ['mv', '-fT']);
export const rmArgv = (distro: string, path: string): string[] => step(distro, [path], ['rm', '-f']);
export const catArgv = (distro: string, path: string): string[] => step(distro, [path], ['cat']);

/** The temporary file `mktemp` named — one absolute line in that directory with the pointer's prefix — or `''`. */
export function tempFrom(stdout: string, dir: string): string {
  const line = stdout.trim();
  const ours = line.startsWith(`${dir}/${POINTER_FILE}.`) && !line.includes('\n');
  return ours && isSafePath(line) ? line : '';
}

/** What the pointer holds: one line, the path, and its newline — the form the reader trims. */
export function pointerText(windowsBinaryInWsl: string): string {
  return `${windowsBinaryInWsl}\n`;
}

/** Whether a pointer's text still names that path: its first line, trimmed, as the reader takes it. */
export function pointerNames(text: string, windowsBinaryInWsl: string): boolean {
  return text.split('\n')[0].trim() === windowsBinaryInWsl;
}

// ---------- the Linux half: does it read the pointer? ----------

/** `env CREDS_RELAYED_FROM_WSL=1 <linux> --help`: unmarked, the call is relayed and the WINDOWS half would answer. */
export function cliHelpArgv(distro: string, linuxBinary: string): string[] {
  return isSafePath(linuxBinary) && !linuxBinary.includes('=')
    ? [...inDistro(distro), '-e', 'env', `${RELAYED_VARIABLE}=1`, linuxBinary, '--help']
    : [];
}

export function readsThePointer(helpText: string): boolean {
  return helpText.includes(POINTER_HELP_MARKER);
}

// ---------- the probes, as a client inside the distribution starts `creds` (O7) ----------

/** A login shell's `command -v creds`: what a terminal and a client started from one find. */
export const loginFindsArgv = (distro: string): string[] => [...inDistro(distro), '-e', 'bash', '-lc', 'command -v creds'];

/** A plain `sh -c`: what a program started with `wsl.exe -e` finds — no profile read. */
export const plainFindsArgv = (distro: string): string[] => [...inDistro(distro), '-e', 'sh', '-c', 'command -v creds'];

/** One round trip to the window that asks nobody (M6: `creds ls` reads a route with no consent). Its names stay inside. */
export const roundTripArgv = (distro: string): string[] => [...inDistro(distro), '-e', 'bash', '-lc', 'creds ls >/dev/null'];

/** Fences the other-routes answer. */
export const OTHER_ROUTES_MARKER = 'creds-other-routes';

/** What the third value says when the `creds.exe` on PATH and the pointer's are one file. */
const SAME_FILE = 'same';

/**
 * Whether the round trip could have started another program than the pointer's: the override set in the login environment,
 * or a `creds.exe` on its PATH that is a different file. After Add to PATH the pointer's own file is on PATH (#570), and
 * the distribution says that they are one (`-ef`): two spellings of a path are not two programs. The line is a constant;
 * the pointer's path is its argument `$1`. It READS the override; it sets nothing.
 */
export const otherRoutesArgv = (distro: string, windowsBinaryInWsl: string): string[] => [
  ...inDistro(distro),
  '-e',
  'bash',
  '-lc',
  `f="$(command -v creds.exe || true)"; printf '%s\\0%s\\0%s\\0%s\\0' ${OTHER_ROUTES_MARKER} "\${${OVERRIDE_VARIABLE}-}" "$f" ` +
    `"$([ "$f" -ef "$1" ] && echo ${SAME_FILE})"`,
  'creds',
  windowsBinaryInWsl,
];

/** The last non-empty line — what `command -v` printed after any greeting. */
export function lastLine(text: string): string {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  return lines.length === 0 ? '' : lines[lines.length - 1];
}

/** The `[creds-for-devs]` line of a stderr, or its last line, for a sentence. */
export function saidLine(stderr: string): string {
  const lines = stderr.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  return lines.find((line) => line.startsWith('[creds-for-devs]')) ?? lines[lines.length - 1] ?? '';
}

// ---------- the rows ----------

/** What a finished probe answered: its exit, or that it did not answer in time. */
export type ProbeResult = { kind: 'timeout' } | { kind: 'exited'; code: number | null; stdout: string; stderr: string };

const LOGIN_LABEL = 'a login shell finds the installed `creds`';
const PLAIN_LABEL = 'a program started without a login shell finds it';
const ROUTES_LABEL = 'nothing leads to another `creds.exe`';
const ROUND_TRIP_LABEL = 'the window answers through `creds`';

function found(result: ProbeResult): string {
  return result.kind === 'exited' && result.code === 0 ? lastLine(result.stdout) : '';
}

export function loginRow(result: ProbeResult, linuxBinary: string): ReadinessCheck {
  const path = found(result);
  const fix =
    path === ''
      ? `open a new login shell: \`~/.local/bin\` is added to PATH at login (Ubuntu adds it only if it existed when you logged in)`
      : `${path} comes first on PATH — remove it, or put \`~/.local/bin\` before it`;
  return { label: LOGIN_LABEL, ok: path === linuxBinary, fix };
}

/**
 * A row that is reported and gates nothing: the owner's Q1 (2026-12-07). `wsl.exe -e` reads no profile, so in a clean
 * distribution this row cannot be green without a profile edit, which the extension never makes.
 */
export interface CliCheck extends ReadinessCheck {
  readonly reportOnly?: true;
}

export function plainRow(result: ProbeResult, linuxBinary: string): CliCheck {
  const path = found(result);
  const which = path === '' ? 'finds no `creds`' : `finds ${path}`;
  return {
    reportOnly: true,
    label: PLAIN_LABEL,
    ok: path === linuxBinary,
    fix: `\`wsl.exe -e\` (and an MCP client started that way) reads no profile and ${which}: name ${linuxBinary} in full there`,
  };
}

export function otherRoutesRow(result: ProbeResult, windowsBinaryInWsl: string): ReadinessCheck {
  const routes = otherRoutes(result, windowsBinaryInWsl);
  if (routes === undefined) {
    return { label: ROUTES_LABEL, ok: false, fix: 'the distribution did not answer which other routes exist' };
  }
  return {
    label: ROUTES_LABEL,
    ok: routes.length === 0,
    fix: `${routes.join(', and ')} — the round trip may have gone through that, not the pointer (the override is read first, then the pointer, the Windows PATH last)`,
  };
}

/** The routes other than the pointer the answer names, or `undefined` when it did not answer. The override's value is never kept. */
function otherRoutes(result: ProbeResult, windowsBinaryInWsl: string): string[] | undefined {
  const values = result.kind === 'exited' ? afterMarker(result.stdout, OTHER_ROUTES_MARKER, 3) : undefined;
  if (values === undefined) {
    return undefined;
  }
  const [override, onPath, same] = values;
  return routesNamed(override, same === SAME_FILE ? '' : onPath.trim(), windowsBinaryInWsl);
}

function routesNamed(override: string, anotherOnPath: string, windowsBinaryInWsl: string): string[] {
  return [
    ...(override.length > 0 ? [`${OVERRIDE_VARIABLE} is set in your login environment`] : []),
    ...(anotherOnPath.length > 0 ? [`${anotherOnPath} is on PATH and is not ${windowsBinaryInWsl}, the one the pointer names`] : []),
  ];
}

export function roundTripRow(result: ProbeResult, pointer: string, windowsBinaryInWsl: string): ReadinessCheck {
  return { label: ROUND_TRIP_LABEL, ok: result.kind === 'exited' && result.code === 0, fix: roundTripFix(result, pointer, windowsBinaryInWsl) };
}

function roundTripFix(result: ProbeResult, pointer: string, windowsBinaryInWsl: string): string {
  if (result.kind === 'timeout') {
    return `\`creds ls\` did not answer in ${STEP_TIMEOUT_MS / 1000} s`;
  }
  const said = saidLine(result.stderr);
  const tail = said.length > 0 ? ` It said: ${said}` : '';
  return `${exitMeaning(result.code, pointer, windowsBinaryInWsl)}${tail}`;
}

/** What `creds ls`'s exit code means here: the two the pointer decides, else the code itself. */
function exitMeaning(code: number | null, pointer: string, windowsBinaryInWsl: string): string {
  const known: Readonly<Record<number, string>> = {
    [EXIT.toolMissing]: `creds.exe could not be started — the pointer ${pointer} names ${windowsBinaryInWsl}.`,
    [EXIT.brokerUnreachable]: 'no CredsForDevs window answered — keep a VS Code window open.',
  };
  return (code === null ? undefined : known[code]) ?? `\`creds ls\` exited ${String(code)}.`;
}

/** The row for a step that failed and stopped the setup. */
export function stoppedRow(label: string, fix: string): ReadinessCheck {
  return { label, ok: false, fix };
}

/** The row that says whether the installed Linux half knows the pointer — written either way (plan E2.3 step 2). */
export function readsPointerRow(reads: boolean, linuxBinary: string): ReadinessCheck {
  return {
    label: 'the installed `creds` reads the pointer file',
    ok: reads,
    fix:
      `${linuxBinary} is a release that does not read it yet; the pointer is written anyway. ` +
      'Run Set Up in WSL… again after the next creds release',
  };
}

// ---------- the messages ----------

/** Everything worked: the evidence, not a claim. */
export function cliWorksMessage(distro: string, linuxBinary: string, pointers: readonly string[], windowsBinaryInWsl: string): string {
  return (
    `creds works in ${distro}: a login shell finds ${linuxBinary}, the pointer ${pointers[0]}${copyNote(pointers)} names ` +
    `${windowsBinaryInWsl}, and the window answered through it.`
  );
}

function copyNote(pointers: readonly string[]): string {
  return pointers.length > 1 ? ` (and its copy ${pointers[1]} for a program started without XDG_CONFIG_HOME)` : '';
}

/** Something is missing: every gating row that failed, each with its fix (the relay's `whatIsMissing` shape). */
export function cliNotReadyMessage(distro: string, rows: readonly CliCheck[]): string {
  const problems = rows.filter((row) => !row.ok && row.reportOnly !== true);
  return [
    `creds in ${distro} is not fully set up — ${problems.length} thing(s) to fix:`,
    ...problems.map((row) => `• ${row.label} — ${row.fix}`),
  ].join('\n');
}

/** What one distribution's setup shows: information when every gating row is OK, else a warning; a report-only row that failed is added as a note. */
export function cliSetupNotice(
  distro: string,
  rows: readonly CliCheck[],
  record: RecordedCliInstall | undefined,
): { level: 'info' | 'warning'; text: string } {
  const notes = rows.filter((row) => !row.ok && row.reportOnly === true).map((row) => `Note: ${row.label} — no: ${row.fix}.`);
  const works = record !== undefined && rows.every((row) => row.ok || row.reportOnly === true);
  const head = works
    ? cliWorksMessage(distro, record.linuxBinary, record.pointers, record.windowsBinary)
    : cliNotReadyMessage(distro, rows);
  return { level: works ? 'info' : 'warning', text: [head, ...notes].join('\n') };
}

// ---------- the record (E2.5) ----------

/** The `globalState` key of the distributions set up — what Remove and E3's rewrite act on. */
export const WSL_DISTROS_KEY = 'credsInstall.wslDistros';

/** One distribution's setup: the Linux half, every pointer written (the login shell's first), and the path in them. */
export interface RecordedCliInstall {
  readonly linuxBinary: string;
  readonly pointers: readonly string[];
  readonly windowsBinary: string;
}

export type CliInstalls = Readonly<Record<string, RecordedCliInstall>>;

export function withDistro(installs: CliInstalls, distro: string, install: RecordedCliInstall): CliInstalls {
  return { ...installs, [distro]: install };
}

/**
 * The records left after a cleanup: a distribution goes only while its record is still, by value, the one that was
 * cleaned — a Set Up in WSL… that wrote a new record while the cleanup ran keeps it (PR #465 review).
 */
export function withoutCleaned(installs: CliInstalls, cleaned: CliInstalls): CliInstalls {
  return Object.fromEntries(Object.entries(installs).filter(([name, install]) => !sameInstall(install, cleaned[name])));
}

function sameInstall(install: RecordedCliInstall, other: RecordedCliInstall | undefined): boolean {
  return other !== undefined && JSON.stringify(install) === JSON.stringify(other);
}

// ---------- where it is offered ----------

export const SET_UP_IN_WSL = 'Set Up in WSL…';

/** The Install menu's states in which a Windows `creds` is already on disk to point at. */
const HAS_A_BINARY: ReadonlySet<CredsAction['kind']> = new Set<CredsAction['kind']>(['installed', 'update']);

/** The Install menu's cleanup choice, while a distribution is recorded. */
export const REMOVE_FROM_WSL_CHOICE = 'Remove from WSL…';

/**
 * The Install menu's extra choices for `creds` on Windows: *Set Up in WSL…* when a `creds.exe` is there to point at,
 * and *Remove from WSL…* while any distribution is recorded — whether or not the Windows half is still installed,
 * so a Keep, a dismissed question or a failed step can be taken up again (code gate, findings 7 and 9).
 */
export function wslChoicesFor(product: CredsProduct, action: CredsAction, platform: string, recorded: boolean): string[] {
  const here = product === CREDS_CLI && platform === 'win32';
  return here ? [...(HAS_A_BINARY.has(action.kind) ? [SET_UP_IN_WSL] : []), ...cleanupChoice(recorded)] : [];
}

const cleanupChoice = (recorded: boolean): string[] => (recorded ? [REMOVE_FROM_WSL_CHOICE] : []);

/**
 * The distributions a Remote-WSL window runs in, for the pick to pre-tick (decision 8): its folders' authorities
 * (`wsl+ubuntu`, lower-cased by VS Code) matched case-insensitively to `wsl -l`'s spelling; none outside a WSL window.
 */
export function windowDistros(listed: readonly string[], authorities: readonly string[]): string[] {
  const named = new Set(authorities.map((authority) => distroOfAuthority(authority).toLowerCase()));
  return listed.filter((distro) => named.has(distro.toLowerCase()));
}
