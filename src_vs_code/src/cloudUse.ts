import type { AgentUseDeps } from './agentUseActions';
import { BRIDGE_USE_REFUSED } from './bridgeScope';
import { storedConnectionOf } from './bridgedDbQuery';
import { errorBody, statusForErrorCode } from './brokerProtocol';
import type { CloudAsk, CloudClient, CloudCommand, CloudEnd } from './cloudClient';
import { CloudRoadError } from './cloudRoad';
import { ALL, CLOUD_NAMES, type CloudEngine, type CloudStore, SCOPE_WORDS, cloudEngineOf, isSameScope, readCloudStore } from './cloudStore';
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

/** The entry's type when it is a cloud storage. */
function engineAt(deps: CloudUseDeps, { accountId, entityId }: Pick<CallTarget, 'accountId' | 'entityId'>): CloudEngine | undefined {
  const details = deps.storage.getNode(accountId, entityId)?.details;
  return details && cloudEngineOf(details);
}

const queryOf = (body: unknown): string => String((body as { query?: unknown }).query ?? '');

function commandOf(deps: CloudUseDeps, engine: CloudEngine, query: string): CloudCommand | CloudRefusal {
  const client = (deps.cloud ?? NOT_WIRED).clients[engine];
  return client === undefined ? { refusal: `This version of CredsForDevs cannot ask ${CLOUD_NAMES[engine]} yet.` } : client.parse(query);
}

/** The type and the command of a call; nothing for an entry that is no cloud storage. */
function askedOf(deps: CloudUseDeps, body: unknown, target: Pick<CallTarget, 'accountId' | 'entityId'>): { readonly engine: CloudEngine; readonly command: CloudCommand | CloudRefusal } | undefined {
  const engine = engineAt(deps, target);
  return engine && { engine, command: commandOf(deps, engine, queryOf(body)) };
}

/** Why a command is refused before anybody is asked; `undefined` for one on the list, and for an entry that is no cloud storage. */
export function cloudRefusal(deps: CloudUseDeps, body: unknown, target: CallTarget): string | undefined {
  const asked = askedOf(deps, body, target);
  return asked !== undefined && 'refusal' in asked.command ? asked.command.refusal : undefined;
}

const GIVES: Readonly<Record<CloudCommand['gives'], string>> = {
  names: 'The agent gets the names of what is there.',
  details: 'The agent gets the size, type and time of the file.',
  content: 'The agent gets the content of the file, with every secret that stands in it.',
};
const ROWS = 'The agent gets the rows, with every secret that stands in them.';

/** The place of a call in the question to the person: where the request goes and what comes back. `undefined` for an entry that is no cloud storage. */
export function cloudPlace(deps: CloudUseDeps, body: unknown, target: Pick<CallTarget, 'accountId' | 'entityId'>): CallPlace | undefined {
  const asked = askedOf(deps, body, target);
  return asked === undefined || 'refusal' in asked.command ? undefined : placeOf(asked.engine, asked.command);
}

function placeOf(engine: CloudEngine, { scope, gives }: CloudCommand): CallPlace {
  const where = scope === undefined ? '' : `, ${SCOPE_WORDS[engine]} "${scope}"`;
  const got = gives === 'content' && engine === 'azuretables' ? ROWS : GIVES[gives];
  return { verb: 'read from', says: `The request goes from this computer straight to ${CLOUD_NAMES[engine]}${where}. ${got} It does not get the key.` };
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

/** The bound of the entry. Its name is no secret, and an agent that is told it can ask for the right one. */
function outOfScope({ engine, scope }: CloudStore, command: CloudCommand): string | undefined {
  const isInside = scope === ALL || (command.scope !== undefined && isSameScope(engine, scope, command.scope));
  return isInside ? undefined : `This entry is only for the ${SCOPE_WORDS[engine]} "${scope}".`;
}

/** `undefined` for an error of our own and for a call whose client or window has gone: the broker writes those down itself. */
function sentenceOf(error: unknown): string | undefined {
  if (error instanceof CloudRoadError) {
    return error.reason === 'aborted' ? undefined : error.message;
  }
  return error instanceof DbLinkError ? 'The answer of the storage could not be read.' : undefined;
}

async function ended(work: Promise<CloudEnd>): Promise<CloudEnd> {
  try {
    return await work;
  } catch (error) {
    const stderr = sentenceOf(error);
    if (stderr === undefined) {
      throw error;
    }
    return { exitCode: 1, stdout: '', stderr };
  }
}

async function run(deps: CloudUseDeps, ctx: UseActionContext, store: CloudStore, command: CloudCommand): Promise<UseActionResult> {
  const started = Date.now();
  const { signal } = launchGuards(deps.signal, ctx);
  const ask = (deps.cloud ?? NOT_WIRED).ask(signal);
  const end = await ended(command.run({ store, ask, now: () => new Date() }));
  return { status: 200, body: { ...end, stdoutTruncated: false, stderrTruncated: false, timedOut: false, durationMs: Date.now() - started } };
}

/** The command of a call that the person allowed, with the entry read anew. */
export async function runCloudQuery(deps: CloudUseDeps, ctx: UseActionContext, entity: EntityMetadata, engine: CloudEngine, body: unknown): Promise<UseActionResult> {
  const command = commandOf(deps, engine, queryOf(body));
  if ('refusal' in command) {
    return fail('not_supported', command.refusal);
  }
  const stored = await storedConnectionOf(deps, ctx, entity);
  return typeof stored === 'string' ? withStore(deps, ctx, readCloudStore(engine, stored, entity.cloudScope), command) : stored;
}

function withStore(deps: CloudUseDeps, ctx: UseActionContext, read: ReturnType<typeof readCloudStore>, command: CloudCommand): UseActionResult | Promise<UseActionResult> {
  if (!read.ok) {
    return brokenEntry(deps, ctx, read.sentence);
  }
  const refusal = outOfScope(read.store, command);
  return refusal === undefined ? inOneSlot(deps, () => run(deps, ctx, read.store, command)) : fail('not_supported', refusal);
}
