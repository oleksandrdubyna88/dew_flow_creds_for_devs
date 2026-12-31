import type { DbClientOk } from './bridgedDbClient';
import type { DbTlsSeen, DbTunnel, JudgedTls } from './bridgedDbRoad';
import { roadRefusal } from './bridgedDbSentences';
import type { ContainerRuntime } from './containerDb';
import { ContainerRunError, runThroughTunnel, sweepContainers } from './containerTunnel';
import { DbProbeError, probeDbTls } from './dbCertProbe';
import { type DbQueryLaunch, buildDbQueryLaunch } from './dbCliLauncher';
import { type RoadAsked, type RoadCall, type RoadCallDeps, callOf, failed, inOneSlot, judged, noteBrokenWay, opened, refuseCall, remember } from './dbRoadCall';
import { tunnelFailure } from './dbTunnel';
import type { DbType } from './types';
import { type UseActionContext, type UseActionResult, launchGuards } from './useActions';

/**
 * One bridged query from the bridge's server through a client in a container (issue #519): the server's certificate is read over a tunnel of its own, judged and
 * remembered, and only then a second tunnel is joined to the client, which is held to what was judged. Pure of `vscode`.
 *
 * <p>No password leaves this computer before the judgement: the launch, which holds it, is built from the verdict.</p>
 */

export type RoadDeps = RoadCallDeps & { readonly runtime: ContainerRuntime };

export interface RoadQuery extends RoadAsked {
  readonly dbType: DbType;
  readonly verdict: DbClientOk;
}

type Call = RoadCall<RoadDeps, RoadQuery>;

export const PROBE_MS = 15_000;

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

function launchFor(call: Call, tls: JudgedTls): DbQueryLaunch {
  const { dbType, stored, query, verdict } = call.asked;
  const launch = buildDbQueryLaunch(dbType, stored, query, { bridged: true, verdict, container: { tls, port: call.key.address.port } });
  if (launch === undefined) {
    throw refuseCall(call, roadRefusal('cannot-be-held', call.place));
  }
  return launch;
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

async function run(call: Call): Promise<UseActionResult> {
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
  return inOneSlot(deps, () => {
    sweepOnce(deps);
    return run(callOf(deps, ctx, asked));
  });
}
