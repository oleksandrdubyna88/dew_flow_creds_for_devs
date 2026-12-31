import * as os from 'node:os';
import * as vscode from 'vscode';
import { EntityMetadata } from './types';
import { DepColorKey } from './depColors';
import { keepFocusOption, showLiveTerminal, showNewTerminal } from './terminalFocus';
import { folderColorOption } from './terminalColor';
import { SshArgvOptions, SshCommandOptions, buildSshArgv, buildSshCommand, describeSshTarget, sshTargetKey, whyNoLine } from './sshCommand';
import { SessionRequest, sessionRemoteCommand } from './sshSessionCommand';
import { composedShellPath } from './pinnedTerminal';
import { watchComposedStart } from './composedStartWatch';
import { claimSshTerminal, isSshTerminalOf, openedForTarget } from './sshTerminalOwners';
import { entryTerminalKey, sshTerminalTitle } from './terminalTitles';

// Re-exported so existing callers keep one import site.
export { buildSshCommand, describeSshTarget };

/** What an SSH terminal shows, and whose it is: the tab, and the account of the entry it is opened for. */
export interface SshTerminalPlace {
  readonly title: string;
  readonly accountId: string;
  /** The folder's colour, when it has one: the new terminal wears it (VS Code fixes it at creation). */
  readonly color?: DepColorKey;
  /** The agent's call asked that the tab, new or reused, does not take the keyboard (`terminalFocus.ts`). */
  readonly keepFocus?: boolean;
}

/**
 * @param platform the platform whose SHELL will parse this line — the TERMINAL's, not the extension
 *   host's. They are the same machine only in a local window: `extensionKind: ["ui"]` keeps the host
 *   on the local computer while `createTerminal` opens the WINDOW's profile, so in a WSL window this
 *   read `process.platform` and composed Windows quoting and a `C:\…\ssh.exe` program word for a
 *   bash shell. Defaulted, so the local callers are unchanged.
 * @param prefix an `env NAME='value' ` prefix from `envPrefix`, or empty. It points ONE command at
 *   the WSL agent relay's socket without touching the window-wide environment collection, which has
 *   no per-shell scope and so cannot serve a Windows terminal and a WSL one at the same time.
 * @param place the tab and the account: `title` is built by `sshTerminalTitle` from the entry's folder and name
 *   (`connectEntity` reads the folder from storage), and is ONLY what the tab shows. A live terminal is reused when
 *   this window opened it for the same entry of the same account (`sshTerminalOwners`), whatever its title — so after a
 *   move the entry's own session still comes forward, and a same-named entry never gets it. Without a place the tab
 *   is the entry name alone and the account is empty.
 */
// eslint-disable-next-line complexity -- pre-existing guards plus the options parameter; each clause is an independent usability check
export function openSshTerminal(
  entity: EntityMetadata,
  options: SshCommandOptions = {},
  platform: NodeJS.Platform = process.platform,
  prefix = '',
  place: SshTerminalPlace = { title: sshTerminalTitle(entryTerminalKey(entity.name, undefined)), accountId: '' },
): vscode.Terminal | undefined {
  const command = buildSshCommand(entity, platform, options);
  const target = sshTargetKey(entity);
  if (command === undefined || target === undefined) {
    void vscode.window.showWarningMessage(whyNoLine(entity, platform, options));
    return undefined;
  }

  const existing = vscode.window.terminals.find(
    (t) => t.exitStatus === undefined && isSshTerminalOf(t, place.accountId, entity.id) && openedForTarget(t, target),
  );
  // A reused terminal gets NO line: `openKeyTerminal` (sshConnect.ts) forgets the key file of such a call at once.
  if (existing) {
    showLiveTerminal(existing, place.keepFocus);
    return existing;
  }

  // The line is composed for `platform`; in a local window that is this machine, so its shell is
  // pinned — a Windows ssh line typed into a WSL-bash default profile is issue #103 again.
  const terminal = vscode.window.createTerminal({ name: place.title, shellPath: composedShellPath(), ...folderColorOption(place.color), ...keepFocusOption(place.keepFocus) });
  claimSshTerminal(terminal, place.accountId, entity.id, undefined, target);
  watchComposedStart(terminal);
  showNewTerminal(terminal, place.keepFocus);
  terminal.sendText(`${prefix}${command}`, true);
  return terminal;
}


/** What a session terminal is made of, beyond the entry and the place: the checked request, the shell's platform, the argv options and the environment. */
export interface SshSessionParts {
  readonly request: SessionRequest;
  /** The platform of the terminal's side: it decides the program word and nothing is quoted for it (no shell parses the argv). */
  readonly platform: NodeJS.Platform;
  /** The jump, the pin, the program word of the Windows client, and `acceptNew` for a password entry without a pin. */
  readonly options: SshArgvOptions;
  /** The environment of the terminal's own process: the askpass variables of a password, or `SSH_AUTH_SOCK` of the WSL relay. */
  readonly env?: Record<string, string>;
}

/**
 * The folder ssh starts in. A bare `ssh` that has no folder is looked up by VS Code in the workspace folder first (findExecutable), and a
 * workspace is somebody else's text; so the folder is the person's home, and `/` for a WSL terminal of a Windows host (a Windows home is
 * no folder there). `hostPlatform` and `home` are the process's own, and are parameters so that a test can name others.
 */
export function sessionTerminalCwd(platform: NodeJS.Platform, hostPlatform: NodeJS.Platform, home: string): string {
  return platform !== 'win32' && hostPlatform === 'win32' ? '/' : home;
}

/** The target a tab is opened with and found by: `sshTargetKey`, or empty for an entry with no host (a call that opens nothing). */
function targetOf(entity: EntityMetadata): string {
  return sshTargetKey(entity) ?? '';
}

/** The live terminal of this account, entry, session and target, or nothing: an ended terminal and a tab of another target are never it. */
function liveSessionTerminal(entity: EntityMetadata, place: SshTerminalPlace, session: string): vscode.Terminal | undefined {
  const target = targetOf(entity);
  return vscode.window.terminals.find((t) => t.exitStatus === undefined && isSshTerminalOf(t, place.accountId, entity.id, session) && openedForTarget(t, target));
}

/** The terminal a session call got, and whether it was already open (then nothing new was made). */
export interface SshSessionTerminal {
  readonly terminal: vscode.Terminal;
  readonly reused: boolean;
}

/**
 * Open (or show) the terminal of a session call (PLAN_open_terminal_attaches_a_session.md §6.2, D1, D4).
 *
 * <p>ssh is the terminal's OWN process: `createTerminal({ shellPath, shellArgs })` and nothing typed. So the tab closes when ssh
 * ends and its exit status is ssh's, which is why "no exit status" now means "ssh is alive". The words are `buildSshArgv`'s: the
 * same as the typed line, with no quote added. A live terminal is reused only for the SAME account, entry and session; a
 * terminal with an exit status never is. A refusal of the argv (no host, no absolute program on Windows) opens nothing and says why.</p>
 */
export function openSshSessionTerminal(entity: EntityMetadata, parts: SshSessionParts, place: SshTerminalPlace): SshSessionTerminal | undefined {
  const argv = buildSshArgv(entity, parts.platform, { ...parts.options, remote: { command: sessionRemoteCommand(parts.request), tty: true } });
  if (!argv.ok) {
    void vscode.window.showWarningMessage(argv.reason);
    return undefined;
  }
  const { session } = parts.request;
  const existing = liveSessionTerminal(entity, place, session);
  if (existing) {
    showLiveTerminal(existing, place.keepFocus);
    return { terminal: existing, reused: true };
  }
  const terminal = vscode.window.createTerminal({
    name: place.title,
    shellPath: argv.program,
    shellArgs: [...argv.args],
    cwd: sessionTerminalCwd(parts.platform, process.platform, os.homedir()),
    // Not saved by VS Code: a saved terminal keeps its launch config and environment in the workspace storage (a password of the
    // askpass environment in plain text) and runs ssh again at the next start, which nobody asked for (F2 of the review of 2026-12-06).
    isTransient: true,
    ...(parts.env === undefined ? {} : { env: parts.env }),
    ...folderColorOption(place.color),
    ...keepFocusOption(place.keepFocus),
  });
  claimSshTerminal(terminal, place.accountId, entity.id, session, targetOf(entity));
  showNewTerminal(terminal, place.keepFocus);
  return { terminal, reused: false };
}
