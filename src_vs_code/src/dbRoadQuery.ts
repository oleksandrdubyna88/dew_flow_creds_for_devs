import { BRIDGE_USE_REFUSED } from './bridgeScope';
import type { BridgeContext } from './bridgeContext';
import type { DbClientOk } from './bridgedDbClient';
import { bridgedDbAddress, hostPort } from './bridgedDbAddress';
import { type BuiltDbConnection, bridgedDbConnection, entryTlsOf } from './bridgedDbProfile';
import { type DbCertKey, type DbRoadPerson, type DbTlsSeen, type DbTlsVerdict, type DbTunnel, type JudgedTls, PUBLIC_MARK, UNREADABLE_RECORD } from './bridgedDbRoad';
import { DR9, type RoadFailure, type RoadPlace, addressChanged, roadFailure, roadRefusal } from './bridgedDbSentences';
import { type ErrorCode, errorBody, statusForErrorCode } from './brokerProtocol';
import type { ContainerRuntime } from './containerDb';
import { ContainerRunError, runThroughTunnel, sweepContainers } from './containerTunnel';
import { type DbQueryLaunch, buildDbQueryLaunch } from './dbCliLauncher';
import { DbProbeError, probeDbTls } from './dbCertProbe';
import { judgeDbTls } from './dbCertRule';
import type { DbCertStore } from './dbCertStore';
import { tunnelFailure } from './dbTunnel';
import { resolveJumpHops } from './sshOptions';
import type { OpenTunnel } from './sshTunnel';
import type { AgentUseDeps } from './agentUseActions';
import type { DbType, EntityMetadata } from './types';
import { type UseActionContext, type UseActionResult, launchGuards } from './useActions';

/**
 * One bridged query from the bridge's server (issue #519): the server's certificate is read over a tunnel of its own, judged and remembered, and only then
 * a second tunnel is joined to the client, which is held to what was judged. Pure of `vscode`.
 *
 * <p>No password leaves this computer before the judgement: the launch, which holds it, is built from the verdict. Every refusal is a sentence for the
 * person in the journal and the general sentence for the agent.</p>
 */

export interface DbRoad {
  readonly openTunnel: OpenTunnel;
  readonly person: DbRoadPerson;
  readonly certs: Pick<DbCertStore, 'remembered' | 'remember' | 'trust'>;
}

export type RoadDeps = Pick<AgentUseDeps, 'storage' | 'storageDir' | 'signal' | 'acquireExecSlot' | 'note'> & { readonly road: DbRoad; readonly runtime: ContainerRuntime };

/** The call as the gate passed it: the stored connection was built once already, the query was not refused. */
export interface RoadQuery {
  readonly dbType: DbType;
  readonly stored: string;
  readonly query: string;
  readonly verdict: DbClientOk;
}

const PROBE_MS = 15_000;

/** A call that ends here: the result for the agent; the journal has the reason. */
class Refused extends Error {
  constructor(readonly result: UseActionResult) {
    super('refused');
  }
}

/** Everything the steps share. */
interface Call {
  readonly deps: RoadDeps;
  readonly ctx: UseActionContext;
  readonly asked: RoadQuery;
  readonly bridge: BridgeContext;
  readonly server: EntityMetadata;
  readonly connection: BuiltDbConnection;
  readonly key: DbCertKey;
  readonly place: RoadPlace;
}

function refuse(deps: Pick<RoadDeps, 'note'>, ctx: UseActionContext, sentence: string, code: ErrorCode = 'not_supported'): Refused {
  deps.note(`${ctx.entityName}: ${sentence} (a Remote Bridge was told only that it could not be used)`);
  return new Refused({ status: statusForErrorCode(code), body: errorBody(code, BRIDGE_USE_REFUSED(ctx.entityName)) });
}

const refuseCall = ({ deps, ctx }: Call, sentence: string, code?: ErrorCode): Refused => refuse(deps, ctx, sentence, code);
const failed = (call: Call, why: RoadFailure): Refused => refuseCall(call, roadFailure(why, call.place));

function serverOf(deps: RoadDeps, ctx: UseActionContext): { bridge: BridgeContext; server: EntityMetadata } {
  const { bridge } = ctx;
  const server = bridge && serverEntry(deps, bridge);
  if (!bridge || !server) {
    throw refuse(deps, ctx, "the Remote Bridge's own SSH entry is not in the vault any more", 'denied');
  }
  return { bridge, server };
}

const serverEntry = (deps: RoadDeps, bridge: BridgeContext): EntityMetadata | undefined => deps.storage.getNode(bridge.accountId, bridge.serverEntityId)?.details;

function callOf(deps: RoadDeps, ctx: UseActionContext, asked: RoadQuery): Call {
  const { bridge, server } = serverOf(deps, ctx);
  const connection = bridgedDbConnection(asked.dbType, asked.stored, ctx.entityName, 'container');
  const address = bridgedDbAddress(asked.dbType, asked.stored, ctx.entityName);
  if (!connection.ok || address === undefined) {
    throw refuse(deps, ctx, DR9, 'internal');
  }
  const key = { accountId: ctx.accountId, entityId: ctx.entityId, serverAccountId: bridge.accountId, serverEntityId: bridge.serverEntityId, address };
  return { deps, ctx, asked, bridge, server, connection, key, place: { entry: ctx.entityName, address, server: bridge.serverName } };
}

async function opened({ deps, ctx, bridge, server, key }: Call): Promise<DbTunnel> {
  const jump = (): ReturnType<typeof resolveJumpHops> => resolveJumpHops(server, (id) => deps.storage.getNode(bridge.accountId, id)?.details);
  const answer = await deps.road.openTunnel({ ...ctx, accountId: bridge.accountId }, { ssh: server, jump, to: key.address });
  if (!answer.ok) {
    throw new Refused(answer.result);
  }
  return answer.tunnel;
}

/** Why the certificate could not be read: what `ssh` said of the way there comes before what the probe saw at its end. */
async function probeFailure(call: Call, tunnel: DbTunnel, error: unknown): Promise<unknown> {
  if (!(error instanceof DbProbeError) || error.reason === 'aborted') {
    return error;
  }
  await tunnel.close();
  return failed(call, tunnelFailure(await tunnel.ended) ?? error.reason);
}

async function seenBy(call: Call): Promise<DbTlsSeen> {
  const tunnel = await opened(call);
  try {
    const signals = launchGuards(call.deps.signal, call.ctx).signal;
    return await probeDbTls(call.asked.dbType, tunnel.stream, { host: call.key.address.host, timeoutMs: PROBE_MS, signals });
  } catch (error) {
    throw await probeFailure(call, tunnel, error);
  } finally {
    await tunnel.close();
  }
}

function rememberedOf({ deps, ctx, key }: Call): string | undefined {
  try {
    return deps.road.certs.remembered(key);
  } catch {
    deps.note(`${ctx.entityName}: the remembered certificate of its database could not be read`);
    return UNREADABLE_RECORD;
  }
}

function tellPerson(call: Call, verdict: Extract<DbTlsVerdict, { ok: false }>, remembered: string | undefined): void {
  const { deps, ctx, bridge, key } = call;
  if (verdict.why === 'not-accepted-by-setting') {
    deps.road.person.settingWouldHelp(ctx.entityName);
  }
  const { shown } = verdict;
  if (shown !== undefined) {
    deps.road.person.certificateChanged({
      key, entryName: ctx.entityName, serverName: bridge.serverName, remembered: remembered ?? '', shown, trust: () => deps.road.certs.trust(key, shown),
    });
  }
}

function notAccepted(call: Call, verdict: Extract<DbTlsVerdict, { ok: false }>, remembered: string | undefined): Refused {
  tellPerson(call, verdict, remembered);
  return refuseCall(call, roadRefusal(verdict.why, call.place));
}

function judged(call: Call, seen: DbTlsSeen): Extract<DbTlsVerdict, { ok: true }> {
  const { deps, asked, connection, key } = call;
  const remembered = rememberedOf(call);
  const verdict = judgeDbTls({
    dbType: asked.dbType, seen, host: key.address.host, acceptsSelfSigned: deps.road.person.acceptsSelfSigned(), remembered, entryTls: entryTlsOf(asked.dbType, connection.settings),
  });
  if (!verdict.ok) {
    throw notAccepted(call, verdict, remembered);
  }
  return verdict;
}

/** Another window can remember another certificate between the judgement and here: the first one stays, and this one is refused. */
function remember(call: Call, shown: string | undefined): void {
  if (shown === PUBLIC_MARK) {
    rememberPublic(call);
  } else if (shown !== undefined && call.deps.road.certs.remember(call.key, shown) === 'other') {
    throw notAccepted(call, { ok: false, why: 'changed', shown }, rememberedOf(call));
  }
}

/** A public certificate for the host is better than whatever was kept, so it takes its place without a question. */
function rememberPublic(call: Call): void {
  if (rememberedOf(call) !== PUBLIC_MARK) {
    call.deps.road.certs.trust(call.key, PUBLIC_MARK);
  }
}

function launchFor(call: Call, tls: JudgedTls): DbQueryLaunch {
  const { dbType, stored, query, verdict } = call.asked;
  const launch = buildDbQueryLaunch(dbType, stored, query, { bridged: true, verdict, container: { tls, port: call.key.address.port } });
  if (launch === undefined) {
    throw refuseCall(call, roadRefusal('cannot-be-held', call.place));
  }
  return launch;
}

/** The client saw only that its connection ended; why the way to the database broke is in what `ssh` said, for the person's journal. */
async function noteBrokenWay({ deps, ctx }: Call, tunnel: DbTunnel, exitCode: number | null): Promise<void> {
  const why = exitCode === 0 ? undefined : tunnelFailure(await tunnel.ended);
  if (why !== undefined) {
    deps.note(`${ctx.entityName}: the ssh connection of its database query ended too early (${why})`);
  }
}

async function answered(call: Call, launch: DbQueryLaunch, tls: JudgedTls): Promise<UseActionResult> {
  const tunnel = await opened(call);
  const anchorPem = tls.kind === 'anchor' ? tls.pem : undefined;
  try {
    const body = await runThroughTunnel(call.deps, call.ctx, { runtime: call.deps.runtime, tunnel, port: call.key.address.port, launch, anchorPem, hostName: launch.hostName });
    await noteBrokenWay(call, tunnel, body.exitCode);
    return { status: 200, body };
  } catch (error) {
    throw error instanceof ContainerRunError ? refuseCall(call, error.message) : error;
  }
}

/** The entry may have been edited while its dialog stood: the person allowed the address they read there, and no other. */
function refuseElsewhere(call: Call): void {
  const { address } = call.ctx;
  if (address !== undefined && address !== hostPort(call.key.address)) {
    throw refuseCall(call, addressChanged(call.place, address));
  }
}

async function run(deps: RoadDeps, ctx: UseActionContext, asked: RoadQuery): Promise<UseActionResult> {
  const call = callOf(deps, ctx, asked);
  refuseElsewhere(call);
  const verdict = judged(call, await seenBy(call));
  const launch = launchFor(call, verdict.tls);
  remember(call, verdict.remember);
  return answered(call, launch, verdict.tls);
}

/** The tools whose containers were looked through once in this window: what a killed window left goes before the first query here. */
const swept = new Set<string>();

function sweepOnce({ runtime, note }: RoadDeps): void {
  if (!swept.has(runtime.tool)) {
    swept.add(runtime.tool);
    void sweepContainers(runtime, note);
  }
}

/** The query, in one exec slot from the first tunnel to the last removal. */
export async function queryFromServer(deps: RoadDeps, ctx: UseActionContext, asked: RoadQuery): Promise<UseActionResult> {
  const release = deps.acquireExecSlot();
  if (release === undefined) {
    return { status: statusForErrorCode('too_many_requests'), body: errorBody('too_many_requests', 'Too many commands are already running.') };
  }
  sweepOnce(deps);
  try {
    return await run(deps, ctx, asked);
  } catch (error) {
    if (error instanceof Refused) {
      return error.result;
    }
    throw error;
  } finally {
    release();
  }
}
