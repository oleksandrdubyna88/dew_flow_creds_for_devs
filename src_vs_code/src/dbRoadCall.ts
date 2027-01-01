import { sendsPasswordAsIs } from './dbEngine';
import { type ErrorCode, errorBody, statusForErrorCode } from './brokerProtocol';
import type { BridgeContext } from './bridgeContext';
import { bridgedDbAddress, hostPort } from './bridgedDbAddress';
import { type BuiltDbConnection, bridgedDbConnection, entryTlsOf } from './bridgedDbProfile';
import { type DbCertKey, type DbRoadPerson, type DbTlsRefusal, type DbTlsSeen, type DbTlsVerdict, type DbTunnel, PUBLIC_MARK, UNREADABLE_RECORD } from './bridgedDbRoad';
import { DR9, type RoadFailure, type RoadPlace, addressChanged, roadFailure, roadRefusal } from './bridgedDbSentences';
import { BRIDGE_USE_REFUSED } from './bridgeScope';
import { type DbTlsInput, judgeDbTls } from './dbCertRule';
import type { DbCertStore } from './dbCertStore';
import type { DbPlainStore } from './dbPlainStore';
import { tunnelFailure } from './dbTunnel';
import { resolveJumpHops } from './sshOptions';
import type { OpenTunnel } from './sshTunnel';
import type { AgentUseDeps } from './agentUseActions';
import type { DbEngine } from './dbEngine';
import type { EntityMetadata } from './types';
import type { UseActionContext, UseActionResult } from './useActions';

/**
 * What every bridged query from the bridge's server shares (issue #519), whichever client asks it: a program in a container (`dbRoadQuery.ts`) or the
 * extension itself (`dbOwnRoad.ts`). The call and its address, the tunnel, the judgement of the certificate and what is remembered. Pure of `vscode`.
 *
 * <p>Every refusal is a sentence for the person in the journal and the general sentence for the agent.</p>
 */

export interface DbRoad {
  readonly openTunnel: OpenTunnel;
  readonly person: DbRoadPerson;
  readonly certs: Pick<DbCertStore, 'remembered' | 'trustedByPerson' | 'remember' | 'trust'>;
  readonly plain: Pick<DbPlainStore, 'allowed' | 'allow'>;
}

export type RoadCallDeps = Pick<AgentUseDeps, 'storage' | 'storageDir' | 'signal' | 'acquireExecSlot' | 'note'> & { readonly road: DbRoad };

/** The call as the gate passed it: the stored connection was built once already, the query was not refused. */
export interface RoadAsked {
  readonly dbType: DbEngine;
  readonly stored: string;
  readonly query: string;
}

/** A call that ends here: the result for the agent; the journal has the reason. */
export class Refused extends Error {
  constructor(readonly result: UseActionResult) {
    super('refused');
  }
}

/** Everything the steps share. */
export interface RoadCall<D extends RoadCallDeps = RoadCallDeps, A extends RoadAsked = RoadAsked> {
  readonly deps: D;
  readonly ctx: UseActionContext;
  readonly asked: A;
  readonly bridge: BridgeContext;
  readonly server: EntityMetadata;
  readonly connection: BuiltDbConnection;
  readonly key: DbCertKey;
  readonly place: RoadPlace;
}

function refuse(deps: Pick<RoadCallDeps, 'note'>, ctx: UseActionContext, sentence: string, code: ErrorCode = 'not_supported'): Refused {
  deps.note(`${ctx.entityName}: ${sentence} (a Remote Bridge was told only that it could not be used)`);
  return new Refused({ status: statusForErrorCode(code), body: errorBody(code, BRIDGE_USE_REFUSED(ctx.entityName)) });
}

export const refuseCall = ({ deps, ctx }: RoadCall, sentence: string, code?: ErrorCode): Refused => refuse(deps, ctx, sentence, code);
export const failed = (call: RoadCall, why: RoadFailure): Refused => refuseCall(call, roadFailure(why, call.place));

const serverEntry = (deps: RoadCallDeps, bridge: BridgeContext): EntityMetadata | undefined => deps.storage.getNode(bridge.accountId, bridge.serverEntityId)?.details;

function serverOf(deps: RoadCallDeps, ctx: UseActionContext): { bridge: BridgeContext; server: EntityMetadata } {
  const { bridge } = ctx;
  const server = bridge && serverEntry(deps, bridge);
  if (!bridge || !server) {
    throw refuse(deps, ctx, "the Remote Bridge's own SSH entry is not in the vault any more", 'denied');
  }
  return { bridge, server };
}

/** The entry may have been edited while its dialog stood: the person allowed the address they read there, and no other. */
function refuseElsewhere(call: RoadCall): void {
  const { address } = call.ctx;
  if (address !== undefined && address !== hostPort(call.key.address)) {
    throw refuseCall(call, addressChanged(call.place, address));
  }
}

/** The call, with the address the person allowed. */
export function callOf<D extends RoadCallDeps, A extends RoadAsked>(deps: D, ctx: UseActionContext, asked: A): RoadCall<D, A> {
  const { bridge, server } = serverOf(deps, ctx);
  const connection = bridgedDbConnection(asked.dbType, asked.stored, ctx.entityName, 'container');
  const address = bridgedDbAddress(asked.dbType, asked.stored, ctx.entityName);
  if (!connection.ok || address === undefined) {
    throw refuse(deps, ctx, DR9, 'internal');
  }
  const key = { accountId: ctx.accountId, entityId: ctx.entityId, serverAccountId: bridge.accountId, serverEntityId: bridge.serverEntityId, address };
  const call = { deps, ctx, asked, bridge, server, connection, key, place: { dbType: asked.dbType, entry: ctx.entityName, address, server: bridge.serverName } };
  refuseElsewhere(call);
  return call;
}

export async function opened({ deps, ctx, bridge, server, key }: RoadCall): Promise<DbTunnel> {
  const jump = (): ReturnType<typeof resolveJumpHops> => resolveJumpHops(server, (id) => deps.storage.getNode(bridge.accountId, id)?.details);
  const answer = await deps.road.openTunnel({ ...ctx, accountId: bridge.accountId }, { ssh: server, jump, to: key.address });
  if (!answer.ok) {
    throw new Refused(answer.result);
  }
  return answer.tunnel;
}

function rememberedOf({ deps, ctx, key }: RoadCall): string | undefined {
  try {
    return deps.road.certs.remembered(key);
  } catch {
    deps.note(`${ctx.entityName}: the remembered certificate of its database could not be read`);
    return UNREADABLE_RECORD;
  }
}

function tellHowToAllow({ deps, ctx, bridge, key, asked: { dbType } }: RoadCall, why: DbTlsRefusal): void {
  const { person, plain } = deps.road;
  if (why === 'not-accepted-by-setting') {
    person.settingWouldHelp(ctx.entityName);
  } else if (why === 'password-in-plain') {
    const place = { dbType, key, entryName: ctx.entityName, serverName: bridge.serverName };
    person.passwordInPlain({ ...place, allow: () => plain.allow(place.key) });
  }
}

function tellPerson(call: RoadCall, verdict: Extract<DbTlsVerdict, { ok: false }>, remembered: string | undefined): void {
  const { deps, ctx, bridge, key } = call;
  tellHowToAllow(call, verdict.why);
  const { shown } = verdict;
  if (shown !== undefined) {
    deps.road.person.certificateChanged({
      dbType: call.asked.dbType, key, entryName: ctx.entityName, serverName: bridge.serverName, remembered: (verdict.why === 'changed' && remembered) || '', shown, trust: () => deps.road.certs.trust(key, shown),
    });
  }
}

function notAccepted(call: RoadCall, verdict: Extract<DbTlsVerdict, { ok: false }>, remembered: string | undefined): Refused {
  tellPerson(call, verdict, remembered);
  return refuseCall(call, roadRefusal(verdict.why, call.place));
}

function permissionOf({ deps, asked, connection, key }: RoadCall): Pick<DbTlsInput, 'withoutTls' | 'trustedByPerson'> {
  if (!sendsPasswordAsIs(asked.dbType) || connection.password === '') {
    return {};
  }
  return { withoutTls: deps.road.plain.allowed(key) ? 'allowed' : 'asks', trustedByPerson: deps.road.certs.trustedByPerson(key) };
}

/** What the rule is asked about this server. */
export function tlsInputOf(call: RoadCall, seen: DbTlsSeen): DbTlsInput {
  const { deps, asked, connection, key } = call;
  return {
    dbType: asked.dbType, seen, host: key.address.host, acceptsSelfSigned: deps.road.person.acceptsSelfSigned(), remembered: rememberedOf(call), entryTls: entryTlsOf(asked.dbType, connection.settings),
    ...permissionOf(call),
  };
}

/** The rule's yes; a no ends the call, and the person is told what they can do about it. */
export function judged(call: RoadCall, seen: DbTlsSeen): Extract<DbTlsVerdict, { ok: true }> {
  const input = tlsInputOf(call, seen);
  const verdict = judgeDbTls(input);
  if (!verdict.ok) {
    throw notAccepted(call, verdict, input.remembered);
  }
  return verdict;
}

/** Another window can remember another certificate between the judgement and here: the first one stays, and this one is refused. */
export function remember(call: RoadCall, shown: string | undefined): void {
  if (shown === PUBLIC_MARK) {
    rememberPublic(call);
  } else if (shown !== undefined && call.deps.road.certs.remember(call.key, shown) === 'other') {
    throw notAccepted(call, { ok: false, why: 'changed', shown }, rememberedOf(call));
  }
}

/** A public certificate for the host is better than whatever was kept, so it takes its place without a question. */
function rememberPublic(call: RoadCall): void {
  if (rememberedOf(call) !== PUBLIC_MARK) {
    call.deps.road.certs.trust(call.key, PUBLIC_MARK);
  }
}

/** The client saw only that its connection ended; why the way to the database broke is in what `ssh` said, for the person's journal. */
export async function noteBrokenWay({ deps, ctx }: RoadCall, tunnel: DbTunnel, exitCode: number | null): Promise<void> {
  const why = exitCode === 0 ? undefined : tunnelFailure(await tunnel.ended);
  if (why !== undefined) {
    deps.note(`${ctx.entityName}: the ssh connection of its database query ended too early (${why})`);
  }
}

/** One query in one exec slot, from the first tunnel to the last removal. */
export async function inOneSlot(deps: Pick<RoadCallDeps, 'acquireExecSlot'>, work: () => Promise<UseActionResult>): Promise<UseActionResult> {
  const release = deps.acquireExecSlot();
  if (release === undefined) {
    return { status: statusForErrorCode('too_many_requests'), body: errorBody('too_many_requests', 'Too many commands are already running.') };
  }
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refused) {
      return error.result;
    }
    throw error;
  } finally {
    release();
  }
}
