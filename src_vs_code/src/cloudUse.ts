import type { AgentUseDeps } from './agentUseActions';
import { BRIDGE_USE_REFUSED } from './bridgeScope';
import { storedConnectionOf } from './bridgedDbQuery';
import { errorBody, statusForErrorCode } from './brokerProtocol';
import type { CloudAsk, CloudClient, CloudCommand, CloudEnd } from './cloudClient';
import { CloudRoadError } from './cloudRoad';
import { ALL, CLOUD_NAMES, type CloudEngine, type CloudRead, type CloudStore, SCOPE_WORDS, cloudEngineOf, cloudHost, cloudSite, isSameScope, isScopeName, readCloudStore } from './cloudStore';
import type { CloudRefusal } from './cloudWords';
import { DbLinkError } from './dbLink';
import { inOneSlot } from './dbRoadCall';
import type { EntityMetadata } from './types';
import { type CallPlace, type CallTarget, type UseActionContext, type UseActionResult, launchGuards } from './useActions';

/**
 * An agent's command for a cloud storage (issue #519, step 4): read before the person is asked, and run from this computer, straight to the provider. Pure of `vscode`.
 *
 * <p>It needs no Remote Bridge and no tunnel, so none of their rules (the system, the certificate of the person's own server) is asked here.</p>
 */

export interface CloudServices {
  /** The types that this version can ask. */
  readonly clients: Partial<Readonly<Record<CloudEngine, CloudClient>>>;
  /** The sending for one call, which ends with the signals. */
  ask(signals: readonly AbortSignal[]): CloudAsk;
}

/** A window without the services serves no type, and sends nothing. */
const NOT_WIRED: CloudServices = { clients: {}, ask: () => () => Promise.reject(new Error('This window has no cloud storage.')) };

export type CloudUseDeps = Pick<AgentUseDeps, 'storage' | 'signal' | 'acquireExecSlot' | 'note'> & { readonly cloud?: CloudServices };

const fail = (code: 'not_supported' | 'no_credential' | 'denied', message: string): UseActionResult => ({ status: statusForErrorCode(code), body: errorBody(code, message) });

const queryOf = (body: unknown): string => String((body as { query?: unknown }).query ?? '');

/** The name stands in the question to the person, so nothing but a name may: a command can hold line ends and quotes, written as in JSON. */
const isNamed = (engine: CloudEngine, command: CloudCommand | CloudRefusal): boolean => 'refusal' in command || command.scope === undefined || isScopeName(engine, command.scope);

function commandOf(deps: CloudUseDeps, engine: CloudEngine, query: string): CloudCommand | CloudRefusal {
  const client = (deps.cloud ?? NOT_WIRED).clients[engine];
  const command = client === undefined ? { refusal: `This version of CredsForDevs cannot ask ${CLOUD_NAMES[engine]} yet.` } : client.parse(query);
  return isNamed(engine, command) ? command : { refusal: `The name of the ${SCOPE_WORDS[engine]} is not one that ${CLOUD_NAMES[engine]} allows.` };
}

/** The type and the command of a call; nothing for an entry that is no cloud storage. */
function askedOf(deps: CloudUseDeps, body: unknown, target: Pick<CallTarget, 'accountId' | 'entityId'>): { readonly details: EntityMetadata; readonly engine: CloudEngine; readonly command: CloudCommand | CloudRefusal } | undefined {
  const details = deps.storage.getNode(target.accountId, target.entityId)?.details;
  const engine = details && cloudEngineOf(details);
  return engine && { details, engine, command: commandOf(deps, engine, queryOf(body)) };
}

/** Why a command is refused before anybody is asked; `undefined` for one on the list, and for an entry that is no cloud storage. */
export function cloudRefusal(deps: CloudUseDeps, body: unknown, target: CallTarget): string | undefined {
  const asked = askedOf(deps, body, target);
  return asked !== undefined && 'refusal' in asked.command ? asked.command.refusal : undefined;
}

const GIVES: Readonly<Record<CloudCommand['gives'], string>> = {
  names: 'The agent gets the names, sizes and times of what is there.',
  details: 'The agent gets the size, type, time and fingerprint (ETag) of the file.',
  content: 'The agent gets the content of the file, with every secret that stands in it.',
};
const IN_TABLES: typeof GIVES = { ...GIVES, names: 'The agent gets the names of the tables.', content: 'The agent gets the rows, with every secret that stands in them.' };

/** The place of a call in the question to the person: where the request goes and what comes back. `undefined` for an entry that is no cloud storage. */
export function cloudPlace(deps: CloudUseDeps, body: unknown, target: Pick<CallTarget, 'accountId' | 'entityId'>): CallPlace | undefined {
  const asked = askedOf(deps, body, target);
  return asked === undefined || 'refusal' in asked.command ? undefined : placeOf(asked.engine, asked.command, asked.details.cloudSite);
}

/** With the account, so that a change of it while the question stands is another sentence. */
function placeOf(engine: CloudEngine, { scope, gives }: CloudCommand, site = 'an address that was not saved'): CallPlace {
  const where = scope === undefined ? '' : `, ${SCOPE_WORDS[engine]} "${scope}"`;
  const got = engine === 'azuretables' ? IN_TABLES[gives] : GIVES[gives];
  return { verb: 'read from', says: `The request goes from this computer straight to ${CLOUD_NAMES[engine]} (${site})${where}. ${got} It does not get the key.` };
}

/** The entry was edited while its question stood: the person allowed the place they read there, and no other. */
export const PLACE_CHANGED = 'The entry was changed while its question was open. Ask again.';

/** A fault of the entry itself: a Remote Bridge is told only that it cannot be used, and the person's journal says why. */
function brokenEntry(deps: CloudUseDeps, ctx: UseActionContext, sentence: string): UseActionResult {
  if (ctx.bridge === undefined) {
    return fail('no_credential', `"${ctx.entityName}": ${sentence}`);
  }
  deps.note(`${ctx.entityName}: ${sentence} (a Remote Bridge was told only that it could not be used)`);
  return fail('not_supported', BRIDGE_USE_REFUSED(ctx.entityName));
}

/** The secret is saved first and the rest of the entry after it. What the person read is the rest, so a half-saved entry is not used. */
const SAVED_IN_PART = 'The entry was not saved as a whole: its key and the address beside it do not belong together. Open it in the form and save it again.';

const isWhole = (store: CloudStore, { cloudSite: site, cloudScope: scope }: EntityMetadata): boolean => site === cloudSite(store) && scope === store.scope;

/** The bound of the entry. An agent on this computer that is told it can ask for the right one. */
function outOfScope({ engine, scope }: CloudStore, command: CloudCommand): string | undefined {
  const isInside = scope === ALL || (command.scope !== undefined && isSameScope(engine, scope, command.scope));
  return isInside ? undefined : `This entry is only for the ${SCOPE_WORDS[engine]} "${scope}".`;
}

/** The host stands in the question, so a client that asks another one has a fault: nothing is sent. */
const onlyTo = (own: string, ask: CloudAsk): CloudAsk => (host, request) => (host === own ? ask(host, request) : Promise.reject(new Error('A cloud storage client asked another host than that of its entry.')));

/** A command held to its entry: to the one bucket, and to the one host. The check of CI against real servers asks through this too. */
export function boundCommand(store: CloudStore, command: CloudCommand): CloudRefusal | { send(ask: CloudAsk): Promise<CloudEnd> } {
  const refusal = outOfScope(store, command);
  return refusal === undefined ? { send: (ask) => command.run({ store, ask: onlyTo(cloudHost(store), ask), now: () => new Date() }) } : { refusal };
}

/** `undefined` for an error of our own and for a call whose client or window has gone: the broker writes those down itself. */
function sentenceOf(error: unknown): string | undefined {
  if (error instanceof CloudRoadError) {
    return error.reason === 'aborted' ? undefined : error.message;
  }
  return error instanceof DbLinkError ? 'The answer of the storage could not be read.' : undefined;
}

const isTimeout = (error: unknown): boolean => error instanceof CloudRoadError && error.reason === 'timeout';

async function ended(work: Promise<CloudEnd>): Promise<CloudEnd & { readonly timedOut: boolean }> {
  try {
    return { ...(await work), timedOut: false };
  } catch (error) {
    const stderr = sentenceOf(error);
    if (stderr === undefined) {
      throw error;
    }
    return { exitCode: 1, stdout: '', stderr, timedOut: isTimeout(error) };
  }
}

async function run(deps: CloudUseDeps, ctx: UseActionContext, send: (ask: CloudAsk) => Promise<CloudEnd>): Promise<UseActionResult> {
  const started = Date.now();
  const { signal } = launchGuards(deps.signal, ctx);
  const ask = (deps.cloud ?? NOT_WIRED).ask(signal);
  const end = await ended(send(ask));
  return { status: 200, body: { ...end, stdoutTruncated: false, stderrTruncated: false, durationMs: Date.now() - started } };
}

/** The command of a call that the person allowed, with the entry read anew. */
export async function runCloudQuery(deps: CloudUseDeps, ctx: UseActionContext, entity: EntityMetadata, engine: CloudEngine, body: unknown): Promise<UseActionResult> {
  const command = commandOf(deps, engine, queryOf(body));
  if ('refusal' in command) {
    return fail('not_supported', command.refusal);
  }
  const stored = await storedConnectionOf(deps, ctx, entity);
  return typeof stored === 'string' ? withStore(deps, ctx, wholeStore(engine, stored, entity), command) : stored;
}

function wholeStore(engine: CloudEngine, stored: string, entity: EntityMetadata): CloudRead {
  const read = readCloudStore(engine, stored, entity.cloudScope);
  return read.ok && !isWhole(read.store, entity) ? { ok: false, sentence: SAVED_IN_PART } : read;
}

/** Through a Remote Bridge the listing does not name the bound, so neither does this. */
function refusedScope(deps: CloudUseDeps, ctx: UseActionContext, store: CloudStore, refusal: string): UseActionResult {
  if (ctx.bridge === undefined) {
    return fail('not_supported', refusal);
  }
  deps.note(`${ctx.entityName}: ${refusal} (a Remote Bridge was not told the name)`);
  return fail('not_supported', `This entry is only for one ${SCOPE_WORDS[store.engine]}, and the command is not about that one.`);
}

function withStore(deps: CloudUseDeps, ctx: UseActionContext, read: CloudRead, command: CloudCommand): UseActionResult | Promise<UseActionResult> {
  if (!read.ok) {
    return brokenEntry(deps, ctx, read.sentence);
  }
  const bound = boundCommand(read.store, command);
  return 'refusal' in bound ? refusedScope(deps, ctx, read.store, bound.refusal) : inOneSlot(deps, () => run(deps, ctx, bound.send));
}
