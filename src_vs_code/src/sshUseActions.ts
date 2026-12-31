import { describeError } from './describeError';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as vscode from 'vscode';
import {
  ErrorCode,
  ExecResponseBody,
  TerminalResponseBody,
  EndSessionResponseBody,
  TerminalWindow,
  clampExecTimeout,
  errorBody,
  statusForErrorCode,
} from './brokerProtocol';
import { DiagnosticWriter } from './diagnosticWriter';
import { StorageManager } from './storageManager';
import { CallTarget, OverSsh, OverSshCall, UseAction, UseActionContext, UseActionResult, launchGuards } from './useActions';
import { SshExecAuth, buildSshExecArgv, validateRemoteCommand } from './sshExecCommand';
import { resolveJumpHops } from './sshOptions';
import { BridgedSshConfigWriter, bridgedSshConfigWriter } from './bridgedSshCall';
import { BridgedClientCheck, bridgedSshClientCheck } from './bridgedSshClient';
import { BridgedFiles, Launch, bridgedLaunch, isResult } from './bridgedSshRoad';
import type { CheckedPin } from './hostKeyPin';
import { PinClientAsk, windowPinClient } from './pinClient';
import { decidePinOfCall } from './pinOfCall';
import { runSshExec } from './sshExecRunner';
import { notStarted } from './requestLife';
import { E3_INHERITED_DROP, envWithout, hasAgentSocket, sshSpawnLaunch } from './sshProgram';
import { resolveExecAuth } from './sshExecAuth';
import { describeSshTarget } from './terminalManager';
import { ConnectOptions, RemoteWindowDeps, SessionLanded, connectEntity } from './sshConnect';
import { KeepFocus, focusOf, keepFocusRefusal } from './terminalFocus';
import { SESSION_GREETING, SessionRequest, SessionStart, parseSessionRequest } from './sshSessionCommand';
import { END_SESSION_TIMEOUT_MS, endSessionAnswer, endSessionCommand, endSessionNameOf, endSessionSummary } from './sshEndSession';
import { remedyRunner, remoteWindowDeps, windowInfoOf } from './remoteConnectHost';
import { WslRelayManager } from './wslRelayManager';
import { EntityMetadata } from './types';
import { AGENT_FORWARD_REFUSED, BRIDGE_USE_REFUSED } from './bridgeScope';
import { SecondEntry, agentRefusal } from './agentNaming';
import { agentMayView } from './mcpEntries';

/**
 * The things an agent may do with an SSH grant: run a command, open the
 * interactive terminal for the human, or end a tmux session. Registered into the use-action registry,
 * which is what a `db` or `vpn` kind will plug into later without the broker
 * learning anything new.
 *
 * <p>The secret never leaves this file's stack frame. A password reaches the
 * spawned `ssh` through its own environment (the askpass mechanism the human
 * Connect path has used since 0.42.0), a stored key through a 0600 file the
 * purge on activate/deactivate already covers — and neither ever appears in
 * anything this module returns. The result types in `brokerProtocol.ts` have
 * no field it could travel in.</p>
 */

export interface SshUseDeps {
  storage: StorageManager;
  storageDir: string;
  /** Aborted on dispose, so no ssh outlives the window that started it. */
  signal: AbortSignal;
  /** Guard against a runaway agent loop; returns a release function. */
  acquireExecSlot(): (() => void) | undefined;
  /** Write one line to the agent audit channel. */
  note(message: string): void;
  /**
   * The agent's socket when one is running, undefined when it is not.
   *
   * <p>A function rather than a value: the agent starts and stops while the window lives, and
   * a snapshot taken at construction would be a stale answer for the rest of the session.</p>
   */
  agentSocket(): string | undefined;
  /**
   * The WSL relays this window is running, for the remote-window decision.
   *
   * <p>Optional so the broker's own tests need not build one. Absent means the connect path treats
   * the window as local, which is exactly what it did before this existed.</p>
   */
  relays?: WslRelayManager;
  /**
   * Whether the agent already serves this entity's key.
   *
   * <p>This action used to call `connectEntity` with the default `false`, which was invisible while
   * the only consequence was materialising a key that the agent could have served. In a WSL window
   * it is not invisible: the route refuses as `agent-has-no-key` while the agent is serving it.</p>
   */
  servesKeyForEntity?(entity: EntityMetadata): boolean;
  /** The diagnostic log, for the one line a failed folder-colour write leaves when the terminal opens. */
  log: DiagnosticWriter;
  /** The tree's repaint after the vault changed, for the terminal this action opens when it writes the folder's first colour. */
  onMutated(): void;
  /**
   * The writer of the per-call ssh_config a bridged `ssh` runs under (parent §4.9, E1.6): the files of one call, or the refusal. Production's
   * is `bridgedSshConfigWriter` (`sshDepsFor`). The field stays optional, so a test world or a later caller with no writer is refused before
   * any slot, key or spawn (`unguardedBridge`) and cannot run a bridged `ssh` with no file.
   */
  bridgedSshConfig?: BridgedSshConfigWriter;
  /**
   * The client check of a bridged call (§S6.14 Y3): asks the `ssh` the call would run for its version, under the bridged environment, and says whether
   * the floor admits it. Production's is `bridgedSshClientCheck` (`sshDepsFor`), whose good verdict lives as long as these deps. Optional for the
   * reason `bridgedSshConfig` is: a bridged call with none is refused before any slot, key or spawn (`unguardedBridge`), so no bridged `ssh` runs unchecked.
   */
  bridgedClient?: BridgedClientCheck;
  /**
   * The asker of a PINNED call off a bridge (G1, §3.10): what the `ssh` the call will start says of its version. Production's is `windowPinClient`
   * (`sshDepsFor`). Optional for the reason `bridgedSshConfig` is: a pinned call with no asker is refused as one whose client cannot be read
   * (`NO_PIN_CLIENT`), so no pinned `ssh` runs unasked and no test world starts a real `ssh -V` by leaving it out. An unpinned call is never asked.
   */
  pinClient?: PinClientAsk;
  /**
   * The window the answer of a session call names (PLAN_open_terminal_attaches_a_session.md §6.3): the number of its announcement and its remote kind.
   * Production's is `windowInfoOf` (`sshDepsFor`); absent reads as this process's pid and no remote, which is every test that does not care.
   */
  windowInfo?: () => TerminalWindow;
}

export type { BridgedSshConfigWriter };
/** The journal's reason while the writer is absent; the agent reads `BRIDGE_USE_REFUSED` and not this. */
export const NO_BRIDGED_SSH_CONFIG = 'no per-call ssh_config for this call';
/** The journal's reason while the client check is absent. */
export const NO_BRIDGED_CLIENT = 'no client check for this call';

/**
 * The program and environment that make `-A` more than a flag, plus one audit line when it
 * cannot be.
 *
 * <p>`-A` in the argv is half of agent forwarding. The other half is that the client can reach
 * the agent — on Windows only the built-in OpenSSH can, ours being a named pipe — and that
 * `SSH_AUTH_SOCK` is in THIS child's environment rather than only in terminals. Both halves were
 * missing until 2026-08-26; `sshProgram.ts` records the measurement.</p>
 *
 * <p>`socket` is the ONE read of `deps.agentSocket()` that `execOverSsh` made for this call: the argv's `ownAgent` and this environment are
 * decided from the same answer, so an agent that goes away or comes up between two reads cannot leave `-A` with no socket (or a socket with no `-A`).</p>
 */
function agentAwareLaunch(
  deps: SshUseDeps,
  entity: EntityMetadata,
  socket: string | undefined,
  env: NodeJS.ProcessEnv,
): { program: string; env: NodeJS.ProcessEnv } {
  // `sshSpawnLaunch` (shared with Run with Secrets over SSH, E3.S1): `openSshBinary`, not `openSshProgram`, because this string is
  // SPAWNED with `shell: false`, and on Windows a relative name is resolved by `CreateProcess`, which searches the current directory
  // before `PATH`. The viewer's copyable bare word belongs to the other function.
  const launch = sshSpawnLaunch(entity, socket, process.platform);
  if (launch.warning !== undefined) {
    deps.note(`ssh:exec — ${launch.warning}`);
  }
  return { program: launch.program, env: { ...env, ...launch.env } };
}

export function fail(code: ErrorCode, message: string): UseActionResult {
  return { status: statusForErrorCode(code), body: errorBody(code, message) };
}

/** A refusal of this road: the code, the sentence, and the second entry it is about when it is about one (`sshExecAuth.ts`, `sshOptions.ts`). */
type Refuse = (code: ErrorCode, message: string, second?: SecondEntry) => UseActionResult;

/**
 * A refusal as the agent reads it. On a bridge: the generic sentence, the real one in the journal. Off a bridge: the sentence as it was, unless
 * it is about a SECOND entry (a linked key, a jump host) that the agent may not view; then the fixed one, with the relation in the journal
 * (`agentRefusal`, rule B). The code is kept.
 *
 * <p>Rule B covers the sentences that NAME a second entry: the linked key and the jump host (`sshExecAuth.ts`, `sshOptions.ts`). The key and the
 * chain are part of USING the entry, so an agent is served through them, but it is not told which entry stopped the call unless it may view
 * it. The two sentences that carry a path or an argv (`Could not write the stored key`, `Could not run ssh`) are not covered: off a bridge
 * they pass unchanged. A key file path in them holds no id of an entry: the key file of a call has a random name, `call-<uuid>.key`
 * (`materializeCallKey`, rule C); the local folder stays in them, by decision. Those two files do not know which door asked, so the door is handled here, where every
 * such sentence passes.</p>
 */
export function bridgedRefusal(deps: SshUseDeps, ctx: UseActionContext): Refuse {
  return (code, message, second) => {
    if (ctx.bridge === undefined) {
      return agentSaid(deps, ctx, code, { message, second });
    }
    deps.note(`${ctx.entityName}: ${message} (a Remote Bridge was told only that it could not be used)`);
    return fail(code, BRIDGE_USE_REFUSED(ctx.entityName));
  };
}

/** The message is chosen first, then the line is written, then the answer is built: a journal that throws cannot bring the old sentence back. */
function agentSaid(deps: SshUseDeps, ctx: UseActionContext, code: ErrorCode, said: Readonly<{ message: string; second?: SecondEntry }>): UseActionResult {
  const chosen = agentRefusal(said, ctx.entityName, (id) => agentMayView(deps.storage, ctx.accountId, id));
  if (chosen.note !== undefined) {
    deps.note(chosen.note);
  }
  return fail(code, chosen.message);
}

/**
 * Why this entry cannot be connected to at all, decided before anything decrypts a key to disk: an entity whose host was
 * cleared after the grant was minted cannot be connected to, and writing key material only to refuse the call left it
 * lying there until the next activate. And on a bridge, an entry that forwards the shared agent (the laptop's whole identity:
 * the wall says so first, and this is the live entity's word).
 */
function unusableEntity(ctx: UseActionContext, entity: EntityMetadata): UseActionResult | undefined {
  if (!entity.host) {
    return fail('no_credential', `"${ctx.entityName}" has no host configured.`);
  }
  return ctx.bridge !== undefined && entity.agentForward === true ? fail('denied', AGENT_FORWARD_REFUSED(ctx.entityName)) : undefined;
}

/** The live entity behind a grant, re-read on every call — never a snapshot. */
export function entityFor(deps: SshUseDeps, ctx: CallTarget): EntityMetadata | undefined {
  return deps.storage.getNode(ctx.accountId, ctx.entityId)?.details;
}

/**
 * Resolve the credential into what `ssh` needs, and map a failure onto a broker error code.
 *
 * <p>The resolution itself lives in `sshExecAuth.ts`, shared with the `ssh -R` bridge, which
 * used to carry its own one-kind copy of it. What stays here is the part that is specific to
 * an agent call: showing the warning and turning a refusal into a `UseActionResult`.</p>
 */
async function prepareAuth(
  deps: SshUseDeps,
  ctx: UseActionContext,
  entity: EntityMetadata,
  refuse: Refuse,
): Promise<
  | { ok: true; keyPath?: string; env: NodeJS.ProcessEnv; auth: SshExecAuth; materialized?: string }
  | { ok: false; result: UseActionResult }
> {
  const resolved = await resolveExecAuth(deps.storage, ctx.accountId, entity, deps.storageDir);
  if (resolved.warning !== undefined) {
    // The human Connect path shows this; the agent path used to drop it, which is the one case
    // where an entity authenticates with different key material than its configuration names
    // and nobody is told.
    deps.note(`${ctx.entityName}: ${resolved.warning}`);
    void vscode.window.showWarningMessage(resolved.warning);
  }
  if (!resolved.ok) {
    const code: ErrorCode = resolved.reason === 'no_credential' ? 'no_credential' : 'internal';
    return { ok: false, result: refuse(code, resolved.message, resolved.second) };
  }
  const { keyPath, env, auth, materialized } = resolved;
  return { ok: true, keyPath, env, auth, materialized };
}

/**
 * The connection-manager options an agent may use WITHOUT being asked: the jump host this entity
 * is configured to go through, and the host key it is pinned to.
 *
 * <p>Neither is agent input — both come from what a person saved. A FIRST CONTACT is deliberately
 * not negotiated here: nobody is watching, so an unpinned host keeps ssh's `accept-new` and the
 * fingerprint is offered when a human connects. A pinned one is enforced, which is the half that
 * matters for an unattended call.</p>
 */
function connectionArgvOptions(
  pin: CheckedPin | undefined,
  jump: string | undefined,
  bridged: boolean,
): { jump?: string; knownHostsFile?: CheckedPin; bridged: boolean } {
  // On a bridge the pin is written into the per-call file (`bridgedSshCall.ts`), and no word of the argv names a known-hosts file.
  return { jump, knownHostsFile: bridged ? undefined : pin, bridged };
}

/** The pin of a call off a bridge, decided before its file is written, or the refusal of sentence E or F (`pinOfCall.ts`). */
type LocalPin = { readonly ok: true; readonly pin?: CheckedPin } | { readonly ok: false; readonly message: string };

/** What stands in for an asker that the deps do not name: the client was not asked, so it cannot be read, and a pinned call is refused (sentence F). */
const NO_PIN_CLIENT: PinClientAsk = () => Promise.resolve({ kind: 'unreadable', exitCode: null });

/** The asker of the client: the one the deps name. */
const askerOf = (deps: SshUseDeps): PinClientAsk => deps.pinClient ?? NO_PIN_CLIENT;

/**
 * Decide the pin of a call off a bridge. `launch` is how the call's `ssh` will be started, so the client that is asked is the one that will run.
 * An entry with no saved host key, and one whose saved key cannot be used, run with no pin, as before (the plan's C3 stays as it is). A write
 * that failed goes on as its error, as before. The file is the entry's own, `known_hosts-<id>`: other calls read it, so nothing here deletes it.
 */
async function localPin(deps: SshUseDeps, entity: EntityMetadata, launch: { program: string; env: NodeJS.ProcessEnv }): Promise<LocalPin> {
  const decided = await decidePinOfCall({ storageDir: deps.storageDir, entity, ask: askerOf(deps) }, { program: launch.program, env: launch.env });
  if (decided.kind === 'unwritten') {
    throw decided.error;
  }
  if (decided.kind === 'refused') {
    return { ok: false, message: decided.message };
  }
  return decided.kind === 'pinned' ? { ok: true, pin: decided.pin } : { ok: true };
}

/**
 * Delete the key file this call materialised, and never throw: `force` swallows ENOENT only, and a lock on the file (Windows,
 * while `ssh.exe` is still letting go of it) must cost neither the exec slot nor the finished result (Amendment 3, C.6). The note
 * names the failure, not the key; what stays on disk is the person's own file, in a folder only they can read.
 */
function removeKeyFile(deps: SshUseDeps, file: string | undefined): void {
  try {
    if (file !== undefined) {
      fs.rmSync(file, { force: true });
    }
  } catch (error) {
    try {
      deps.note(`ssh:exec — the key file could not be removed: ${describeError(error)}`);
    } catch {
      /* a journal that will not take the line costs neither the slot nor the result (Amendment 6, D.6) */
    }
  }
}

/**
 * The argv of one call. The options are written HERE, at the call of `buildSshExecArgv`, and not inside `connectionArgvOptions`, so the scan of
 * `launchRoadScan.test.ts` (F5) finds the `ownAgent` key without reading a second function. `ownAgentOnly` says whether the extension's own agent
 * is the only one this call may forward (E3's linked run); `noTty` puts `-T` first (parent D16, D17 (b)).
 */
function execArgv(
  ctx: UseActionContext,
  call: OverSshCall,
  prepared: { keyPath?: string; auth: SshExecAuth },
  jump: string | undefined,
  socket: string | undefined,
  pin: CheckedPin | undefined,
): string[] {
  return buildSshExecArgv(call.ssh, prepared.keyPath, call.remoteCommand, prepared.auth, {
    ...connectionArgvOptions(pin, jump, ctx.bridge !== undefined),
    ownAgent: call.ownAgentOnly ? hasAgentSocket(socket) : undefined,
    noTty: call.noTty,
    noForwarding: call.noForwarding,
  }) as string[]; // the host was checked by the caller
}

/** The environment ssh starts with: the credential's, and for a call that may use only the extension's own agent less what E3's roads never inherit (parent D17 (a)). */
function childEnv(call: OverSshCall, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return call.ownAgentOnly ? envWithout(env, E3_INHERITED_DROP, process.platform) : env;
}

/**
 * The launch of a call off a bridge, or the refusal of its pin (sentence E or F: nothing is written, no connection starts and nothing is sent
 * to the host; for sentence F the local question `ssh -V` ran first). The program and the environment are decided first, because the pin's
 * question about the client is asked of that program.
 */
async function localLaunch(deps: SshUseDeps, ctx: UseActionContext, call: OverSshCall, prepared: { keyPath?: string; env: NodeJS.ProcessEnv; auth: SshExecAuth }, jump: string | undefined, refuse: Refuse): Promise<Launch | UseActionResult> {
  const socket = deps.agentSocket(); // read ONCE: the argv and the environment below are decided from this one answer
  const launch = agentAwareLaunch(deps, call.ssh, socket, childEnv(call, prepared.env));
  const pin = await localPin(deps, call.ssh, launch);
  if (!pin.ok) {
    return refuse('no_credential', pin.message);
  }
  return { argv: execArgv(ctx, call, prepared, jump, socket, pin.pin), ...launch };
}

/** The sentences J1 and J2 about first contact, written after the run whatever the run did; a journal that will not take a line costs nothing else. */
function reportFirstContact(deps: SshUseDeps, files: BridgedFiles | undefined): void {
  try {
    files?.afterRun().forEach((sentence) => deps.note(sentence));
  } catch (error) {
    // The files are removed next and the result is still answered; what failed is said once.
    try {
      deps.note(`ssh:exec — first contact of the call could not be reported: ${describeError(error)}`);
    } catch {
      /* a journal that will not take the line costs neither the slot nor the result (Amendment 6, D.6) */
    }
  }
}

/** The end of every call, whatever it did: first contact reported, the destination's key file and the files of the call removed. */
function finishCall(deps: SshUseDeps, materialized: string | undefined, files: BridgedFiles | undefined): void {
  reportFirstContact(deps, files);
  removeKeyFile(deps, materialized);
  files?.remove();
}

/** The launch of a call, from the chain on, or the refusal; `held` receives the files of a bridged call as soon as they exist. */
async function launchOf(
  deps: SshUseDeps,
  ctx: UseActionContext,
  call: OverSshCall,
  prepared: { keyPath?: string; env: NodeJS.ProcessEnv; auth: SshExecAuth },
  held: { files?: BridgedFiles },
): Promise<Launch | UseActionResult> {
  const refuse = bridgedRefusal(deps, ctx);
  const chain = call.jump();
  if (!chain.ok) {
    return refuse('no_credential', chain.reason, chain.second);
  }
  return ctx.bridge === undefined ? localLaunch(deps, ctx, call, prepared, chain.value, refuse) : bridgedLaunch({ ...bridgedParts(deps, ctx), ctx, call, prepared, chain, refuse }, held);
}

/** The credential of a call, as `prepareAuth` resolved it. */
type Prepared = { readonly keyPath?: string; readonly env: NodeJS.ProcessEnv; readonly auth: SshExecAuth };

/** A call ready to start: `finish` must be called once, when its `ssh` is over or could not start. */
export interface Ready {
  readonly ok: true;
  readonly launch: Launch;
  finish(): void;
}

/** {@link launchOf}, a throw of which becomes the refusal. */
async function safeLaunch(deps: SshUseDeps, ctx: UseActionContext, call: OverSshCall, prepared: Prepared, held: { files?: BridgedFiles }): Promise<Launch | UseActionResult> {
  try {
    return await launchOf(deps, ctx, call, prepared, held);
  } catch (error) {
    return bridgedRefusal(deps, ctx)('internal', `Could not run ssh: ${describeError(error)}`);
  }
}

/** The credential, the files and the launch of a call. A refusal or a throw leaves no file. */
export async function readied(deps: SshUseDeps, ctx: UseActionContext, call: OverSshCall): Promise<Ready | { ok: false; result: UseActionResult }> {
  const prepared = await prepareAuth(deps, ctx, call.ssh, bridgedRefusal(deps, ctx));
  if (!prepared.ok) {
    return prepared;
  }
  const held: { files?: BridgedFiles } = {};
  const finish = (): void => finishCall(deps, prepared.materialized, held.files);
  let isReady = false;
  try {
    const launch = await safeLaunch(deps, ctx, call, prepared, held);
    isReady = !isResult(launch);
    return isResult(launch) ? { ok: false, result: launch } : { ok: true, launch, finish };
  } finally {
    if (!isReady) {
      finish();
    }
  }
}

/** The two deps a bridged call needs, which `unguardedBridge` proved present before any slot; the check is given the guards that end its child with the window or the request. */
function bridgedParts(deps: SshUseDeps, ctx: UseActionContext): { writer: BridgedSshConfigWriter; client: (program: string) => ReturnType<BridgedClientCheck> } {
  const check = deps.bridgedClient as BridgedClientCheck;
  return { writer: deps.bridgedSshConfig as BridgedSshConfigWriter, client: (program) => check({ program, guards: launchGuards(deps.signal, ctx) }) };
}

/** What the runner is given: the launch, the bound, the guards; and a `cwd` only for a bridged call (off a bridge the runner is given none, as it always was). */
function runOptions(deps: SshUseDeps, ctx: UseActionContext, call: OverSshCall, launch: Launch): Parameters<typeof runSshExec>[1] {
  const options = { program: launch.program, env: launch.env, timeoutMs: call.timeoutMs, input: call.stdin, ...launchGuards(deps.signal, ctx) };
  return launch.cwd === undefined ? options : { ...options, cwd: launch.cwd };
}

/**
 * One command run over SSH: the credential, the argv from `buildSshExecArgv`, the spawn, the answer, and the key file removed in
 * `finally` (E3-D9). The body `ssh:exec` always had, taken out so the agent's run of a linked Terminal entry reaches the same
 * code with its own command: the caller decides WHICH entry, WHICH command and WHAT jump chain (a thunk, so `ssh:exec` still
 * resolves it after the credential), and holds the exec slot; nothing here reads the vault for the target.
 */
export function execOverSsh(deps: SshUseDeps): OverSsh {
  return async (ctx, call) => {
    const ready = await readied(deps, ctx, call);
    if (!ready.ok) {
      return ready.result;
    }
    try {
      const response: ExecResponseBody = await runSshExec(ready.launch.argv, runOptions(deps, ctx, call, ready.launch));
      return { status: 200, body: response };
    } catch (error) {
      return bridgedRefusal(deps, ctx)('internal', `Could not run ssh: ${describeError(error)}`);
    } finally {
      ready.finish();
    }
  };
}

/** What stops an exec before it takes a slot, and a tunnel before it writes a key: an entity that cannot be connected to, or a bridged call with no per-call file. */
export function refusedBeforeSlot(deps: SshUseDeps, ctx: UseActionContext, entity: EntityMetadata): UseActionResult | undefined {
  return unusableEntity(ctx, entity) ?? unguardedBridge(deps, ctx, bridgedRefusal(deps, ctx));
}

export function sshExecAction(deps: SshUseDeps): UseAction {
  return {
    kind: 'ssh',
    action: 'exec',
    mutatesSecrets: false,
    // The signing prompt of a forwarded agent arrives through the socket, by no static path: only an entry that forwards it, while it is up.
    asksAfterConsent: (target) => entityFor(deps, target)?.agentForward === true && deps.agentSocket() !== undefined,
    verb: 'run a command on',
    describeOutcome(result) {
      const body = result.body as ExecResponseBody;
      if (body.timedOut) {
        return 'timed out';
      }
      return `exit ${body.exitCode ?? 'killed'}`;
    },
    validate(body) {
      const command = (body as { command?: unknown }).command;
      const checked = validateRemoteCommand(command);
      return checked.ok ? { ok: true } : { ok: false, message: checked.message };
    },
    summarize(body) {
      return String((body as { command?: unknown }).command ?? '');
    },
    async run(ctx, body): Promise<UseActionResult> {
      const entity = entityFor(deps, ctx);
      if (entity === undefined) {
        return fail('not_found', `"${ctx.entityName}" no longer exists in the vault.`);
      }
      return inExecSlot(deps, ctx, entity, () =>
        execOverSsh(deps)(ctx, {
          ssh: entity,
          // The chain is resolved AFTER the credential, as it always was for `ssh:exec`.
          jump: () => resolveJumpHops(entity, (id) => deps.storage.getNode(ctx.accountId, id)?.details),
          remoteCommand: String((body as { command: string }).command),
          timeoutMs: clampExecTimeout((body as { timeoutMs?: unknown }).timeoutMs),
          // The shipped road keeps today's argv and environment: the person's own agent may still be forwarded here. Turning this to
          // `true` needs the owner, because a person may rely on it today (parent D17).
          ownAgentOnly: false,
        }),
      );
    },
  };
}

/** One ssh run for an agent: the refusals that come before a slot, then the slot, released whatever `work` does. */
export async function inExecSlot(deps: SshUseDeps, ctx: UseActionContext, entity: EntityMetadata, work: () => Promise<UseActionResult>): Promise<UseActionResult> {
  const unusable = refusedBeforeSlot(deps, ctx, entity);
  if (unusable !== undefined) {
    return unusable;
  }
  const release = deps.acquireExecSlot();
  if (release === undefined) {
    return fail('too_many_requests', 'Too many SSH commands are already running.');
  }
  try {
    return await work();
  } finally {
    release();
  }
}

/**
 * `creds_end_session`: one tmux session of the entry's host ended (PLAN_session_start_login_shell.md D4). Its own action, so that an
 * older window refuses it instead of reading it as a terminal to open. No terminal opens, and the agent is not forwarded.
 */
export function sshEndSessionAction(deps: SshUseDeps): UseAction {
  return {
    kind: 'ssh',
    action: 'endSession',
    mutatesSecrets: false,
    asksAfterConsent: false,
    verb: 'end a tmux session on',
    describeOutcome(result) {
      return (result.body as EndSessionResponseBody).outcome;
    },
    validate(body) {
      const named = endSessionNameOf(body);
      return named.ok ? { ok: true } : { ok: false, message: named.error };
    },
    summarize(body) {
      const named = endSessionNameOf(body);
      return named.ok ? endSessionSummary(named.session) : '';
    },
    async run(ctx, body): Promise<UseActionResult> {
      const named = endSessionNameOf(body);
      if (!named.ok) {
        return fail('invalid_request', named.error);
      }
      const entity = entityFor(deps, ctx);
      if (entity === undefined) {
        return fail('not_found', `"${ctx.entityName}" no longer exists in the vault.`);
      }
      return inExecSlot(deps, ctx, entity, () => endOverSsh(deps, ctx, entity, named.session));
    },
  };
}

/** The one command of an end call, and its answer. A road that never ran ssh answers its own refusal. */
async function endOverSsh(deps: SshUseDeps, ctx: UseActionContext, entity: EntityMetadata, session: string): Promise<UseActionResult> {
  const ran = await execOverSsh(deps)(ctx, {
    ssh: entity,
    jump: () => resolveJumpHops(entity, (id) => deps.storage.getNode(ctx.accountId, id)?.details),
    remoteCommand: endSessionCommand(session),
    timeoutMs: END_SESSION_TIMEOUT_MS,
    ownAgentOnly: false,
    noForwarding: true,
  });
  if (ran.status !== 200) {
    return ran;
  }
  const answer = endSessionAnswer(session, ran.body as ExecResponseBody);
  if (answer.outcome === 'ended') {
    void vscode.window.showInformationMessage(`An agent ended the tmux session "${session}" of "${ctx.entityName}".`);
  }
  return { status: 200, body: answer };
}

export function sshTerminalAction(deps: SshUseDeps): UseAction {
  return {
    kind: 'ssh',
    action: 'terminal',
    mutatesSecrets: false,
    asksAfterConsent: true,
    verb: 'open an interactive terminal to',
    describeOutcome: () => 'opened',
    // A bad `session` or `sessionMode` is refused HERE, before any dialog and before any key file (§6.1); the sentence is `invalid_request`'s.
    validate(body) {
      const checked = sessionOf(body);
      const refusal = checked.ok ? keepFocusRefusal(body) : checked.error;
      return refusal === undefined ? { ok: true } : { ok: false, message: refusal };
    },
    summarize(body) {
      const checked = sessionOf(body);
      return checked.ok && checked.request !== undefined ? sessionSummary(checked.request) : 'open an interactive SSH terminal in VS Code';
    },
    async run(ctx, body): Promise<UseActionResult> {
      const entity = entityFor(deps, ctx);
      if (entity === undefined) {
        return fail('not_found', `"${ctx.entityName}" no longer exists in the vault.`);
      }
      const focus = focusOf(body);
      // `validate` ran first, so this is the checked request; a call without `session` has none and is the call it always was.
      const request = sessionRequestOf(body);
      const landing: { landed?: SessionLanded } = {};
      // The human's own Connect path, verbatim: same terminal name, same askpass env, same key
      // cleanup on close — and, since this window may be attached to WSL, the same remote-window
      // decision and the same answer about whether the agent already holds the key.
      const opened = await connectEntity(ctx.accountId, entity, { ...connectOptionsOf(deps, ctx, entity, request, landing), ...focus });
      // It used to report `opened: true` whatever happened, which was harmless while the only
      // failure was an entity with no host — and is not, now that a remote window can REFUSE. An
      // agent told a terminal is open waits at one that is not there.
      if (!opened) {
        return notOpened(ctx);
      }
      void vscode.window.showInformationMessage(openedMessage(ctx.entityName, entity, request));
      return request === undefined
        ? { status: 200, body: { opened: true, ...focus } satisfies TerminalResponseBody }
        : sessionAnswer(deps, request, landing.landed, focus);
    },
  };
}

/** The checked request of a terminal body, or `undefined` for a call without `session` (and for a body `validate` has already refused). */
function sessionRequestOf(body: unknown): SessionRequest | undefined {
  const checked = sessionOf(body);
  return checked.ok ? checked.request : undefined;
}

/**
 * What the agent's terminal call hands `connectEntity`: the options of the human Connect path, and for a session call the request and the
 * place that notes which terminal it got. A call without a session adds neither key, so its options are what they always were.
 */
function connectOptionsOf(deps: SshUseDeps, ctx: UseActionContext, entity: EntityMetadata, request: SessionRequest | undefined, landing: { landed?: SessionLanded }): ConnectOptions {
  return {
    log: deps.log,
    onMutated: deps.onMutated,
    storage: deps.storage,
    storageDir: deps.storageDir,
    agentServesKey: deps.servesKeyForEntity?.(entity) === true,
    refreshAgentServesKey: (): boolean => deps.servesKeyForEntity?.(entity) === true,
    remote: brokerWindow(deps),
    // The request's end refuses the OPEN; a terminal already open belongs to the person and stays.
    startGate: ctx.signal,
    ...(request === undefined ? {} : { session: request, onSessionTerminal: (landed: SessionLanded): void => { landing.landed = landed; } }),
  };
}

/** The three optional fields of the terminal body, checked by the one rule (`sshSessionCommand.ts`). `body` is any JSON the client sent. */
function sessionOf(body: unknown): ReturnType<typeof parseSessionRequest> {
  const fields = (typeof body === 'object' && body !== null ? body : {}) as { session?: unknown; sessionMode?: unknown; start?: unknown };
  return parseSessionRequest(fields.session, fields.sessionMode, fields.start);
}

/** The one dialog text of a session call, in both modes (§6.4). The name is of the checked alphabet, so it needs no escaping. */
function sessionSummary(request: SessionRequest): string {
  const when = request.mode === 'attach-only' ? 'only if it exists' : 'created if it is not there';
  const head = `open an interactive SSH terminal in VS Code and attach the tmux session "${request.session}" (${when})`;
  return request.start === undefined ? head : `${head}; a new session starts Claude Code${startDetail(request.start)}; an existing session is only attached`;
}

/**
 * The id, the folder and the first message of a start, in the words of the consent text: ` resuming "<id>" in "<folder>" with the first message
 * "Hello" if the conversation is new`, each only when it was sent. The id and the folder are of the checked alphabet; the message is a constant.
 */
function startDetail(start: SessionStart): string {
  const resume = start.resume === undefined ? '' : ` resuming "${start.resume}"`;
  const folder = start.folder === undefined ? '' : ` in "${start.folder}"`;
  const greet = start.greet === true ? ` with the first message "${SESSION_GREETING}" if the conversation is new` : '';
  return `${resume}${folder}${greet}`;
}

/**
 * The answer of a session call (§6.3): the session and mode as they were checked (the echo `creds-mcp` reads, D5), whether a live terminal was
 * shown, the last part of the tab's title, and the window; `start` is repeated as the caller sent it and was checked (so its `folder` is the one
 * path in the answer). Nothing else: no workspace, no path of the extension, no key file. A terminal that opened
 * and could not say which one is not reported as a success: the agent would wait at a tab it cannot name.
 */
function sessionAnswer(deps: SshUseDeps, request: SessionRequest, landed: SessionLanded | undefined, focus: KeepFocus): UseActionResult {
  if (landed === undefined) {
    return fail('internal', 'A terminal opened, but the window could not say which one.');
  }
  const response: TerminalResponseBody = {
    opened: true,
    ...focus,
    session: request.session,
    sessionMode: request.mode,
    ...(request.start === undefined ? {} : { start: request.start }),
    reused: landed.reused,
    terminal: landed.label,
    window: (deps.windowInfo ?? defaultWindowInfo)(),
  };
  return { status: 200, body: response };
}

/** When the deps name no window: this process and no remote. Production names the real remote kind (`windowInfoOf`). */
function defaultWindowInfo(): TerminalWindow {
  return { pid: process.pid, remote: '' };
}

/**
 * No terminal opened. For a request whose client has gone that is its start gate refusing, and it is that
 * request's abandonment — thrown, so the broker journals `ABANDONED` and answers nobody (E4.S3) — not an
 * internal failure written to a socket nobody reads. For a live request the window said why.
 */
function notOpened(ctx: UseActionContext): UseActionResult {
  if (ctx.signal.aborted) {
    throw notStarted();
  }
  return fail('internal', `Could not open an SSH terminal for "${ctx.entityName}" — the window said why.`);
}

/** The target named where it can be — an entity with no host still opened something. */
function openedMessage(entityName: string, entity: EntityMetadata, request: SessionRequest | undefined): string {
  const target = describeSshTarget(entity);
  const where = target === undefined ? '' : ` (${target})`;
  return request === undefined ? `Claude Code opened an SSH terminal for "${entityName}"${where}.` : `Claude Code opened an SSH terminal for "${entityName}"${where} that ${sessionSentence(request)}.`;
}

/** What the terminal does with the session, in the words of the consent text: attach it, creating it, or only attach. */
function sessionSentence(request: SessionRequest): string {
  if (request.mode === 'attach-only') {
    return `attaches the tmux session "${request.session}" (only if it exists)`;
  }
  const then = request.start === undefined ? '' : ', and then starts Claude Code';
  return `attaches the tmux session "${request.session}" (created if it is not there${then})`;
}

/**
 * A bridged call with no writer of the per-call file, or with no client check, is refused before any slot, key or spawn: the generic sentence to the
 * agent, this reason in the journal. Off a bridge, nothing.
 */
function unguardedBridge(deps: SshUseDeps, ctx: UseActionContext, refuse: (code: ErrorCode, message: string) => UseActionResult): UseActionResult | undefined {
  if (ctx.bridge === undefined) {
    return undefined;
  }
  return deps.bridgedSshConfig === undefined ? refuse('denied', NO_BRIDGED_SSH_CONFIG) : deps.bridgedClient === undefined ? refuse('denied', NO_BRIDGED_CLIENT) : undefined;
}

/**
 * What the broker knows about this window — or `undefined` where it was given no relay manager,
 * which is every test and every caller predating remote windows.
 *
 * <p>`remedyRunner(undefined)`: the broker has an entity and no tree row, so a refusal's *Add Key to
 * Agent* button says so plainly rather than opening a picker nobody asked for.</p>
 */
function brokerWindow(deps: SshUseDeps): RemoteWindowDeps | undefined {
  return deps.relays === undefined ? undefined : remoteWindowDeps(deps.relays, remedyRunner(undefined));
}

// `extension.ts` is under the size ratchet, so it imports the road host from the module that already assembles the SSH deps (E2-D9).
export { sshRoadOf } from './sshRoad';

/** What `sshDepsFor` answers: the deps of the two SSH actions, and the run over SSH the agent's `run` of a linked Terminal entry is handed (E3-D9). */
export type SshWiredDeps = SshUseDeps & { readonly overSsh: OverSsh };

/**
 * Everything the two SSH actions need, assembled in one place instead of in `activate()`.
 *
 * <p>Extracted when the remote-window fix gave this record two more fields: `extension.ts` is
 * under a size ratchet that only moves DOWN, which is its whole point — the file is being
 * dismantled (audit A1), and growing it to wire a feature is exactly the move the ratchet exists to
 * refuse. The literal moved here whole, beside the type it satisfies.</p>
 */
export function sshDepsFor(parts: {
  storage: StorageManager;
  storageDir: string;
  agentServer: { signal: AbortSignal; acquireExecSlot(): (() => void) | undefined; note(message: string): void };
  sshAgent: { socketPath: string | undefined; servesKeyForEntity(entity: EntityMetadata): boolean };
  relays: WslRelayManager;
  /** The diagnostic log (a failed folder-colour write leaves one line in it). */
  log: DiagnosticWriter;
  /** The tree's repaint after the vault changed (the first colour a terminal gives its folder). */
  onMutated(): void;
}): SshWiredDeps {
  const deps: SshUseDeps = {
    storage: parts.storage,
    storageDir: parts.storageDir,
    signal: parts.agentServer.signal,
    acquireExecSlot: parts.agentServer.acquireExecSlot,
    note: parts.agentServer.note,
    // What makes `-A` real rather than decorative: the child needs SSH_AUTH_SOCK in its own
    // environment, and the window's collection reaches terminals only. See `sshProgram.ts`.
    agentSocket: (): string | undefined => parts.sshAgent.socketPath,
    // The broker's "open a terminal" action reaches the SAME connect path as the tree's button, so
    // it needs the same two facts: which window this is, and whether the agent already holds this
    // key. Without the second it would ask for a route that always refuses as `agent-has-no-key`.
    relays: parts.relays,
    log: parts.log,
    onMutated: parts.onMutated,
    servesKeyForEntity: (entity): boolean => parts.sshAgent.servesKeyForEntity(entity),
    // The writer of the per-call ssh_config of a bridged call: with it a bridged `ssh:exec` has the file it runs under (parent §4.9, E1.6).
    bridgedSshConfig: bridgedSshConfigWriter({ storage: parts.storage, storageDir: parts.storageDir, home: os.homedir(), note: parts.agentServer.note }),
    // The client check of a bridged call (§S6.14 Y3): one per window, so a good answer is asked once for the window's life.
    bridgedClient: bridgedSshClientCheck({ storageDir: parts.storageDir, note: parts.agentServer.note }),
    // The asker of a pinned call off a bridge (G1, §3.10): the window's one; a version that was read is kept, an older answer is asked again on every call.
    pinClient: windowPinClient,
    // The window a session call's answer names: the number of this window's announcement and its remote kind (§6.3).
    windowInfo: windowInfoOf,
  };
  return { ...deps, overSsh: execOverSsh(deps) };
}
