import { changeIn } from './stateStore';
import * as vscode from 'vscode';
import {
  CliInstalls,
  RecordedCliInstall,
  WSL_DISTROS_KEY,
  cliSetupNotice,
  windowDistros,
  withDistro,
  withoutCleaned,
} from './wslCliInstall';
import { RemoveOutcome, Repoint, StepRunner, removeFromDistro, repointInDistro, setUpCliInDistro } from './wslCliSteps';
import { listInstalled, runWslStep } from './wslProcess';

/**
 * The `vscode` half of making the terminal `creds` work inside WSL (E2.6 of
 * `PLAN_creds_cli_reachable_from_every_caller_E2.md`): the pick, the progress, one message per distribution, the
 * record, and Remove's question. The steps are `wslCliSteps.ts`; the words and argv are `wslCliInstall.ts`.
 */

/**
 * Every step inside a distribution: the shared bounded launcher, with stdin, and WITHOUT `WSLENV` — so nothing this
 * window's environment carries can reach the probes (O7: they start `creds` as a client inside WSL would).
 */
const runStep: StepRunner = (argv, ms, input) => runWslStep(argv, ms, { input, withoutWslenv: true });

/** The distributions this extension set up, as recorded. */
function recorded(state: vscode.Memento): CliInstalls {
  return state.get<CliInstalls>(WSL_DISTROS_KEY, {});
}

/** Whether any distribution is recorded: the Install menu then offers *Remove from WSL…*. */
export function hasWslRecords(state: vscode.Memento): boolean {
  return Object.keys(recorded(state)).length > 0;
}

/** Runs `use` with the Windows program's path, while no other window moves or replaces it. */
export type WindowsBinary = <T>(use: (windowsBinary: string) => Promise<T>) => Promise<T>;

/**
 * After Install `creds`: offer the same binary to WSL. Escape, or nothing picked, is "not now" — silent, because
 * the Windows install already said what it did. Windows only, and only with a distribution installed.
 */
export async function offerCliInWsl(windowsBinary: WindowsBinary, state: vscode.Memento): Promise<void> {
  const distros = await pickDistros('Also make creds work inside WSL?', 'Pick distributions, or press Escape for not now');
  await setUpEach(distros, windowsBinary, state);
}

/** The Install menu's *Set Up in WSL…*: the same pick and flow, said out loud when there is nothing to pick. */
export async function setUpCliInWsl(windowsBinary: WindowsBinary, state: vscode.Memento): Promise<void> {
  const listing = await listInstalled();
  if (listing.kind === 'failed' || listing.distros.length === 0) {
    void vscode.window.showWarningMessage(
      listing.kind === 'failed' ? '`wsl.exe -l -q` did not answer — is WSL installed?' : 'No WSL distribution is installed.',
    );
    return;
  }
  await setUpEach(await pickFrom(listing.distros, 'Set up creds in WSL', 'Pick the distributions'), windowsBinary, state);
}

async function pickDistros(title: string, placeHolder: string): Promise<string[]> {
  if (process.platform !== 'win32') {
    return [];
  }
  const listing = await listInstalled();
  return listing.kind === 'listed' && listing.distros.length > 0 ? pickFrom(listing.distros, title, placeHolder) : [];
}

async function pickFrom(distros: readonly string[], title: string, placeHolder: string): Promise<string[]> {
  const authorities = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.authority);
  const ticked = windowDistros(distros, authorities);
  const picked = await vscode.window.showQuickPick(
    distros.map((distro) => ({ label: distro, picked: ticked.includes(distro) })),
    { title, placeHolder, canPickMany: true },
  );
  return (picked ?? []).map((item) => item.label);
}

/** One distribution after another, each with its own progress and its own message; the record grows per success. */
async function setUpEach(distros: readonly string[], windowsBinary: WindowsBinary, state: vscode.Memento): Promise<void> {
  for (const distro of distros) {
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Setting up creds in ${distro}…` },
      () => windowsBinary((current) => setUpOne(distro, current, state)),
    );
    tell(cliSetupNotice(distro, result.rows, result.record));
  }
}

async function setUpOne(distro: string, windowsBinary: string, state: vscode.Memento): ReturnType<typeof setUpCliInDistro> {
  const result = await setUpCliInDistro(runStep, distro, windowsBinary);
  if (result.record !== undefined) {
    const { record } = result;
    await changeIn<CliInstalls>(state, WSL_DISTROS_KEY, (all = {}) => withDistro(all, distro, record));
  }
  return result;
}

// ---------- after a move of the Windows program (#159) ----------

/**
 * The pointers of the recorded distributions, moved to the new path. A distribution another installation set up since loses
 * its record, as at Remove; one that could not be asked keeps it, so its storage copy stays.
 */
export async function repointWsl(state: vscode.Memento, windowsBinary: string): Promise<void> {
  for (const [distro, install] of Object.entries(recorded(state))) {
    await noteRepoint(state, distro, install, await repointInDistro(runStep, distro, install, windowsBinary));
  }
}

async function noteRepoint(state: vscode.Memento, distro: string, install: RecordedCliInstall, outcome: Repoint): Promise<void> {
  if (outcome.kind === 'written') {
    await changeIn<CliInstalls>(state, WSL_DISTROS_KEY, (all = {}) => withDistro(all, distro, outcome.record));
  } else if (outcome.kind === 'elsewhere') {
    await changeIn<CliInstalls>(state, WSL_DISTROS_KEY, (all = {}) => withoutCleaned(all, { [distro]: install }));
  }
}

function tell(notice: { level: 'info' | 'warning'; text: string }): void {
  void (notice.level === 'info' ? vscode.window.showInformationMessage(notice.text) : vscode.window.showWarningMessage(notice.text));
}

// ---------- Remove (E2.6) ----------

const REMOVE_FROM_WSL = 'Remove from WSL';

/**
 * After Remove `creds`: ask about what Set Up in WSL put inside distributions. **Keep** keeps every record; a
 * distribution's record goes only when its cleanup finished — removed, or kept because another installation owns it.
 */
export async function offerWslCleanup(state: vscode.Memento): Promise<void> {
  const installs = recorded(state);
  const distros = Object.keys(installs);
  if (distros.length === 0) {
    return;
  }
  const picked = await vscode.window.showWarningMessage(
    `Also remove creds from WSL? ${distros.map((distro) => whatIsIn(distro, installs[distro])).join(' ')}`,
    { modal: true },
    REMOVE_FROM_WSL,
    'Keep',
  );
  if (picked !== REMOVE_FROM_WSL) {
    return;
  }
  const outcomes = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Removing creds from WSL…' },
    () => removeEach(installs),
  );
  // Only what was cleaned, by value: a Set Up in WSL… that recorded a distribution meanwhile keeps its record.
  const cleaned = Object.fromEntries(finished(outcomes).map((distro) => [distro, installs[distro]]));
  await changeIn<CliInstalls>(state, WSL_DISTROS_KEY, (all = {}) => withoutCleaned(all, cleaned));
  void vscode.window.showInformationMessage(outcomes.map(([distro, outcome]) => removedLine(distro, outcome)).join(' '));
}

function whatIsIn(distro: string, install: RecordedCliInstall): string {
  return `In ${distro}: ${install.linuxBinary} and the pointer ${install.pointers.join(' and ')}.`;
}

/** One distribution after another — each a few `wsl.exe` steps — collected into a new array per step. */
async function removeEach(installs: CliInstalls): Promise<[string, RemoveOutcome][]> {
  return Object.entries(installs).reduce<Promise<[string, RemoveOutcome][]>>(
    async (done, [distro, install]) => [...(await done), [distro, await removeFromDistro(runStep, distro, install)]],
    Promise.resolve([]),
  );
}

function finished(outcomes: readonly [string, RemoveOutcome][]): string[] {
  return outcomes.filter(([, outcome]) => outcome.kind !== 'failed').map(([distro]) => distro);
}

function removedLine(distro: string, outcome: RemoveOutcome): string {
  switch (outcome.kind) {
    case 'removed':
      return `${distro}: removed.`;
    case 'kept':
      return `${distro}: kept — ${outcome.reason}.`;
    default:
      return `${distro}: could not ${outcome.step}: ${outcome.said}. Still recorded: Install… → creds → Remove from WSL… tries again.`;
  }
}
