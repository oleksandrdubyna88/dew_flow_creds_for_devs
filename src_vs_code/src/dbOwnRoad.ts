import type { Duplex } from 'node:stream';
import type { BuiltDbConnection } from './bridgedDbProfile';
import type { DbTlsSeen, DbTunnel } from './bridgedDbRoad';
import { type OwnRefusal, ownRefusal } from './bridgedDbSentences';
import { MAX_STREAM_BYTES, clampExecTimeout } from './brokerProtocol';
import { DbProbeError, type DbProbeOptions, limited, startTls } from './dbCertProbe';
import { needsTls } from './dbCertRule';
import { DbLinkError } from './dbLink';
import { type RoadAsked, type RoadCall, type RoadCallDeps, callOf, failed, inOneSlot, judged, noteBrokenWay, opened, refuseCall, remember, tlsInputOf } from './dbRoadCall';
import { type TunnelFailure, tunnelFailure } from './dbTunnel';
import type { SshExecOutcome } from './sshExecRunner';
import { type UseActionContext, type UseActionResult, launchGuards } from './useActions';

/**
 * One bridged query from the bridge's server with the extension itself as the client (issue #519, step 2), for a database whose own program would hand an agent the
 * password. Pure of `vscode`.
 *
 * <p>One connection carries the certificate, the login and the command, so a server cannot show one certificate to the judge and another to the login. The password stays in
 * this process. TLS is tried first; only when it fails is a new connection asked in plain text, with no name in the question, and only a proper answer of that database counts
 * as "no TLS".</p>
 */

/** What a client came to: the text for the agent, or why it stopped before the command. */
export type OwnEnd = { readonly text: Pick<SshExecOutcome, 'stdout' | 'stderr'> & { readonly exitCode: number } } | { readonly refused: OwnRefusal };

/** One connection, from its first byte after TLS. */
export interface DbOwnSession {
  /** Asks who is there, with nothing of the entry in it; rejects unless this type of database answers. */
  greet(): Promise<void>;
  run(connection: BuiltDbConnection, query: string): Promise<OwnEnd>;
}

export interface DbOwnClient {
  /** The sentence for the agent when `query` is not on the client's list. */
  refuseQuery(query: string): string | undefined;
  session(stream: Duplex): DbOwnSession;
}

const LOOK_MS = 15_000;

interface Reached {
  readonly tunnel: DbTunnel;
  readonly session: DbOwnSession;
  readonly seen: DbTlsSeen;
}

type Call = RoadCall<RoadCallDeps, RoadAsked>;

const lookOptions = (call: Call): DbProbeOptions => ({ host: call.key.address.host, timeoutMs: LOOK_MS, signals: launchGuards(call.deps.signal, call.ctx).signal });

type LookFailure = Exclude<DbProbeError['reason'], 'aborted'>;

/** The reason a look at the server ended, or `undefined` for an error that is not about the server. */
function lookFailure(error: unknown): LookFailure | undefined {
  if (error instanceof DbLinkError) {
    return error.reason === 'closed' ? 'closed' : 'not-the-protocol';
  }
  return error instanceof DbProbeError ? unlessAborted(error.reason) : undefined;
}

const unlessAborted = (reason: DbProbeError['reason']): LookFailure | undefined => (reason === 'aborted' ? undefined : reason);

/** Closes the tunnel and answers why the look failed: what `ssh` said about the database's address comes first. Throws what is not about the server or the way. */
async function whyNot(call: Call, tunnel: DbTunnel, error: unknown): Promise<LookFailure | 'ssh-failed'> {
  await tunnel.close();
  const reason = lookFailure(error);
  if (reason === undefined) {
    throw error;
  }
  return ofTheWay(call, reason, tunnelFailure(await tunnel.ended));
}

/** An `ssh` that was ended from here can say `ssh-failed` too, so that counts only where the connection closed by itself. */
function ofTheWay(call: Call, reason: LookFailure, way: TunnelFailure | undefined): LookFailure | 'ssh-failed' {
  if (way === undefined || way === 'ssh-failed') {
    return reason === 'closed' ? closedBy(way) : reason;
  }
  throw failed(call, way);
}

const closedBy = (way: 'ssh-failed' | undefined): LookFailure | 'ssh-failed' => way ?? 'closed';

async function overTls(call: Call, client: DbOwnClient): Promise<Reached | undefined> {
  const tunnel = await opened(call);
  try {
    const { seen, socket } = await startTls(tunnel.stream, lookOptions(call));
    return { tunnel, session: client.session(socket), seen };
  } catch (error) {
    const reason = await whyNot(call, tunnel, error); // `ssh-failed` too is asked again: a server that hangs up on TLS can look like it
    if (reason === 'timeout') {
      throw failed(call, reason);
    }
    return undefined;
  }
}

async function withoutTls(call: Call, client: DbOwnClient): Promise<Reached> {
  const tunnel = await opened(call);
  const session = client.session(tunnel.stream);
  try {
    await limited(session.greet(), lookOptions(call));
    return { tunnel, session, seen: { tls: false } };
  } catch (error) {
    throw failed(call, await whyNot(call, tunnel, error));
  }
}

/** A server that must have TLS and gave none is refused here: it is not asked anything in plain text. */
async function reached(call: Call, client: DbOwnClient): Promise<Reached> {
  const secure = await overTls(call, client);
  if (secure !== undefined) {
    return secure;
  }
  if (needsTls(tlsInputOf(call, { tls: false }))) {
    judged(call, { tls: false });
  }
  return withoutTls(call, client);
}

const outcome = (began: number, part: Partial<SshExecOutcome>): SshExecOutcome => ({
  exitCode: null, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, timedOut: false, durationMs: Date.now() - began, ...part,
});

const HELD_BACK = 'The command ran, and its answer held the password of this entry, so the answer is not shown.';
/** A shorter password would be found in every answer; those are masked by the broker, as everywhere. */
const SHORTEST_FOUND = 4;

function holdsPassword(text: string, password: string): boolean {
  return password.length >= SHORTEST_FOUND && [password, JSON.stringify(password).slice(1, -1)].some((form) => text.includes(form));
}

function cut(text: string): { readonly text: string; readonly truncated: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= MAX_STREAM_BYTES ? { text, truncated: false } : { text: bytes.subarray(0, MAX_STREAM_BYTES).toString('utf8'), truncated: true };
}

function shown(began: number, call: Call, { exitCode, stdout, stderr }: Extract<OwnEnd, { text: unknown }>['text']): SshExecOutcome {
  if (holdsPassword(`${stdout}\n${stderr}`, call.connection.password)) {
    return outcome(began, { exitCode: 1, stderr: HELD_BACK });
  }
  const [out, err] = [cut(stdout), cut(stderr)];
  return outcome(began, { exitCode, stdout: out.text, stderr: err.text, stdoutTruncated: out.truncated, stderrTruncated: err.truncated });
}

const MAY_HAVE_RUN = 'The command may have run.';

/** A connection that broke, or a limit, after the server was accepted. */
function brokenOutcome(began: number, error: unknown): SshExecOutcome {
  if (error instanceof DbLinkError) {
    return outcome(began, { exitCode: 1, stderr: `${error.message} ${MAY_HAVE_RUN}` });
  }
  if (error instanceof DbProbeError && error.reason === 'timeout') {
    return outcome(began, { timedOut: true, stderr: `The database did not answer in time. ${MAY_HAVE_RUN}` });
  }
  throw error;
}

async function asked(call: Call, { session, tunnel }: Reached): Promise<UseActionResult> {
  const began = Date.now();
  const limits = { ...lookOptions(call), timeoutMs: clampExecTimeout(undefined) };
  try {
    const end = await limited(session.run(call.connection, call.asked.query), limits);
    if ('refused' in end) {
      throw refuseCall(call, ownRefusal(end.refused, call.place));
    }
    return { status: 200, body: shown(began, call, end.text) };
  } catch (error) {
    await noteClosed(call, tunnel, error);
    return { status: 200, body: brokenOutcome(began, error) };
  }
}

async function noteClosed(call: Call, tunnel: DbTunnel, error: unknown): Promise<void> {
  if (error instanceof DbLinkError && error.reason === 'closed') {
    await noteBrokenWay(call, tunnel, null);
  }
}

async function run(call: Call, client: DbOwnClient): Promise<UseActionResult> {
  const way = await reached(call, client);
  try {
    remember(call, judged(call, way.seen).remember);
    return await asked(call, way);
  } finally {
    await way.tunnel.close();
  }
}

/** The query, in one exec slot from the first tunnel to the end of the last. */
export function queryWithOwnClient(deps: RoadCallDeps, ctx: UseActionContext, query: RoadAsked, client: DbOwnClient): Promise<UseActionResult> {
  return inOneSlot(deps, async () => run(callOf(deps, ctx, query), client));
}
