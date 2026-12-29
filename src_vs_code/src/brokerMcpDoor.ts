import * as http from 'node:http';
import { CallerLabel, callerFrom } from './brokerCaller';
import { ErrorCode } from './brokerProtocol';
import { McpUseLookup, McpUseTarget, UseRead, consentRefusal, readMcpUse, readNamedBody } from './brokerRequests';
import type { ImageGrants } from './imageGrants';
import { NO_GENERATOR_OUTCOME } from './secretKinds';
import type { Slot } from './aliasThrottle';
import type { CallTarget } from './useActions';
import type { AuditDoor } from './agentAuditLog';
import { CONSENT_TIMEOUT_MS } from './agentConsent';

/**
 * The MCP door: what happens between an agent's request and the machinery behind it.
 *
 * <p>Out of `credsAgentServer.ts` because that file sits at its 800-line ceiling and this is a
 * real seam rather than an arbitrary one — everything here is <i>the door</i>, and everything it
 * calls is <i>the broker</i>. Both handlers below read the same body shape, ask the same gate,
 * take the same throttle slot, mint the same kind of grant and write the same audit line; the
 * only difference is what happens once consent is in hand.</p>
 *
 * <p><b>Nothing here decides a permission.</b> The switch is resolved by the vault, the consent
 * is asked by the window, and the deletion is performed by whatever owns storage. This is the
 * order those things happen in, which is the part that must not be got wrong twice.</p>
 */

/** What the broker gives this door. Narrow on purpose: it can be stubbed in a test. */
export interface BrokerDoor {
  /** Answer a refusal, and record it against the grant when there is one. */
  refuse(
    res: http.ServerResponse,
    code: ErrorCode,
    message: string,
    grant?: Grantish,
    action?: string,
    detail?: string,
    caller?: CallerLabel,
  ): void;
  /**
   * Whether this unauthenticated call may make the window ask a human. Answers its own refusal.
   *
   * <p>`prompts` is REQUIRED — `true` must be written, never omitted — so a door added next year is
   * a compile error until it says whether it raises a modal, the doctrine `caller` established
   * below. The budget counts MODALS, not calls: a call that raises none takes no slot, because
   * spending one refuses a later call for a dialog nobody was ever going to see.</p>
   *
   * <p>`undefined` is a refusal, already answered. Anything else is the {@link Slot} this call
   * holds, released in a `finally` so a failed prompt does not close the route. The slot is handed
   * BACK rather than named again, because a route that says `prompts` twice can say it differently
   * the second time — and a slot released on the wrong ceiling frees another call's.</p>
   */
  admit(res: http.ServerResponse, prompts: boolean, followUp?: boolean): Slot | undefined;
  /**
   * Whether this action may put a prompt of its own on screen after its Allow, for THIS target (`asksAfter`): read before admission, so a
   * quiet call that may prompt again takes the place for its length (D.3). The flag of `exec` is a function of the target.
   */
  asksAfter(kind: string, action: string, target: CallTarget): boolean;
  /**
   * This entry's policy has already answered: settle the grant so no modal is raised.
   *
   * <p>Use calls only, and only where the vault said so. It is not an override — a grant the person
   * DENIED stays denied, because the tombstone is checked before this can matter.</p>
   */
  preConsent(grant: Grantish): void;
  /** `quiet` is the bridge's switch as the lookup read it (E1.4): a grant is snapshotted from the scope its own lookup used, never from a second read. */
  mint(target: McpUseTarget, quiet?: boolean): Grantish;
  describe(grant: Grantish): string;
  note(entry: {
    grant: string;
    entityName: string;
    action: string;
    outcome: string;
    detail?: string;
    /**
     * Which door the line came in by.
     *
     * <p>The MCP journal filters on it, and the one line it most needs to show is the one a call
     * that raised no dialog writes — "which calls ran with nobody being asked" is unanswerable
     * without it.</p>
     *
     * <p><b>The rule: a handler that writes the line that ENDS its request gives the mark</b> — the
     * delete, the create (and its `no generator` refusal) and the folder change. The page shows a
     * line with the mark as one row, so a request that ran is one row, not three. The line that
     * says a grant was minted does not give it, and neither does a consent line: they begin or
     * interrupt the request and would make it two or three rows. One line that ends a request has
     * no mark either: the line of a handler that threw (`request → failed`, `brokerRequests.ts`),
     * which names the route and not a door.</p>
     */
    via?: AuditDoor;
    /** Who the body said was calling — on the line so a person can match it to a session. */
    caller?: CallerLabel;
  }): void;
  perform(
    res: http.ServerResponse,
    grant: Grantish,
    action: string,
    body: Record<string, unknown>,
    caller: CallerLabel | undefined,
    /** The ladder the lookup resolved, so a remembered consent names the grant that was shown. */
    rungs?: string,
    /** Whether the entry's policy will remember an Allow — what the dialog says the Allow covers. */
    remembers?: boolean,
  ): Promise<void>;
  /**
   * Ask the human. `caller` is REQUIRED — `undefined` must be written, never omitted — so that a
   * door added next year is a compile error until it says who is asking. The label authorises
   * nothing; the modal says so in its own sentence.
   */
  consent(
    grant: Grantish,
    action: string,
    verb: string,
    summary: string,
    caller: CallerLabel | undefined,
    /** The call may show a prompt of its own after an Allow (create's PIN box): the dialog place is kept until the call ends. */
    followUp?: boolean,
  ): Promise<ConsentOutcome>;
  respond(res: http.ServerResponse, status: number, body: unknown): void;
  /**
   * This request's life: it fires when the client hung up before it was answered (`requestLife.ts`).
   *
   * <p>On the door because the door is built per request — `consent` and `perform` above hand it to the
   * broker, and the handlers below read it immediately before every side effect, so a request whose
   * client is gone can authorise nothing (`PLAN_wsl_bridge_outlives_its_client.md` §5.7).</p>
   */
  readonly signal: AbortSignal;
  /**
   * Record that this request was dropped because its client left — one `ABANDONED` line, and no
   * answer, because there is nobody to answer. `stage` says where on the path it was dropped.
   */
  abandon(grant: Grantish, action: string, stage: string, caller: CallerLabel | undefined): void;
}

/** Whatever the broker calls a grant. This module only ever passes it back. */
export type Grantish = object;

/**
 * The door, typed.
 *
 * <p>It does nothing at run time, and that is the point: the broker builds this object out of
 * its own bound methods, and naming the type at the point of construction is what makes a
 * missing piece a compile error there rather than an `undefined is not a function` here.</p>
 */
export function mcpDoor(parts: BrokerDoor): BrokerDoor {
  return parts;
}

/**
 * How a consent step ended. `abandoned` is the request's own client leaving before it was answered —
 * not a refusal by anybody, and never answered on the wire: there is nobody left to answer. `timeout` is the
 * CALL's wait running out (`CONSENT_TIMEOUT_MS`): the dialog stands and keeps the place. `dismissed` is the dialog
 * resolving with neither button (Escape, or VS Code closing it): a person's act, so the place is freed.
 */
export type ConsentOutcome = 'allowed' | 'denied' | 'timeout' | 'dismissed' | 'abandoned';

/** Where on the path a request is dropped when its client leaves while it is being asked. */
export const DURING_CONSENT = 'while consent was being asked';

/**
 * A consent that was not given: refused in the door's shape — or, when the client left, recorded as
 * abandoned and answered to nobody.
 */
export function consentNotGiven(
  door: BrokerDoor,
  res: http.ServerResponse,
  consent: Exclude<ConsentOutcome, 'allowed'>,
  where: { grant: Grantish; action: string; summary: string; caller: CallerLabel | undefined },
  message: string,
): void {
  if (consent === 'abandoned') {
    door.abandon(where.grant, where.action, DURING_CONSENT, where.caller);
    return;
  }
  // `create`, `delete` and the folder verbs are admitted on the place (`admit(res, true)`), so a timeout hears the place clause.
  const refusal = consentRefusal(consent, message, true);
  door.refuse(res, refusal.code, refusal.message, where.grant, where.action, where.summary, where.caller);
}

/**
 * Whether this request's client has gone — recorded as abandoned when it has.
 *
 * <p>Called in the same synchronous step as the side effect it guards, with no await between the two:
 * a check followed by an await would leave exactly the window this exists to close.</p>
 */
export function clientGone(
  door: BrokerDoor,
  grant: Grantish,
  action: string,
  stage: string,
  caller: CallerLabel | undefined,
): boolean {
  if (!door.signal.aborted) {
    return false;
  }
  door.abandon(grant, action, stage, caller);
  return true;
}

/** Read the body of the request, in the shape both MCP routes share. */
export type ReadBody = (req: http.IncomingMessage) => Promise<string>;

/** Resolve an entry id for one action, and say whether it may. */
export type ResolveUse = (entryId: string, action: string) => McpUseLookup;

/**
 * An agent using an entry it can see.
 *
 * <p>The same shape as an alias call and deliberately so — throttle, mint, consent, perform,
 * mask, audit, burn — with one gate in front of it: that entry's own switch for THIS action.
 * The switch says "you may ask"; the modal is still what says yes.</p>
 */
export async function handleMcpUse(
  door: BrokerDoor,
  readBody: ReadBody,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  action: string,
  resolve: ResolveUse | undefined,
  images?: ImageGrants,
): Promise<void> {
  const read = await readMcpUse(readBody, req, resolve, action);
  if (!read.ok) {
    door.refuse(res, read.code, read.message);
    return;
  }
  // Decided at the LOOKUP, by the one side that holds both halves — this entry's synced policy and
  // this machine's own record of the dialogs answered on it. Read BEFORE the throttle, because the
  // throttle is a budget of modals: five quiet calls used to refuse the sixth for a dialog nobody
  // was ever going to see.
  // An image that "Allow images for this session" covers raises none either; a policy that is already quiet spends no use of that grant.
  const quiet = read.preConsented ? POLICY_ANSWERED : imageAnswered(images, action, read);
  const prompts = quiet === undefined;
  // The same throttle as the alias route, and for the same reason: everything below this line
  // can make the window ask a human, and the rate of prompts is what stops a local process
  // turning that into an attack on the person's patience.
  const slot = door.admit(res, prompts, door.asksAfter(read.target.kind, action, read.target));
  if (slot === undefined) {
    return;
  }
  // Everything after `admit` is inside the `try`: a throw from a journal append must still give the place back (Amendment 3, C.7).
  try {
    const caller = callerFrom(read.body);
    const grant = minted(door, read.target, 'mcp', caller, read.quiet);
    quietly(door, grant, read.target, caller, quiet);
    await door.perform(res, grant, action, read.body, caller, read.rungs, read.remembers);
  } finally {
    slot.release();
  }
}

/** Who answered for a call that raises no modal, in the journal's words. */
const POLICY_ANSWERED = "this entry's consent policy";
const IMAGES_ANSWERED = 'images allowed for this session';

function imageAnswered(images: ImageGrants | undefined, action: string, read: Extract<UseRead, { ok: true }>): string | undefined {
  return images?.take(action, read.target, read.body, read.rungs) === true ? IMAGES_ANSWERED : undefined;
}

/**
 * No modal is due: settle the grant, and say so out loud.
 *
 * <p>A no-op when one IS due, so the route above reads as one sequence — and only that route can
 * reach it, which is what keeps `handleMcpDelete` and `handleMcpCreate` asking whatever any policy
 * says. The line carries `via: 'mcp'` because the call's own audit line cannot show the one thing a
 * person most wants to filter for: which calls ran without anybody being asked.</p>
 */
function quietly(
  door: BrokerDoor,
  grant: Grantish,
  target: McpUseTarget,
  caller: CallerLabel | undefined,
  answeredBy: string | undefined,
): void {
  if (answeredBy === undefined) {
    return;
  }
  door.preConsent(grant);
  door.note({
    grant: door.describe(grant),
    entityName: target.entityName,
    action: 'consent',
    outcome: 'allowed without a prompt',
    detail: `${target.entityName} · ${answeredBy}`,
    via: 'mcp',
    caller,
  });
}

/**
 * An agent deleting an entry — to the Trash, always, with no way to say otherwise.
 *
 * <p>Its own route rather than another verb under `/v1/mcp/use/`, because it is not a use of a
 * credential: nothing is connected to, nothing is run, and no secret is touched. What it needs
 * is the same gate and the same prompt, which is why it lives beside the other one.</p>
 *
 * <p><b>The Trash is not an option here, it is the whole permission.</b> A human deleting gets a
 * choice between the Trash and permanently; an agent gets one destination. That is what made
 * "agents may delete" grantable at all — the objection was that deletion has no undo, and it
 * travels by sync to every machine carrying the version history with it.</p>
 */
export async function handleMcpDelete(
  door: BrokerDoor,
  readBody: ReadBody,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  resolve: ResolveUse | undefined,
  remove: ((accountId: string, entityId: string) => Promise<boolean>) | undefined,
): Promise<void> {
  const read = await readMcpUse(readBody, req, resolve, 'delete');
  if (!read.ok) {
    door.refuse(res, read.code, read.message);
    return;
  }
  if (remove === undefined) {
    door.refuse(res, 'not_supported', 'This window cannot move entries to the Trash.');
    return;
  }
  const slot = door.admit(res, true);
  if (slot === undefined) {
    return;
  }
  try {
    await confirmAndDelete(door, res, read.target, remove, callerFrom(read.body));
  } finally {
    slot.release();
  }
}

/**
 * Ask, then move.
 *
 * <p>The prompt names the entry and says where it goes, because "delete" and "move to the Trash"
 * are different promises and the person is approving the second one.</p>
 */
async function confirmAndDelete(
  door: BrokerDoor,
  res: http.ServerResponse,
  target: McpUseTarget,
  remove: (accountId: string, entityId: string) => Promise<boolean>,
  caller: CallerLabel | undefined,
): Promise<void> {
  const grant = minted(door, target, 'mcp-delete', caller);
  const consent = await door.consent(grant, 'delete', 'move to the Trash', target.entityName, caller);
  if (consent !== 'allowed') {
    consentNotGiven(door, res, consent, { grant, action: 'delete', summary: target.entityName, caller }, 'The human did not allow this deletion.');
    return;
  }
  if (clientGone(door, grant, 'delete', 'before the move to the Trash', caller)) {
    return;
  }
  const moved = await remove(target.accountId, target.entityId);
  door.note({
    grant: door.describe(grant),
    entityName: target.entityName,
    action: 'delete',
    outcome: moved ? 'moved to Trash' : 'gone already',
    detail: target.entityName,
    via: 'mcp',
    caller,
  });
  door.respond(res, 200, { deleted: moved, entity: target.entityName, restorable: true });
}

/** Mint, and write the line that says a call began — and who the body says began it. */
function minted(door: BrokerDoor, target: McpUseTarget, what: string, caller: CallerLabel | undefined, quiet?: boolean): Grantish {
  const grant = door.mint(target, quiet);
  door.note({
    grant: door.describe(grant),
    entityName: target.entityName,
    action: what,
    outcome: 'minted',
    detail: `${target.entityName} · ${target.kind}`,
    caller,
  });
  return grant;
}

/**
 * An agent creating an entry.
 *
 * <p>The only MCP call with no entry id in it, so the gate is a different one: the folders a
 * person opened to creation. Everything else is the shape the other two keep — throttle, mint,
 * prompt, act, audit — because a person approving this is approving the same kind of thing.</p>
 *
 * <p><b>The grant is minted against the FOLDER.</b> There is no entity to name yet, and the grant
 * exists here only to key the consent bookkeeping and label the audit line; it is used once and
 * handed to nobody.</p>
 */
export async function handleMcpCreate(
  door: BrokerDoor,
  readBody: ReadBody,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  create: McpCreateHooks | undefined,
): Promise<void> {
  const read = await readNamedBody(readBody, req, 'name', 'a "name" for the new entry');
  if (!read.ok) {
    door.refuse(res, read.code, read.message);
    return;
  }
  const chosen = decide(create, read.body);
  const caller = callerFrom(read.body);
  if (!chosen.ok) {
    refuseCreation(door, res, chosen, String(read.body.name), caller);
    return;
  }
  const slot = door.admit(res, true);
  if (slot === undefined) {
    return;
  }
  try {
    await confirmAndCreate(door, res, chosen, create as McpCreateHooks, read.body, caller);
  } finally {
    slot.release();
  }
}

/**
 * A refused creation — and the one kind of refusal the journal counts by name.
 *
 * <p>"We cannot make that kind of secret" is not a rejection of the request; it is a map of where
 * the generators stop, and where an agent's next move is to make the value itself. It is written
 * to the audit even though nothing was performed, because a refusal nobody records is a gap
 * nobody can see the shape of.</p>
 */
function refuseCreation(
  door: BrokerDoor,
  res: http.ServerResponse,
  refusal: { code: ErrorCode; message: string; noGenerator?: boolean },
  name: string,
  caller: CallerLabel | undefined,
): void {
  door.refuse(res, refusal.code, refusal.message);
  if (refusal.noGenerator === true) {
    door.note({
      grant: '—',
      entityName: name,
      action: 'create',
      outcome: NO_GENERATOR_OUTCOME,
      detail: refusal.message,
      via: 'mcp',
      caller,
    });
  }
}

/** A window with no vault behind it refuses in the same shape as a request that fits nowhere. */
function decide(create: McpCreateHooks | undefined, body: Record<string, unknown>): CreateDecision {
  return create === undefined
    ? { ok: false, code: 'not_supported', message: 'This window cannot create entries.' }
    : create.choose(body);
}

/** What the vault must answer for a create call: where it goes, and how to put it there. */
export interface McpCreateHooks {
  /** Which open folder this request lands in, or why none does. */
  choose(body: Record<string, unknown>): CreateDecision;
  /**
   * After the person allowed it and before anything is written: what the creation still needs from
   * them. Today that is the folder's PIN, when the folder asks for one on new entries (agent-create
   * plan, D-B) — asked inside this consent step and answered by `deadline` (epoch ms), the step's own
   * timeout, so the agent's call never waits longer than the step promised.
   */
  settle(
    decision: CreateAccepted,
    deadline: number,
    /**
     * The request's life. A client that leaves while the PIN box is open closes the box with it — the
     * box would otherwise go on taking a PIN, and counting wrong ones, for a request nobody waits for.
     */
    signal: AbortSignal,
  ): Promise<CreateSettled>;
  /** Make it, sealed under `settled.sealWith` when there is one. Answers the new entry's id and name. */
  make(
    decision: CreateAccepted,
    body: Record<string, unknown>,
    settled: CreateReady,
  ): Promise<{ id: string; name: string }>;
}

/** Settled: go ahead — under a PIN when the folder asked for one. Carried to `make`, never logged. */
export interface CreateReady {
  ok: true;
  sealWith?: string;
}

/** Whether the creation may be written, or the sentence the agent is answered with instead. */
export type CreateSettled = CreateReady | { ok: false; code: ErrorCode; message: string };

export type CreateDecision =
  | CreateAccepted
  // `noGenerator` marks the one refusal the journal counts by name: a kind of secret this
  // extension does not make, which is where an agent is tempted to make it instead.
  | { ok: false; code: ErrorCode; message: string; noGenerator?: boolean };

export interface CreateAccepted {
  ok: true;
  target: McpUseTarget;
  /** One line for the prompt: the entry, its kind, and the folder it is going into. */
  summary: string;
  /** Whether the request carried a secret — the journal counts these. */
  withSecret: boolean;
}

async function confirmAndCreate(
  door: BrokerDoor,
  res: http.ServerResponse,
  decision: CreateAccepted,
  create: McpCreateHooks,
  body: Record<string, unknown>,
  caller: CallerLabel | undefined,
): Promise<void> {
  const grant = minted(door, decision.target, 'mcp-create', caller);
  // The consent step's deadline, taken before the modal: the PIN a folder asks for is part of the step.
  const deadline = Date.now() + CONSENT_TIMEOUT_MS;
  const consent = await door.consent(grant, 'create', 'create an entry in', decision.summary, caller, true);
  if (consent !== 'allowed') {
    consentNotGiven(door, res, consent, { grant, action: 'create', summary: decision.summary, caller }, 'The human did not allow this.');
    return;
  }
  const settled = await create.settle(decision, deadline, door.signal);
  // Checked before the PIN step's own answer: a refusal written to a client that has gone is still a
  // line, and the line this request is owed is that it was abandoned.
  if (clientGone(door, grant, 'create', 'during the folder PIN step', caller)) {
    return;
  }
  await madeIfSettled(door, res, { grant, decision, create, body, caller }, settled);
}

/** The settled create: refused in the door's shape, or made, journalled and answered. */
async function madeIfSettled(
  door: BrokerDoor,
  res: http.ServerResponse,
  call: { grant: Grantish; decision: CreateAccepted; create: McpCreateHooks; body: Record<string, unknown>; caller: CallerLabel | undefined },
  settled: CreateSettled,
): Promise<void> {
  const { grant, decision, create, body, caller } = call;
  if (!settled.ok) {
    door.refuse(res, settled.code, settled.message, grant, 'create', decision.summary, caller);
    return;
  }
  const made = await create.make(decision, body, settled);
  door.note({
    grant: door.describe(grant),
    entityName: made.name,
    action: 'create',
    // The journal's second filter reads this word. A secret that arrived from an agent passed
    // through its context, and counting those is the price of this level said out loud.
    outcome: decision.withSecret ? 'created with agent secret' : 'created',
    detail: decision.summary,
    via: 'mcp',
    caller,
  });
  door.respond(res, 200, { created: true, id: made.id, name: made.name });
}
