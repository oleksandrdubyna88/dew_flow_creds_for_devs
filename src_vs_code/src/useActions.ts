/**
 * The seam that lets the broker serve more than SSH later. Every capability an
 * agent can invoke is a `UseAction` registered under a `(kind, action)` pair —
 * `(ssh, exec)`, `(ssh, terminal)` today; `(db, query)`, `(vpn, up)` the day a
 * second entity kind wants in, with no change to the broker's HTTP layer.
 *
 * The registry is pure and `vscode`-free: `register`/`resolve` and the
 * duplicate-registration guard are a unit test. The action objects it holds
 * may close over impure dependencies (storage, a process spawner) — the
 * registry neither knows nor cares.
 */

import type { BridgeContext, BridgeGrant } from './bridgeContext';
import type { RunSite } from './bridgeConsentText';
import type { ErrorCode } from './brokerProtocol';
import type { JumpChain } from './sshOptions';
import type { EntityMetadata } from './types';

/**
 * What a call is aimed at, as a grant names it: enough to read the live entity. Before consent the target is the GRANT, whose bridge is nested
 * (`BridgeGrant`); at the run it is the context, whose bridge is bare. {@link targetBridge} reads either.
 */
export type CallTarget = Pick<UseActionContext, 'accountId' | 'entityId' | 'entityName'> & { readonly bridge?: BridgeContext | BridgeGrant };

/** The Remote Bridge a call target came in by, or `undefined` off a bridge. */
export function targetBridge(target: CallTarget): BridgeContext | undefined {
  const bridge = target.bridge;
  return bridge === undefined || !('context' in bridge) ? bridge : bridge.context;
}

/**
 * Another entry whose credential a call uses, beside the one its grant names: the SSH entry of a linked Terminal entry (E3.4, spec §2.5). The
 * action names it to the broker (`UseAction.uses`), and the broker gives it what it gives the grant's entry.
 */
export interface UsedEntry {
  readonly accountId: string;
  readonly entityId: string;
  readonly entityName: string;
}

/** Whether an action may prompt after the Allow: always, never, or by the call's target. */
export type FollowUp = boolean | ((target: CallTarget) => boolean);

/** The flag read for one call: a boolean as it is, a function asked with the target. */
export function asksAfter(action: Pick<UseAction, 'asksAfterConsent'>, target: CallTarget): boolean {
  const flag = action.asksAfterConsent;
  return typeof flag === 'function' ? flag(target) : flag === true;
}

/** The site a bridged dialog says for this call when the action decides it per entry (`UseAction.bridgedSite`); `undefined` off a bridge. */
export function bridgedSiteFor(action: Pick<UseAction, 'bridgedSite'>, target: CallTarget): RunSite | undefined {
  return targetBridge(target) === undefined ? undefined : action.bridgedSite?.(target);
}

/** What the question to the person says of a call that no fixed sentence describes. */
export interface CallPlace {
  /** In the place of the action's own verb. */
  readonly verb: string;
  /** Where the call goes, and what comes back. */
  readonly says: string;
}

/** The verb of one call, and its place when the action names one. */
export function askedAs(action: Pick<UseAction, 'place' | 'verb'>, body: unknown, target: CallTarget): { readonly verb: string; readonly place?: string } {
  const place = action.place?.(body, target);
  return place === undefined ? { verb: action.verb } : { verb: place.verb, place: place.says };
}

/** The address a bridged dialog names: `read` for the dialog, which says with `named` what it showed, and `shown` for the run (`UseActionContext.address`). */
export interface NamedTarget {
  /** Absent off a bridge and for an action that names no address: the dialog then waits for nothing. */
  readonly read?: () => Promise<string | undefined>;
  named(address: string | undefined): void;
  shown(): string | undefined;
}

/** Off a bridge, and for a call that does not go through the server. */
const namesNone = (action: Pick<UseAction, 'namesTarget'>, target: CallTarget): boolean => targetBridge(target) === undefined || action.namesTarget?.(target) === false;

/** {@link NamedTarget} of `UseAction.bridgedTarget`. */
export function bridgedTargetFor(action: Pick<UseAction, 'bridgedTarget' | 'namesTarget'>, target: CallTarget): NamedTarget {
  const read = namesNone(action, target) ? undefined : action.bridgedTarget;
  let shown: string | undefined;
  return { read: read && (() => read(target)), named: (address) => void (shown = address), shown: () => shown };
}

/** Where in the vault the grant points; the live entity is re-read per call. */
export interface UseActionContext {
  readonly accountId: string;
  readonly entityId: string;
  readonly entityName: string;
  /**
   * The life of the request this call serves: it fires when the client that asked hung up
   * (`requestLife.ts`). REQUIRED, so every start says which request it is for — a start that could
   * omit it is how an action came to run for a client that was gone (`PLAN_wsl_bridge_outlives_its_client.md`
   * §2.3). An action that launches anything refuses to launch once it has fired, and cancels what it
   * launched when it fires later — see {@link launchGuards}.
   */
  readonly signal: AbortSignal;
  /**
   * Set by a wrapper whose started work must run to its end even if the client leaves: a rotation,
   * whose statement may already have changed the far side, and whose new value the vault stores only
   * after that statement succeeds. Killing it half-way would lose the credential. The start is still
   * refused once the request has gone; only an already-started run is left to finish.
   */
  readonly finishOnceStarted?: boolean;
  /**
   * Set when the call came in through a Remote Bridge: which one, and for which server. Never the key, and
   * never `quiet` or a spent token, which the grant's nested `BridgeGrant` keeps out of it. An action that
   * resolves a `creds://` reference reads values through `scopedRefSource` whenever this is set (E3.3).
   */
  readonly bridge?: BridgeContext;
  /**
   * Set by the broker: a prompt of this action's own was answered after the call had ended (the client left while it stood). Writes the late-answer
   * line with the grant, and decides nothing. Absent for a start that serves no request (the person's own click). Read by nothing but the late road of
   * a question the action raced against its request's life (`untilGone`'s `onLate`).
   */
  readonly lateAnswer?: (what: string) => void;
  /**
   * Set by the broker: a prompt of this action's own is on screen; the one dialog place is that prompt's until it settles. Absent for a start that serves no request.
   */
  readonly standingPrompt?: (prompt: PromiseLike<unknown>) => void;
  /**
   * The summary `summarize` answered for this call before consent: the dialog showed it, or it was computed for a call a policy settled.
   * Absent for a start that serves no request. Set by the broker (`brokerCall.ts`); read by nothing but the linked run, which compares
   * it with the summary rebuilt at run time, so a switch, a link or a target that changed while the dialog stood is refused, never run
   * (E3.S2 security spec §2.3 step 3, §5). INTERNAL: no contract names it.
   */
  readonly summary?: string;
  /**
   * What `UseAction.uses` answered for this call; the broker holds this entry's one-use turn. Set by the broker (`brokerCall.ts`), in the same step
   * as `summary`; read by the linked run, which compares it with the SSH entry the gate answers now (spec §2.3 step 3). INTERNAL: no contract names it.
   */
  readonly uses?: UsedEntry;
  /**
   * What `UseAction.bridgedSite` answered for this call before consent: where the dialog said it runs. Set by the broker on a bridge; read by the
   * bridged run of a stored command or script, which refuses when the entry would now run elsewhere (S4). INTERNAL: no contract names it.
   */
  readonly site?: RunSite;
  /**
   * The `host:port` the dialog of this call named (`UseAction.bridgedTarget`). The run refuses when the entry would now be reached elsewhere. Absent
   * when no dialog was shown or the address could not be read, which the dialog then said. INTERNAL: no contract names it.
   */
  readonly address?: string;
  /** What `UseAction.place` answered for this call before consent. INTERNAL: no contract names it. */
  readonly place?: string;
}

/**
 * The signals an action that launches a child process hands its launcher (`sshExecRunner.ts`).
 *
 * <p>`signal` lists what the launched child is killed by — the window's end and the request's end —
 * except for work that must finish once started ({@link UseActionContext.finishOnceStarted}), which only
 * the window's end stops. `startGate` is the request: once it has fired nothing is launched, whichever
 * kind of work it is (the launcher also refuses for a fired kill signal). Shaped as the launcher's own
 * option names, so a call site spreads it and cannot cross them.</p>
 *
 * <p>A list, never an `AbortSignal.any` composite: on Node 20 a composite stays referenced from the
 * window's long-lived signal after it is done, one per call, for the window's life.</p>
 */
export function launchGuards(window: AbortSignal, ctx: UseActionContext): { signal: readonly AbortSignal[]; startGate: AbortSignal } {
  return { startGate: ctx.signal, signal: ctx.finishOnceStarted === true ? [window] : [window, ctx.signal] };
}

/** A validated action outcome, shaped as the broker's HTTP response. */
export interface UseActionResult {
  readonly status: number;
  readonly body: unknown;
}

/**
 * One command run over SSH, as the caller decided it (E3.S2, E3-D9): the SSH entry AS THE CALLER READ IT (one snapshot), the chain of
 * its jump hosts as a thunk (so `ssh:exec` keeps resolving it AFTER the credential, as it always did), the ONE remote argument,
 * and the bound on the run.
 */
export interface OverSshCall {
  readonly ssh: EntityMetadata;
  readonly jump: () => JumpChain;
  readonly remoteCommand: string;
  readonly timeoutMs: number;
  /** The remote command's standard input, written whole and closed: a stored script's body on a bridge's server (S4), never a command line. */
  readonly stdin?: string;
  /**
   * The extension's own agent is the only one this call may use or forward (parent D17): its environment loses the host's `SSH_AUTH_SOCK` and every
   * `CREDS_REF_` name, and a forwarding entry sends no `-A` while that agent is not up. REQUIRED, so each caller decides where it is written;
   * `ssh:exec` says `false`, the agent's linked run `true`.
   */
  readonly ownAgentOnly: boolean;
  /** Ask ssh for no remote pty (`-T` first, parent D16): only the agent's linked run says it; `ssh:exec` keeps today's argv. */
  readonly noTty?: boolean;
  /** Forward nothing of the person's (`SshExecOptions.noForwarding`): ending a tmux session needs no agent and no port. */
  readonly noForwarding?: boolean;
  /** A bridged call only: the connection's input and output are joined to that `host:port` in place of a command, which is then empty (`SshExecOptions.stdioTo`). */
  readonly stdioTo?: string;
}

/**
 * `execOverSsh`'s shape (`sshUseActions.ts`): credential, argv, spawn, answer, key file removed. Injected into the actions that
 * run over SSH, so a module that imports no `vscode` can start an ssh without importing the one that does.
 */
export type OverSsh = (ctx: UseActionContext, call: OverSshCall) => Promise<UseActionResult>;

export interface UseAction {
  readonly kind: string;
  readonly action: string;
  /**
   * How the consent dialog names this capability, as a verb phrase completing
   * "<caller> wants to …" — e.g. `run a command on`, where the caller is whoever
   * the request body reports (`brokerCaller.ts`) and "An agent" when it reports
   * nothing. It lives on the action because the broker must not know what
   * actions exist: the first version chose the wording with
   * `action === 'exec' ? … : …`, which would have offered to "open a terminal
   * to" a database the day a second kind arrived.
   */
  readonly verb: string;
  /**
   * Whether this action can WRITE a stored secret while it runs.
   *
   * <p>Required, not optional, and declared on the ACTION rather than reported by its result — both
   * on the review gate's insistence, and both for the same reason: a new action that writes a
   * credential must decide this where it is defined, or it does not compile. An optional field
   * reported afterwards is a measure applied at some of its sites, which is this codebase's most
   * repeated defect and exactly what audit finding #1 was.</p>
   *
   * <p>What it decides: a rotation stores its new value DURING the run, so no table read from
   * before the run can contain it. Only such an action is worth re-reading storage for, and only
   * such an action must have its output WITHHELD when that re-read fails — falling back to the
   * pre-run table there would mask the old credential and send the fresh one in the clear.</p>
   *
   * <p>A boolean, never the values: handing the secret back through the result would put it in the
   * same object as the response body, which is the one place this design keeps it out of.</p>
   */
  readonly mutatesSecrets: boolean;
  /**
   * This action may put a prompt of its own on screen after the person's Allow (a PIN box, a trust modal, an install offer, a
   * signing modal). Absent = no. The broker then keeps the one dialog place until the call ends, so no second modal opens over that
   * prompt (Amendment 3, C.3; the parent's §4.10, the follow-up contract). A boolean for an action that always may
   * (`create`, `terminal`, `up`, `down`, `rotate`); a function of the call's target for one that may on some entries only: `exec`,
   * on an entry that forwards the agent while the agent socket is up (the signing prompt arrives through the socket), read when the dialog
   * closes on an Allow (`ConsentQuestion.followUp`), not before it opens: the socket may come up or go down while the dialog is on screen.
   * `run` on some entries only: a Terminal entry whose linked SSH entry is usable by the agent and forwards the agent while the agent
   * socket is up (E3.S2, the signing prompt of `ssh -A`; the gate is asked first, so the flag says nothing of an SSH entry the agent may
   * not use). `query`, a stored script, a `run` with no such link and a non-forwarding `exec` keep nothing once the dialog closes.
   */
  readonly asksAfterConsent?: FollowUp;

  /**
   * Reject a malformed body — or a target this window refuses on purpose (`credentialExportEnvAction`; the linked run's gate) — before any
   * dialog or side effect.
   *
   * <p>`code` is the error code the refusal answers with; absent, it is `invalid_request` — a malformed
   * body. A well-formed request this window refuses on purpose (an export into another computer's
   * terminals) names `denied`: a client does not read it as its own mistake, and, unlike a 404, does
   * not read it as "this window does not have the entry" and go looking in the next one.</p>
   *
   * <p>`target` is REQUIRED (E3.S2 security spec §5): a call that forgets the grant does not compile, so "the gate runs before the
   * dialog" is not a thing each call site must remember.</p>
   */
  validate(body: unknown, target: CallTarget): { ok: true } | { ok: false; message: string; code?: ErrorCode };
  /** One line for the first-use consent dialog (e.g. the command about to run). `target` is required for the same reason as `validate`'s. */
  summarize(body: unknown, target: CallTarget): string;
  /**
   * The entry this call ALSO uses, or nothing. The broker asks once per call, in the same synchronous step as `summarize`, and then gives that
   * entry what it gives the grant's entry: a waiting rotated value goes in before the mask table is read, its one-use turn is taken, and a
   * one-use entry is burned after a call that answered 200 (spec §2.5). An action that answers must ask its gate first. OPTIONAL by decision: a
   * required method would make every shipped action state today whether it uses a second entry (spec §2.5).
   */
  uses?(target: CallTarget): UsedEntry | undefined;
  /**
   * Where this call runs when it comes through a Remote Bridge, when that depends on the stored entry (a stored command or script: the server,
   * or this computer; parent §4.6, S4). The broker asks it for the consent dialog's line and hands the answer to the run as
   * `UseActionContext.site`, which checks it again before it starts anything. Absent: the action's site is fixed (`bridgeRunSite`).
   */
  bridgedSite?(target: CallTarget): RunSite | undefined;
  /**
   * The `host:port` this call connects to from the bridge's server, for the consent dialog alone; `undefined` when it cannot be read. The gate
   * asks it only when it is about to show a dialog. It raises no prompt, writes nothing, and its answer reaches neither the agent nor the
   * journal. Absent: the action's connection does not go through the server.
   */
  readonly bridgedTarget?: (target: CallTarget) => Promise<string | undefined>;
  /**
   * Where this call goes and what comes back, for a call that no fixed sentence describes (a cloud storage). It stands in the dialog, off a bridge too, in
   * place of the site's sentence. The run gets what was shown as `UseActionContext.place`, and refuses when it would now say another one.
   */
  place?(body: unknown, target: CallTarget): CallPlace | undefined;
  /** False for a call that does not go through the server: its dialog names no address, and does not say that one could not be read. Absent: every call does. */
  readonly namesTarget?: (target: CallTarget) => boolean;
  /** Describe a finished call for the audit line (e.g. `exit 0`, `opened`). */
  describeOutcome(result: UseActionResult): string;
  /** Perform the action. Called only after validation and consent. */
  run(ctx: UseActionContext, body: unknown): Promise<UseActionResult>;
}

function key(kind: string, action: string): string {
  return `${kind}:${action}`;
}

export class UseActionRegistry {
  private readonly actions = new Map<string, UseAction>();

  /** Register one action. Throws on a duplicate `(kind, action)` — a wiring bug caught at startup, not silently shadowed. */
  register(action: UseAction): void {
    const k = key(action.kind, action.action);
    if (this.actions.has(k)) {
      throw new Error(`Duplicate use-action registration: ${k}`);
    }
    this.actions.set(k, action);
  }

  resolve(kind: string, action: string): UseAction | undefined {
    return this.actions.get(key(kind, action));
  }

  /**
   * Every capability a grant of this kind buys — in registration order.
   *
   * <p>Exists for the consent dialog: consent is per GRANT, so an Allow given for "open a
   * terminal" also authorises every other action of the kind. The dialog must say so in
   * the words of those actions, and only the registry knows what they are.</p>
   */
  actionsFor(kind: string): UseAction[] {
    return [...this.actions.values()].filter((action) => action.kind === kind);
  }
}
