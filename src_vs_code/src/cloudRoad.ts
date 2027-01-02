import * as tls from 'node:tls';
import type { CloudAsk } from './cloudClient';
import { DbProbeError, type DbProbeFailure, limited } from './dbCertProbe';
import { type HttpAnswer, type HttpRequest, MAX_BODY, askHttp } from './dbHttp';
import { DbLink, DbLinkError, type DbLinkFailure } from './dbLink';

/**
 * The way from this computer to a cloud storage (issue #519, step 4): straight over HTTPS, one connection for one request, no redirect. Pure: no `vscode`.
 *
 * <p>Nothing is sent before the certificate has been accepted, and only a public authority is: VS Code adds the computer's own certificates to the default
 * list and patches `node:https`, so neither is used. The setting for self-signed certificates is not asked here, on purpose.</p>
 */

export interface CloudRoadOptions {
  /** Any of them ends the request. */
  readonly signals: readonly AbortSignal[];
  /** For the whole of one request: the connection, the question and the answer. */
  readonly timeoutMs: number;
  /** VS Code's `http.proxy` or `HTTPS_PROXY` is set: a failed connection then says that it is not used. */
  readonly proxyIsSet: boolean;
  /** The TLS connection, that of Node unless a server on this computer stands in for the provider. */
  readonly connect?: (options: tls.ConnectionOptions) => tls.TLSSocket;
}

export type CloudRoadFailure = 'no-connection' | 'certificate' | 'timeout' | 'aborted' | 'cut-off' | 'too-large' | 'not-http' | 'not-sent';

const FAILURES: Readonly<Record<CloudRoadFailure, string>> = {
  'no-connection': 'No secure connection to the cloud storage could be made.',
  certificate: 'The certificate shown for the cloud storage is not a valid one of a public authority, so nothing was sent: a company proxy or a security program may be reading the traffic.',
  timeout: 'The cloud storage did not answer in time.',
  aborted: 'The request to the cloud storage was cancelled.',
  'cut-off': 'The connection to the cloud storage ended before its answer was complete.',
  'too-large': 'The answer of the cloud storage is larger than an agent can be given.',
  'not-http': 'What answered in place of the cloud storage did not speak HTTP as it should.',
  'not-sent': 'The request holds something that cannot be sent to the cloud storage.',
};
const NO_PROXY = ' A proxy is set on this computer, but cloud storage connects straight over HTTPS and uses no proxy.';

/** Its words are all ours: what the server or Node says can hold a part of the request. */
export class CloudRoadError extends Error {
  constructor(readonly reason: CloudRoadFailure, more = '') {
    super(FAILURES[reason] + more);
    this.name = 'CloudRoadError';
  }
}

const OF_LIMITS: Readonly<Partial<Record<DbProbeFailure, CloudRoadFailure>>> = { timeout: 'timeout', aborted: 'aborted' };
const OF_LINK: Readonly<Record<DbLinkFailure, CloudRoadFailure>> = { closed: 'cut-off', 'not-the-protocol': 'not-http', 'too-large': 'too-large' };

function reasonOf(error: unknown): CloudRoadFailure {
  if (error instanceof DbLinkError) {
    return OF_LINK[error.reason];
  }
  return (error instanceof DbProbeError ? OF_LIMITS[error.reason] : undefined) ?? 'not-sent';
}

const asRoadError = (error: unknown): CloudRoadError => (error instanceof CloudRoadError ? error : new CloudRoadError(reasonOf(error)));

const tlsOptions = (host: string): tls.ConnectionOptions => ({
  host,
  port: 443,
  servername: host,
  ca: [...tls.rootCertificates],
  rejectUnauthorized: true,
  minVersion: 'TLSv1.2',
});

/** Node names the reason in `authorizationError` when it was the certificate; any other end comes before one was judged. */
const handshakeError = (socket: tls.TLSSocket, proxyIsSet: boolean): CloudRoadError =>
  socket.authorizationError ? new CloudRoadError('certificate') : new CloudRoadError('no-connection', proxyIsSet ? NO_PROXY : '');

/** Resolves when the certificate has been accepted, and only then. */
function accepted(socket: tls.TLSSocket, proxyIsSet: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = (): void => reject(handshakeError(socket, proxyIsSet));
    socket.once('secureConnect', () => (socket.authorized ? resolve() : fail()));
    socket.on('error', fail); // it stays: an error nobody listens to would end the process
    socket.once('close', fail);
  });
}

const OURS: readonly string[] = ['host', 'connection'];

/** The host is the one the connection was made to, whatever the request says and however it spells it. */
const closing = (host: string, request: HttpRequest): HttpRequest => ({
  ...request,
  headers: { ...Object.fromEntries(Object.entries(request.headers ?? {}).filter(([name]) => !OURS.includes(name.toLowerCase()))), Host: host, Connection: 'close' },
  atMost: Math.min(request.atMost ?? MAX_BODY, MAX_BODY),
});

async function asked(socket: tls.TLSSocket, host: string, request: HttpRequest, proxyIsSet: boolean): Promise<HttpAnswer> {
  await accepted(socket, proxyIsSet);
  return askHttp(new DbLink(socket), closing(host, request));
}

/** The sending of production. Every failure is a {@link CloudRoadError}; the socket is ended in every case. */
export function cloudAsk({ signals, timeoutMs, proxyIsSet, connect = tls.connect }: CloudRoadOptions): CloudAsk {
  return async (host, request) => {
    if (signals.some((signal) => signal.aborted)) {
      throw new CloudRoadError('aborted');
    }
    let socket: tls.TLSSocket | undefined;
    try {
      socket = connect(tlsOptions(host));
      return await limited(asked(socket, host, request, proxyIsSet), { signals, timeoutMs });
    } catch (error) {
      throw asRoadError(error);
    } finally {
      socket?.destroy();
    }
  };
}
