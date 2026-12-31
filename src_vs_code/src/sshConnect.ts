import * as vscode from 'vscode';
import { EntityMetadata } from './types';
import { SshSessionParts, SshSessionTerminal, SshTerminalPlace, buildSshCommand, openSshSessionTerminal, openSshTerminal } from './terminalManager';
import { claimSshTerminal, isSshTerminalOf, runOnePerIdentity } from './sshTerminalOwners';
import { entryTerminalKeyOf, sshSessionLabel, sshTerminalTitle } from './terminalTitles';
import { requestGone, untilGone } from './requestLife';
import { SessionRequest, sessionEndedSentence } from './sshSessionCommand';
import { withAcceptNew } from './sshCommand';
import { keepFocusOption, showNewTerminal } from './terminalFocus';
import { composedShellPath } from './pinnedTerminal';
import { watchComposedStart } from './composedStartWatch';
import { DiagnosticWriter } from './diagnosticWriter';
import { ensureFolderColor, noteColourFailure } from './folderColors';
import { folderColorOption } from './terminalColor';
import { forgetMaterializedKey } from './keyInstaller';
import { RefusalReason } from './remoteRoute';
import {
  RefusalAction,
  RefusalContext,
  RemoteRefusal,
  refusalFor,
} from './remoteWindowMessage';
import {
  PrepareOptions,
  ReadySsh,
  RefusedSsh,
  RemoteWindowDeps,
  prepareSshSession,
  windowOf,
} from './sshSession';

export type { RemoteWindowDeps } from './sshSession';

/**
 * The human Connect path: open an SSH session for an entity in a VS Code
 * terminal. Moved out of `extension.ts` so the agent broker's terminal action
 * can call the exact same code the tree's Connect button runs.
 *
 * <p>Everything before a terminal exists is `prepareSshSession` (`sshSession.ts`); this file keeps the
 * open half and the refusal's modal.</p>
 */
/** The terminal a session call got: whether it was already open, and the last part of its tab (`<entry> [<session>]`). */
export interface SessionLanded {
  readonly reused: boolean;
  readonly label: string;
}

export interface ConnectOptions extends PrepareOptions {
  /**
   * A session call: the terminal's own process is ssh and it runs the tmux command of this request
   * (PLAN_open_terminal_attaches_a_session.md). Absent: the typed line, exactly as before. Two overlapping calls for one
   * account, entry and session run one after the other (`runOnePerIdentity`), so they never make two terminals.
   */
  readonly session?: SessionRequest;
  /** Told once, synchronously, when a session call got a terminal (new or shown): the broker's answer reads it. Never told for a refusal or a failure. */
  readonly onSessionTerminal?: (landed: SessionLanded) => void;
  /** An agent's call that asked for its tab to leave the keyboard where it is (#556). The human Connect never sets it. */
  readonly keepFocus?: boolean;
  /**
   * The agent, asked AGAIN — because the remedy has just changed it.
   *
   * <p>The exact counterpart of `RemoteWindowDeps.refresh`, and it was missing for the same reason
   * that one was: the retry rebuilt the window and kept every other field of this record, including
   * a snapshot taken before *Add Key to Agent* ran. So the remedy loaded the key, the retry read
   * `false`, and the refusal came back naming the thing that had just been fixed — the second
   * identical dialog, one layer along from where it was first fixed. Raised by a review.</p>
   *
   * <p>Absent means the snapshot is reused, which is right for a test and wrong for a window.</p>
   */
  readonly refreshAgentServesKey?: () => boolean;
  /**
   * The retry budget, spent by the one recursive call this function makes.
   *
   * <p>A refusal's button runs a remedy and then tries again; the second attempt must NOT offer
   * another retry, or the pair becomes a ride a person can stay on indefinitely. A code round
   * pointed out that the plan claimed "at most once" while nothing enforced it.</p>
   */
  readonly allowRetry?: boolean;
  /** The diagnostic log, for the one line a failed folder-colour write leaves (`noteColourFailure`). */
  readonly log: DiagnosticWriter;
  /** The tree's repaint after the vault changed: called once when this connect wrote the folder's FIRST colour, because that save fires no event (`ensureFolderColor`'s `onWrote`). */
  readonly onMutated: () => void;
}

/** @returns whether a terminal was actually opened — a remote window can refuse. */
export function connectEntity(accountId: string, entity: EntityMetadata, connect: ConnectOptions): Promise<boolean> {
  const { session } = connect;
  return session === undefined
    ? connectOnce(accountId, entity, connect)
    : runOnePerIdentity(accountId, entity.id, session.session, () => connectOnce(accountId, entity, connect));
}

/**
 * One attempt. The retry after a remedy calls THIS and not `connectEntity`: it runs inside the first attempt's turn of its
 * identity, and asking for a second turn would wait for itself for ever.
 */
async function connectOnce(accountId: string, entity: EntityMetadata, connect: ConnectOptions): Promise<boolean> {
  // First, and before `prepareSshSession`: everything after prepare is the synchronous open half (an await there would let
  // a gone agent request get a terminal). `placeOf` reads storage after prepare, so it sees the colour written here.
  await ensureFolderColor(connect.storage, accountId, entity.id, connect.onMutated).catch(noteColourFailure(connect.log));
  const prepared = await prepareSshSession(accountId, entity, connect);
  if (prepared.kind === 'stopped') {
    return false;
  }
  return prepared.kind === 'refused'
    ? offerAfterRefusal(prepared, accountId, entity, connect)
    : openReady(prepared, placeOf(accountId, entity, connect), connect);
}

/**
 * The tab and the owner of the terminal about to open, read from storage AFTER prepare (every dialog is behind it),
 * so an entry moved meanwhile is named where it is now (the owner, 2026-11-10: `Creds SSH: <folder> / <entry>`, not
 * `SSH: <user>@<host>`). The tab only shows; the session is found again by this account and entry
 * (`sshTerminalOwners`), never by its tab.
 */
function placeOf(accountId: string, entity: EntityMetadata, connect: ConnectOptions): SshTerminalPlace {
  const key = entryTerminalKeyOf(connect.storage, accountId, entity.id, entity.name);
  return { title: sshTerminalTitle(key, connect.session?.session), accountId, color: key.folderColor, ...(connect.keepFocus === true ? { keepFocus: true } : {}) };
}

/** The window refused: the modal is OURS (a road shows its own sentence), and so is the one retry. */
function offerAfterRefusal(
  refused: RefusedSsh,
  accountId: string,
  entity: EntityMetadata,
  connect: ConnectOptions,
): Promise<boolean> {
  // The retry re-READS the window: the remedy it follows exists to change the very state the first
  // attempt refused on.
  const retry =
    refused.retryable && connect.allowRetry !== false
      ? (): Promise<boolean> => retryAfterRemedy(accountId, entity, connect)
      : undefined;
  return refuseAndOfferTheFix(refused.reasons, entity, windowOf(connect), retry, connect.startGate);
}

/** Prepared: the open half. Rows 24-26 of the seam's table — synchronous, so no gate is needed here. */
function openReady(ready: ReadySsh, place: SshTerminalPlace, connect: ConnectOptions): boolean {
  if (connect.session !== undefined) {
    return openSessionTerminal(ready, place, connect.session, connect.onSessionTerminal);
  }
  return ready.env === undefined ? openKeyTerminal(ready, place) : openPasswordTerminal(ready, place);
}

/**
 * The key, the agent's answer or no credential: one terminal. Its key file is forgotten when THAT terminal closes; at once when
 * no terminal opened; and at once when `openSshTerminal` gave back a terminal that was in the window before the call (a live
 * terminal of this entry, reused). It typed nothing then, so no line names this file and no `ssh` will read it. The file that
 * the reused terminal's own line names stays until that terminal closes. So an open terminal holds at most one key file (the one its own line names) and one listener.
 * When `openSshTerminal` THROWS (`createTerminal`, `show` or `sendText` failed) the file is forgotten at once too, and the same error
 * goes on to the caller (`forgetWhenTheOpenThrows`): no listener is registered: no terminal was handed back to wait for.
 */
function openKeyTerminal(ready: ReadySsh, place: SshTerminalPlace): boolean {
  // The terminals of the window DIRECTLY before the open, with no `await` between: one that is in this set was not made by this call.
  const before = new Set(vscode.window.terminals);
  const terminal = forgetWhenTheOpenThrows(ready, () => openSshTerminal(ready.entity, ready.options, ready.platform, ready.prefix, place));
  const materialized = ready.materializedKeyPath;
  if (materialized !== undefined) {
    if (terminal === undefined || before.has(terminal)) {
      forgetMaterializedKey(materialized);
    } else {
      const sub = vscode.window.onDidCloseTerminal((closed) => {
        if (closed === terminal) {
          forgetMaterializedKey(materialized);
          sub.dispose();
        }
      });
    }
  }
  return terminal !== undefined;
}

/**
 * The terminal of a session call: ssh is its own process, so it needs no shell and nothing is typed. The key file of this call
 * goes by the same three rules as `openKeyTerminal`'s: when THAT terminal closes (which is when ssh ended), at once when no
 * terminal was made or a live one was shown (its own argv names another file), and at once when the open throws.
 */
function openSessionTerminal(
  ready: ReadySsh,
  place: SshTerminalPlace,
  request: SessionRequest,
  report: ConnectOptions['onSessionTerminal'],
): boolean {
  const opened = forgetWhenTheOpenThrows(ready, () => openSshSessionTerminal(ready.entity, sessionParts(ready, request), place));
  holdKeyUntilSshEnds(ready, opened, request);
  if (opened !== undefined) {
    report?.({ reused: opened.reused, label: sshSessionLabel(ready.entity.name, request.session) });
  }
  return opened !== undefined;
}

/** A NEW terminal waits for ssh to end (one listener); no terminal, or a shown one, forgets this call's key file at once. */
function holdKeyUntilSshEnds(ready: ReadySsh, opened: SshSessionTerminal | undefined, request: SessionRequest): void {
  if (opened !== undefined && !opened.reused) {
    whenSshEnds(opened.terminal, ready.materializedKeyPath, ready.entity.name, request.session);
  } else {
    forgetKeyFile(ready.materializedKeyPath);
  }
}

/** The one forget of a call's key file, for a call that wrote none too. `forgetMaterializedKey` never throws. */
function forgetKeyFile(materialized: string | undefined): void {
  if (materialized !== undefined) {
    forgetMaterializedKey(materialized);
  }
}

/** The argv's options and the process's environment: the askpass variables of a password, or the relay's socket; never a line. */
function sessionParts(ready: ReadySsh, request: SessionRequest): SshSessionParts {
  const env = ready.env ?? (ready.relaySocket === undefined ? undefined : { SSH_AUTH_SOCK: ready.relaySocket });
  return { request, platform: ready.platform, options: { ...ready.options, acceptNew: ready.acceptNew }, ...(env === undefined ? {} : { env }) };
}

/**
 * ONE listener per new session terminal. ssh ended when the tab closes: the key file is forgotten, and a code that is not 0
 * gets one notice (a person who closed the tab has no code, and ssh's own 0 is a detach). Disposed on the first close.
 */
function whenSshEnds(terminal: vscode.Terminal, materialized: string | undefined, entryName: string, session: string): void {
  const sub = vscode.window.onDidCloseTerminal((closed) => {
    if (closed !== terminal) {
      return;
    }
    forgetKeyFile(materialized);
    sub.dispose();
    noticeOfFailedEnd(closed.exitStatus?.code, entryName, session);
  });
}

/** One warning for an exit code that is not 0; nothing for 0 and nothing for a tab the person closed (no code). */
function noticeOfFailedEnd(code: number | undefined, entryName: string, session: string): void {
  if (code !== undefined && code !== 0) {
    void vscode.window.showWarningMessage(sessionEndedSentence(entryName, session, code));
  }
}

/**
 * `openSshTerminal`, with the one cleanup its throw needs: the key file of this call is forgotten and the SAME error is rethrown.
 * A catch and not a `finally`: after a normal return the key of a new terminal must stay until that terminal closes
 * (`openKeyTerminal`). `forgetMaterializedKey` never throws, so it cannot hide the original error.
 */
function forgetWhenTheOpenThrows<T>(ready: ReadySsh, open: () => T): T {
  try {
    return open();
  } catch (error) {
    if (ready.materializedKeyPath !== undefined) {
      forgetMaterializedKey(ready.materializedKeyPath);
    }
    throw error;
  }
}

/**
 * This entry's earlier live terminal, found by account and entry and never by its tab: after a move its tab names the
 * old folder and it still holds the password; another entry may share the tab, and its session is not ours to end.
 */
function disposeOwnLiveTerminal(accountId: string, entryId: string): void {
  vscode.window.terminals.find((t) => t.exitStatus === undefined && isSshTerminalOf(t, accountId, entryId))?.dispose();
}

/** A password: its own terminal, whose ENVIRONMENT carries it. */
function openPasswordTerminal(ready: ReadySsh, place: SshTerminalPlace): boolean {
  const command = buildSshCommand(ready.entity, ready.platform, ready.options);
  if (command === undefined || ready.target === undefined || ready.env === undefined) {
    // Unreachable: `prepareSshSession` stopped on `no-host` first.
    return false;
  }
  // A FRESH terminal every time: the env carries this entity's password, and reusing
  // one would run the new session with the previous entity's credentials.
  disposeOwnLiveTerminal(place.accountId, ready.entity.id);
  const passTerminal = vscode.window.createTerminal({
    name: place.title,
    // Composed for `platform` — pinned in a local window, as `openSshTerminal` is (issue #103).
    shellPath: composedShellPath(),
    env: ready.env,
    // Not saved by VS Code: a saved terminal keeps its environment, the password, in the workspace storage, and runs again at the next start.
    isTransient: true,
    ...folderColorOption(place.color),
    ...keepFocusOption(place.keepFocus),
  });
  claimSshTerminal(passTerminal, place.accountId, ready.entity.id);
  // The Retry is the person's own click, so that tab takes the keyboard whatever the first call asked.
  watchComposedStart(passTerminal, () => { openPasswordTerminal(ready, { ...place, keepFocus: undefined }); });
  showNewTerminal(passTerminal, place.keepFocus);
  passTerminal.sendText(withAcceptNew(command, ready.acceptNew), true);
  return true;
}

/**
 * Say what is wrong, name both machines, and offer the one button that fixes the first thing.
 *
 * <p>Modal, because it replaces a command that would otherwise have been typed into a terminal and
 * failed there — a notification in the corner would be read after the person had already gone
 * looking for the missing file, which is exactly the wasted trip this message exists to prevent.</p>
 */
async function refuseAndOfferTheFix(
  reasons: readonly RefusalReason[],
  entity: EntityMetadata,
  remote: RemoteWindowDeps,
  /**
   * What to do after the remedy — or `undefined` when there is to be no retry.
   *
   * <p>`undefined` is how the budget is spent: the retry passes it, so a second refusal offers its
   * button and then stops rather than handing the person a modal they can ride round for ever. The
   * plan claimed "at most once" before a code round pointed out that nothing enforced it.</p>
   */
  retry: (() => Promise<boolean>) | undefined,
  /**
   * The agent request the refused connection was for — REQUIRED, `undefined` for the person's own click,
   * so no call site can forget it (E4.S4). A request already gone is shown no modal at all; one gone while
   * the modal sat open gets no remedy, no copied command and no retry when the person presses the button:
   * a relay started or a key loaded for a request nobody waits for is work nobody asked for.
   */
  startGate: AbortSignal | undefined,
): Promise<boolean> {
  if (requestGone(startGate)) {
    return false;
  }
  // Raced against the request's life: VS Code cannot take the modal down, but the turn of this session (`runOnePerIdentity`) must not
  // last as long as a dialog nobody waits for. A late press is still read below, after the gate, as before.
  const action = await untilGone(askAndPick(refusalFor(reasons, refusalContext(remote))), startGate);
  return action === undefined || requestGone(startGate) ? false : actOnRefusal(action, entity, remote, retry);
}

/** A road's refusal (E2 of PLAN_terminal_command_over_ssh.md): the same modal and remedy, and NO retry — the person runs the entry again (parent §4.3). */
export function offerTheFix(refused: RefusedSsh, entity: EntityMetadata, remote: RemoteWindowDeps): Promise<boolean> {
  return refuseAndOfferTheFix(refused.reasons, entity, remote, undefined, undefined);
}

/** The button the person pressed, for a request that is still there. */
async function actOnRefusal(
  action: RefusalAction,
  entity: EntityMetadata,
  remote: RemoteWindowDeps,
  retry: (() => Promise<boolean>) | undefined,
): Promise<boolean> {
  if (action === 'copyWindowsCommand') {
    await copyTheWindowsCommand(entity, remote.hostPlatform ?? process.platform);
    return false;
  }
  return runRemedyAndRetry(action, remote, retry);
}

/** Show the modal and turn the label the person pressed back into the action it stands for. */
async function askAndPick(refusal: RemoteRefusal): Promise<RefusalAction | undefined> {
  const chosen = await vscode.window.showWarningMessage(
    refusal.message,
    { modal: true },
    ...refusal.buttons.map((button) => button.label),
  );
  return refusal.buttons.find((button) => button.label === chosen)?.action;
}

/**
 * ONE retry, never a loop: the remedy either made the connection possible or it did not, and a
 * second refusal is information rather than a failure to report. The retry itself passes
 * `undefined` for its own retry, which is what spends the budget.
 */
async function runRemedyAndRetry(
  action: RefusalAction,
  remote: RemoteWindowDeps,
  retry: (() => Promise<boolean>) | undefined,
): Promise<boolean> {
  if ((await remote.runRemedy?.(action)) === true && retry !== undefined) {
    return retry();
  }
  return false;
}

/**
 * The second attempt, with BOTH halves of the state read again.
 *
 * <p>A remedy exists to change what the first attempt refused on, so a retry that reuses the
 * snapshot refuses for the reason that was just fixed. The window half was found by a code round;
 * the agent half by a review of that fix, one layer along and for the same reason — everything
 * else in the record was carried over untouched by the spread.</p>
 *
 * <p>`allowRetry: false` is what spends the budget: the second refusal shows its button and stops.</p>
 */
function retryAfterRemedy(
  accountId: string,
  entity: EntityMetadata,
  connect: ConnectOptions,
): Promise<boolean> {
  return connectOnce(accountId, entity, {
    ...connect,
    remote: freshWindow(connect),
    agentServesKey: freshAgent(connect),
    allowRetry: false,
  });
}

function freshWindow(connect: ConnectOptions): RemoteWindowDeps {
  const remote = windowOf(connect);
  return remote.refresh?.() ?? remote;
}

function freshAgent(connect: ConnectOptions): boolean {
  return connect.refreshAgentServesKey?.() ?? connect.agentServesKey === true;
}

/** Which two machines the wording names, read off the window once. */
function refusalContext(remote: RemoteWindowDeps): RefusalContext {
  const side = remote.side;
  return {
    distro: side.kind === 'wsl' ? side.distro : '',
    remoteName: side.kind === 'other' ? side.remoteName : 'wsl',
    hostPlatform: remote.hostPlatform ?? process.platform,
  };
}

/**
 * The line to paste into a terminal on the machine that actually holds the key.
 *
 * <p>It is the BARE connection, and the message says so: the refusal happens before
 * `connectionOptions` has resolved a jump host or pinned a host key, so the copied line carries
 * neither. Pasting a command that silently dropped a bastion or a pin would be worse than one that
 * says it is minimal — a code round asked for the difference to be stated rather than discovered.</p>
 */
async function copyTheWindowsCommand(entity: EntityMetadata, hostPlatform: NodeJS.Platform): Promise<void> {
  const command = buildSshCommand(entity, hostPlatform);
  if (command === undefined) {
    return;
  }
  await vscode.env.clipboard.writeText(command);
  void vscode.window.showInformationMessage(
    `Copied, and it is the bare connection — any jump host or pinned host key this entry uses is ` +
      `NOT in it. Run it in a terminal on this computer: ${command}`,
  );
}
