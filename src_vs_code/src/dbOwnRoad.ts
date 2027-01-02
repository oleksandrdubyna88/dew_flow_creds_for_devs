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
import { withTimeout } from './withTimeout';

/**
 * One bridged query from the bridge's server with the extension itself as the client (issue #519, step 2), for a database whose own program would hand an agent the
 * password (MongoDB), or that needs no program (Redis, ClickHouse). Pure of `vscode`.
 *
 * <p>One connection carries the certificate, the login and the command, so a server cannot show one certificate to the judge and another to the login. No other
 * program gets the password. MongoDB is sent only a proof of it; the others are sent the password itself, once the server is accepted. TLS is tried first. A new
 * connection is asked in plain text when TLS failed, or beside it when the server is silent on TLS for a while (`tlsAloneMs`, Redis). That question has no name in it, and
 * only a proper answer of that database counts as "no TLS".</p>
 */

/** What a client came to: the text for the agent, or why it stopped before the command. */
export type OwnEnd = { readonly text: Pick<SshExecOutcome, 'stdout' | 'stderr'> & { readonly exitCode: number } } | { readonly refused: OwnRefusal };

/** One connection, from its first byte after TLS. */
export interface DbOwnSession {
  /** Asks who is there, with nothing of the entry in it; rejects unless this type of database answers. */
  greet(): Promise<void>;
  /** The server said with its greeting that it ends the connection: a login on another one could reach another program. */
  isOver?(): boolean;
  run(connection: BuiltDbConnection, query: string): Promise<OwnEnd>;
}

export interface DbOwnClient {
  /** For a server that without TLS says nothing to a greeting of TLS: how long TLS is waited for alone, before it is asked in plain text too. */
  readonly tlsAloneMs?: number;
  /** The sentence for the agent when `query` is not on the client's list. */
  refuseQuery(query: string): string | undefined;
  /** Over TLS too the server is asked who it is before the login. */
  readonly greetsOverTls?: boolean;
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

async function overTls(call: Call, client: DbOwnClient, tunnel: DbTunnel): Promise<Reached | undefined> {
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

async function greeted(call: Call, { tunnel, session }: Omit<Reached, 'seen'>, giveUp: readonly AbortSignal[] = []): Promise<void> {
  const look = lookOptions(call);
  try {
    await limited(session.greet(), { ...look, signals: [...look.signals, ...giveUp] });
  } catch (error) {
    throw failed(call, await whyNot(call, tunnel, error));
  }
}

async function withoutTls(call: Call, client: DbOwnClient, ...giveUp: readonly AbortSignal[]): Promise<Reached> {
  const tunnel = await opened(call);
  const session = client.session(tunnel.stream);
  await greeted(call, { tunnel, session }, giveUp);
  return { tunnel, session, seen: { tls: false } };
}

async function greetedOverTls(call: Call, client: DbOwnClient, way: Reached): Promise<void> {
  if (way.seen.tls && client.greetsOverTls === true) {
    await greeted(call, way);
  }
}

/** The server answered as its type, on a connection that stays. */
async function known(call: Call, client: DbOwnClient, way: Reached): Promise<void> {
  await greetedOverTls(call, client, way);
  if (way.session.isOver?.() === true) {
    throw refuseCall(call, ownRefusal('hangs-up', call.place));
  }
}

type Settled = { readonly way?: Reached; readonly error?: unknown };

const settled = (work: Promise<Reached | undefined>): Promise<Settled> => work.then((way) => ({ way }), (error: unknown) => ({ error }));

/** The way that `end` came to, or its error. */
function wayOf({ way, error }: Settled): Reached | undefined {
  if (error !== undefined) {
    throw error;
  }
  return way;
}

/** Both were asked, and the server answered in plain text: TLS still comes first if it is there by now. */
async function besidePlain(tls: Promise<Settled>, tunnel: DbTunnel, plain: Reached): Promise<Reached> {
  const secure = (await withTimeout(tls, 0))?.way;
  if (secure === undefined) {
    await tunnel.close();
    return plain;
  }
  await plain.tunnel.close();
  return secure;
}

/** A server that is silent on TLS is asked in plain text beside it, on a connection of its own. One that has TLS gives no proper answer there, and TLS is waited for. */
async function besideTls(call: Call, client: DbOwnClient, aloneMs: number): Promise<Reached> {
  const tunnel = await opened(call);
  const tls = settled(overTls(call, client, tunnel));
  const early = await withTimeout(tls, aloneMs);
  return (early && wayOf(early)) ?? bothAsked(call, client, tls, tunnel);
}

/** The first of the two that comes to something, with TLS before plain text. */
async function bothAsked(call: Call, client: DbOwnClient, tls: Promise<Settled>, tunnel: DbTunnel): Promise<Reached> {
  const giveUp = new AbortController();
  const plain = settled(withoutTls(call, client, giveUp.signal));
  const first = (await Promise.race([tls, plain.then(() => undefined)]))?.way;
  if (first !== undefined) {
    giveUp.abort(); // a server that has TLS and leaves the other question open must not hold up the query
    await (await plain).way?.tunnel.close();
    return first;
  }
  return afterBoth(tls, tunnel, await plain);
}

async function afterBoth(tls: Promise<Settled>, tunnel: DbTunnel, plain: Settled): Promise<Reached> {
  return plain.way === undefined ? afterPlain(await tls, plain) : besidePlain(tls, tunnel, plain.way);
}

function afterPlain(tls: Settled, plain: Settled): Reached {
  if (tls.way !== undefined) {
    return tls.way;
  }
  throw plain.error;
}

async function onlyTls(call: Call, client: DbOwnClient): Promise<Reached | undefined> {
  return overTls(call, client, await opened(call));
}

/** A server that must have TLS and gave none is refused here: it is not asked anything in plain text. */
async function reached(call: Call, client: DbOwnClient): Promise<Reached> {
  const mustHaveTls = needsTls(tlsInputOf(call, { tls: false }));
  if (client.tlsAloneMs !== undefined && !mustHaveTls) {
    return besideTls(call, client, client.tlsAloneMs);
  }
  return (await onlyTls(call, client)) ?? afterNoTls(call, client, mustHaveTls);
}

function afterNoTls(call: Call, client: DbOwnClient, mustHaveTls: boolean): Promise<Reached> {
  if (mustHaveTls) {
    judged(call, { tls: false });
  }
  return withoutTls(call, client);
}

const outcome = (began: number, part: Partial<SshExecOutcome>): SshExecOutcome => ({
  exitCode: null, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, timedOut: false, durationMs: Date.now() - began, ...part,
});

function cut(text: string): { readonly text: string; readonly truncated: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= MAX_STREAM_BYTES ? { text, truncated: false } : { text: bytes.subarray(0, MAX_STREAM_BYTES).toString('utf8'), truncated: true };
}

/** The broker masks the password in it, as in every answer. Nothing here looks for it: to say "it was in there" would answer a guess. */
function shown(began: number, { exitCode, stdout, stderr }: Extract<OwnEnd, { text: unknown }>['text']): SshExecOutcome {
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
    return { status: 200, body: shown(began, end.text) };
  } catch (error) {
    await noteClosed(call, tunnel, error);
    return { status: 200, body: brokenOutcome(began, error) };
  }
}

/** How long an `ssh` whose connection broke gets to say why, before it is ended from here. A database can end the connection inside its TLS and leave `ssh` running. */
const LAST_WORDS_MS = 1_000;

async function noteClosed(call: Call, tunnel: DbTunnel, error: unknown): Promise<void> {
  if (error instanceof DbLinkError && error.reason === 'closed') {
    await withTimeout(tunnel.ended, LAST_WORDS_MS);
    await tunnel.close();
    await noteBrokenWay(call, tunnel, null);
  }
}

async function run(call: Call, client: DbOwnClient): Promise<UseActionResult> {
  const way = await reached(call, client);
  try {
    const { remember: shown } = judged(call, way.seen);
    await known(call, client, way);
    remember(call, shown);
    return await asked(call, way);
  } finally {
    await way.tunnel.close();
  }
}

/** The query, in one exec slot from the first tunnel to the end of the last. */
export function queryWithOwnClient(deps: RoadCallDeps, ctx: UseActionContext, query: RoadAsked, client: DbOwnClient): Promise<UseActionResult> {
  return inOneSlot(deps, async () => run(callOf(deps, ctx, query), client));
}
