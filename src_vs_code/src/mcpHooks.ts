/* eslint-disable complexity -- moved verbatim out of extension.ts (roadmap A1, 2026-08-28):
   the ceilings are a boundary for NEW code here; each function meets them when it is next touched for a reason of its own. */
import { StorageManager } from './storageManager';
import { CreateAccepted, CreateDecision, CreateReady, McpCreateHooks } from './brokerMcpDoor';
import type { EntityKind } from './types';
import { agentFormValues, planCreate } from './mcpCreate';
import { applyAdditions } from './applyFormSecrets';
import { settleAgentCreate } from './agentCreatePin';
import { SettledPin, applyCreatePin } from './pinOnCreate';
import { writerForNew } from './entryWriter';
import { creatableFolders } from './mcpCreate';
import { chooseTarget } from './mcpCreate';
import { summarizeCreate } from './mcpCreate';
import { McpUseLookup } from './brokerRequests';
import { McpVaultSource, accountOnly, findUsableEntry, preConsentedFor, rememberMcpConsent, remembersFor } from './mcpEntries';
import { ConsentStampStore, ConsentStamps, consentStampsFor } from './mcpConsentPolicy';
import type { BrokerHooks } from './brokerHooks';
import { ImageGrants } from './imageGrants';
import { McpAccess, ladderKey } from './mcpAccess';
import { resolveKind } from './entityKind';
import { CreateRequest } from './mcpCreate';
import { readSecretOptions } from './mcpSecretOptions';
import { DEFAULT_DRAW, generateSecret } from './secretKinds';
import * as vscode from 'vscode';
/**
 * What the broker asks the vault when an agent wants to create an entry.
 *
 * <p>Two questions, deliberately split by the consent prompt between them: <b>where does this
 * go</b> is answered before anybody is asked, so a request that fits nowhere is refused without
 * raising a modal; <b>make it</b> happens only after the answer is yes.</p>
 */
export function mcpCreateHooks(storage: StorageManager, onMade: () => void): McpCreateHooks {
  return {
    choose: (body) => chooseCreateTarget(storage, body),
    settle: (decision, deadline, signal) => settleAgentCreate(storage, decision, deadline, signal),
    make: (decision, body, settled) => makeAgentEntry(storage, onMade, decision, body, settled),
  };
}

/**
 * Make the entry the person allowed — sealed under the folder's PIN when `settle` asked for one.
 *
 * <p>Sealed in memory BEFORE the first write (rule R3 of the entry-PIN plan): the additions go through
 * `entryWriter.writerForNew` — the sealing writer Add uses too since 2026-10-01 — so no value of
 * an agent's entry in a PIN folder ever reaches the keychain in the clear, not even for the moment
 * "write, then protect" would leave it there. `applyCreatePin` then does what it does for Add — the
 * idempotent sweep, the history, and the mark with the first `pinEpoch`, last (R5).</p>
 */
async function makeAgentEntry(
  storage: StorageManager,
  onMade: () => void,
  decision: CreateAccepted,
  body: Record<string, unknown>,
  settled: CreateReady,
): Promise<{ id: string; name: string }> {
  const request = readCreateRequest(body);
  const id = StorageManager.newId();
  const kind = decision.target.kind as EntityKind;
  // The same body `choose` accepted a moment ago, judged again by the same pure rule — so this
  // cannot fail, and a failure here is a bug rather than a refusal the agent should see.
  const plan = planCreate(request, kind);
  if (!plan.ok) {
    throw new Error(plan.message);
  }
  // The secret is drawn and stored BEFORE the node — Rule A (`applyFormSecrets.ts`). This had
  // the node first, and on this path that is worse than elsewhere: the secret may be GENERATED
  // here, so a failure after the node write stranded an entry claiming a password that had never
  // even been created. The agent would have been told the entry exists.
  const secret = request.secret ?? generatedFor(request);
  // By kind, through the form's own additions pass: a database's secret is its connection
  // string and a config's is its body, and neither belongs in the password slot.
  const values = agentFormValues(kind, id, request.name, plan.values, secret);
  const accountId = decision.target.accountId;
  const createPin: SettledPin = settled.sealWith === undefined ? { kind: 'none' } : { kind: 'pin', pin: settled.sealWith };
  await storage.runCreate({
    writeSecrets: () => applyAdditions(writerForNew(storage, accountId, id, createPin), accountId, id, values),
    writeNode: () =>
      storage.addNode(accountId, { id, name: request.name, type: 'entity', parentId: decision.target.entityId, details: values.details }),
    presence: () => storage.nodePresence(accountId, id),
    deferCleanup: () => storage.deferSecretCleanup(accountId, id),
    finishCleanup: () => storage.endSecretCleanup(accountId, id),
    // Every slot this id could have been written to: nothing else references a node that was
    // proven absent, so there is nothing to keep.
    undoSecrets: () => storage.forgetEntitySecrets(accountId, id),
  });
  await applyCreatePin(createPin, storage, accountId, id);
  onMade();
  return { id, name: request.name };
}

/**
 * Where a create request lands.
 *
 * <p>The `target` it answers with is shaped like a use target because that is what the door mints
 * a grant against — and here the "entity" it names is the FOLDER, because there is no entity yet.
 * That is the one place in this product where those two words point at the same field, and it is
 * worth saying out loud rather than leaving to be discovered.</p>
 */
export function chooseCreateTarget(storage: StorageManager, body: Record<string, unknown>): CreateDecision {
  const request = readCreateRequest(body);
  const targets = creatableFolders(
    storage.getAccounts(),
    (accountId) => storage.getNodes(accountId),
    (accountId, id) => storage.getNode(accountId, id),
  );
  const chosen = chooseTarget(targets, request);
  if (!chosen.ok) {
    return { ok: false, code: 'denied', message: chosen.message };
  }
  // The fields, judged against the kind the entry WILL have — the folder's — before anybody is
  // prompted. A host on a terminal entry ends here, with a sentence naming what a terminal takes.
  const plan = planCreate(request, chosen.kind);
  if (!plan.ok) {
    return { ok: false, code: plan.code, message: plan.message, noGenerator: plan.noGenerator };
  }
  // Asked for a kind we do not make: refused here, before anybody is prompted, and recorded as
  // the one outcome the journal's "could not generate" filter counts.
  const drawable = checkGeneratable(request);
  if (drawable !== undefined) {
    return { ok: false, code: 'not_supported', message: drawable, noGenerator: true };
  }
  return {
    ok: true,
    target: {
      accountId: chosen.target.accountId,
      entityId: chosen.target.folderId,
      entityName: chosen.target.folderName,
      kind: chosen.kind,
    },
    summary: summarizeCreate(request, chosen.target, chosen.kind, plan.values),
    withSecret: withSecret(body),
  };
}

function withSecret(body: Record<string, unknown>): boolean {
  return typeof body.secret === 'string' && body.secret.length > 0;
}

/**
 * What an entry id means to the broker's MCP use route.
 *
 * <p>The vault's answer, in the broker's vocabulary. Here rather than in `mcpEntries.ts` because
 * the shapes belong to two different sides of the wall: that module knows about switches and
 * folders, the broker knows about grants, and this line is where one becomes the other.</p>
 */
export function mcpUseLookup(
  // Narrower than `StorageManager`: this reads accounts and nodes and nothing else, which is what
  // lets a test drive it over a plain tree rather than a whole vault.
  storage: Pick<McpVaultSource, 'getAccounts' | 'getNode'>,
  entryId: string,
  action: string,
  stamps?: ConsentStamps,
  now: number = Date.now(),
  // Given by a Remote Bridge's view, from its context: the lookup then searches that account and no other. Absent
  // for the existing doors, which search every account as they always did.
  server?: { accountId: string; serverEntityId: string },
): McpUseLookup {
  const found = findUsableEntry(server === undefined ? storage : accountOnly(storage, server.accountId), entryId, action);
  if (found === undefined) {
    return undefined;
  }
  if (found.kind === 'closed') {
    return { kind: 'closed', entityName: found.node.name, needed: found.needed };
  }
  return {
    kind: 'usable',
    target: {
      accountId: found.accountId,
      entityId: found.node.id,
      entityName: found.node.name,
      kind: resolveKind(found.node.details),
    },
    // The ladder this verdict was reached under, so the side that WRITES a stamp can refuse to
    // record one for a grant that widened while the person was answering.
    rungs: ladderKey(found.access),
    // Without a store there is nothing remembered, so every call asks — which is what a window
    // with no writable storage should do, and what every existing caller of this function gets.
    // Under the bridge's own key when the lookup came through one (E1.4): a stamp given through server A is read here
    // for A and for nobody else.
    preConsented: preConsentedFor(found, stamps, now, server?.serverEntityId),
    // Whether an Allow on this entry will write a stamp — what the dialog's last paragraph says
    // it covers. Read from the same expression `rememberMcpConsent` writes by, and false without a
    // store: a lookup that reads nothing writes nothing, so its dialog must not say otherwise.
    remembers: remembersIn(stamps, found.access),
  };
}

/** Will an Allow be written down? Only with a store to write to, and only under a policy that consults one. */
function remembersIn(stamps: ConsentStamps | undefined, access: McpAccess): boolean {
  return stamps !== undefined && remembersFor(access);
}

/**
 * The two hooks the MCP use route needs, built over ONE store and ONE clock.
 *
 * <p>Both from one factory because they are two halves of a single fact: the side that READS a
 * stamp and the side that WRITES one must mean the same store, and wiring them at two call sites
 * is how a window ends up reading a store nobody writes. Until this is called, `resolveMcpUse` has
 * no store at all — so every call asks and no answer is remembered, which is what a real window did
 * through all of S2.1–S2.3.</p>
 *
 * <p>The clock is a FUNCTION rather than a moment, and evaluated per call: the two hooks run at
 * different times — the write happens after somebody has answered a dialog — so what they share is
 * the clock, not the reading. A test freezes it and both halves answer to the same frozen time.</p>
 */
export function mcpUseHooks(
  storage: Pick<McpVaultSource, 'getAccounts' | 'getNode'>,
  state: ConsentStampStore,
  now: () => number = Date.now,
): Required<Pick<BrokerHooks, 'resolveMcpUse' | 'rememberMcpConsent' | 'imageGrants'>> {
  const stamps = consentStampsFor(state);
  return {
    resolveMcpUse: (entryId, action, server) => mcpUseLookup(storage, entryId, action, stamps, now(), server),
    rememberMcpConsent: (accountId, entityId, rungs, serverEntityId) =>
      rememberMcpConsent(storage, stamps, accountId, entityId, rungs, now(), serverEntityId),
    // This window's own, in memory: the same clock, and ended by the same Forget as the stamps.
    imageGrants: new ImageGrants(now, () => stamps.forgottenAt()),
  };
}

/** Everything from a webview or a broker body is untrusted, and this one crosses two processes. */
export function readCreateRequest(body: Record<string, unknown>): CreateRequest {
  const text = (key: string): string | undefined =>
    typeof body[key] === 'string' && (body[key] as string).length > 0 ? (body[key] as string) : undefined;
  return {
    name: text('name') ?? '',
    kind: text('kind') ?? 'credential',
    secret: text('secret'),
    host: text('host'),
    user: text('user'),
    port: typeof body.port === 'number' && Number.isInteger(body.port) ? body.port : undefined,
    folder: text('folder'),
    secretKind: text('secretKind'),
    ...drawFrom(body),
    ...fieldsFrom(body),
  };
}

/**
 * The kind's own fields, or the reason they could not be read.
 *
 * <p>Carried rather than thrown, for `drawFrom`'s reason: "`fields` must be an object" is a thing
 * an agent can fix and send again. Absent is fine — an older relay never sends it — and the
 * values inside are judged later, against the kind the folder decides.</p>
 */
function fieldsFrom(body: Record<string, unknown>): Pick<CreateRequest, 'fields' | 'fieldsRefusal'> {
  const raw = body.fields;
  if (raw === undefined) {
    return {};
  }
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? { fields: raw as Record<string, unknown> }
    : { fieldsRefusal: '`fields` must be a JSON object of the kind\'s fields — see creds_kind_help.' };
}

/**
 * The generation options, or the reason they were refused.
 *
 * <p>Carried on the request rather than thrown, because a refusal here is an answer an agent can
 * act on — "that length is out of range" is a thing it can retry, and a thrown error is not.</p>
 */
function drawFrom(body: Record<string, unknown>): Pick<CreateRequest, 'draw' | 'optionsRefusal'> {
  const read = readSecretOptions(body);
  return read.ok ? { draw: { password: read.password, passphrase: read.passphrase } } : { optionsRefusal: read.message };
}

/**
 * The secret for a new entry when the agent supplied none.
 *
 * <p>The better half of this level: an agent that does not already hold a value asks for one to
 * be made, and it is made HERE. The value never enters its context, and the entry is usable
 * immediately. A kind we cannot make was already refused at `choose`, so by this point the draw
 * cannot fail.</p>
 */
export function generatedFor(request: CreateRequest): string | undefined {
  if (request.secretKind === undefined) {
    return undefined;
  }
  const drawn = generateSecret(request.secretKind, request.draw ?? DEFAULT_DRAW);
  return drawn.ok ? drawn.value : undefined;
}

/** The id an agent quoted, asked for as text — it is a uuid nobody types from memory. */
export function askForEntryId(): Thenable<string | undefined> {
  return vscode.window.showInputBox({
    title: 'Show entry by id',
    prompt: 'Paste the id an agent gave you',
    placeHolder: '8f3a…',
    ignoreFocusOut: true,
    validateInput: (value) => (value.trim().length === 0 ? 'Paste an id.' : undefined),
  });
}

/**
 * An agent's deletion: to the Trash, and nothing else.
 *
 * <p>Answers whether there was still something to move. An entry deleted between the consent
 * prompt and this call is not an error — the prompt can sit for five minutes — and reporting it
 * as one would have an agent tell somebody a deletion failed when the entry is exactly as gone
 * as they wanted.</p>
 */
export async function moveEntryToTrash(
  storage: StorageManager,
  accountId: string,
  entityId: string,
): Promise<boolean> {
  if (storage.getNode(accountId, entityId) === undefined) {
    return false;
  }
  await storage.moveToTrash(accountId, entityId);
  return true;
}

/** Whether this request asks for a secret we cannot make — the message, or nothing. */
export function checkGeneratable(request: CreateRequest): string | undefined {
  if (request.optionsRefusal !== undefined) {
    return request.optionsRefusal;
  }
  if (request.secret !== undefined || request.secretKind === undefined) {
    return undefined;
  }
  const drawn = generateSecret(request.secretKind, request.draw ?? DEFAULT_DRAW);
  return drawn.ok ? undefined : drawn.message;
}
