import * as net from 'node:net';
import type { Duplex } from 'node:stream';
import * as tls from 'node:tls';
import type { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import type { MadeCertificate } from './dbCertWorld';

/** A ClickHouse of the tests: it answers `/ping`, checks the login, and can lie in any answer (issue #519, step 3). */

export const PASSWORD = 'pw-of-the-entry';

export interface ClickhouseServer {
  /** The certificate it shows; without one it has no TLS and ends such a connection at once, as ClickHouse does. */
  shows?: MadeCertificate;
  /** What it answers `/ping` with. */
  greets: string;
  /** What it answers a query with after a good login. */
  raw: Buffer | string;
  /** Ends the connection after `raw`. */
  hangsUp: boolean;
  /** The requests it got, each its first line, its headers by small letters, and its body. */
  readonly asked: { readonly line: string; readonly headers: Readonly<Record<string, string>>; readonly body: string }[];
  /** All bytes that came, over TLS or not. */
  readonly got: Buffer[];
  readonly port: number;
}

export const answerOf = (body: string, status = '200 OK', headers = ''): string => `HTTP/1.1 ${status}\r\n${headers}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
const PING = 'HTTP/1.1 200 OK\r\nConnection: Keep-Alive\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nOk.\n\r\n0\r\n\r\n';

/** The whole requests in `held`, and the rest. */
function requestsIn(held: string, requests: ClickhouseServer['asked'] = []): { readonly requests: ClickhouseServer['asked']; readonly rest: string } {
  const at = held.indexOf('\r\n\r\n');
  const [line, ...lines] = held.slice(0, Math.max(at, 0)).split('\r\n');
  const headers: Record<string, string> = Object.fromEntries([['content-length', '0'], ...lines.map((one) => [one.slice(0, one.indexOf(':')).toLowerCase(), one.slice(one.indexOf(':') + 2)])]);
  const end = at + 4 + Number(headers['content-length']);
  return at < 0 || held.length < end ? { requests, rest: held } : requestsIn(held.slice(end), [...requests, { line, headers, body: held.slice(at + 4, end) }]);
}

function serve(server: ClickhouseServer, stream: Duplex): void {
  let held = '';
  const replyTo = ({ line, headers }: ClickhouseServer['asked'][number]): Buffer | string => {
    if (line.startsWith('GET /ping ')) {
      return server.greets;
    }
    return headers['x-clickhouse-key'] === PASSWORD ? server.raw : answerOf('Code: 516. DB::Exception: app: Authentication failed', '403 Forbidden');
  };
  stream.on('error', () => undefined);
  stream.on('data', (chunk: Buffer) => {
    server.got.push(chunk);
    const { requests, rest } = requestsIn(held + chunk.toString('latin1'));
    held = rest;
    for (const request of requests) {
      server.asked.push(request);
      stream.write(replyTo(request));
      if (server.hangsUp && request.line.startsWith('POST')) {
        stream.end();
      }
    }
  });
}

const TLS_HANDSHAKE = 0x16;

function connected(server: ClickhouseServer, socket: net.Socket, first: Buffer): void {
  const isTls = first[0] === TLS_HANDSHAKE;
  if (isTls !== (server.shows !== undefined)) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return;
  }
  socket.pause();
  socket.unshift(first);
  serve(server, server.shows === undefined ? socket.resume() : new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext(server.shows) }));
}

/** Starts one; the scope closes it. */
export async function clickhouseServer(scope: ReturnType<typeof cleanupScope>, shows?: MadeCertificate): Promise<ClickhouseServer> {
  const listener = net.createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', (first: Buffer) => connected(server, socket, first));
  });
  scope.after(() => listener.close());
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const server: ClickhouseServer = { shows, greets: PING, raw: answerOf('{"data":[[1]]}\n'), hangsUp: false, asked: [], got: [], port: (listener.address() as net.AddressInfo).port };
  return server;
}
