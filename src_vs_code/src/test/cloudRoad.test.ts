import * as assert from 'node:assert/strict';
import type * as net from 'node:net';
import { after, test } from 'node:test';
import * as tls from 'node:tls';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { type CloudRoadOptions, cloudAsk } from '../cloudRoad';
import type { HttpRequest } from '../dbHttp';
import { CA, type MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';

/** The sending to a cloud storage against a TLS server of this computer: the options are those of production, only the address and one more authority are the test's. */

const scope = cleanupScope();
after(() => scope.close());
const SKIP = { skip: NO_OPENSSL };

const HOST = 's3.eu-central-1.amazonaws.com';
const REQUEST: HttpRequest = { method: 'GET', target: '/bucket/key', headers: { Authorization: 'sentinel-signature', Host: 'one.example.test', host: 'other.example.test' } };

interface Cloud {
  readonly port: number;
  /** What came inside TLS. */
  readonly got: () => string;
  readonly connections: () => number;
  /** Resolves at the first bytes of a request. */
  readonly received: Promise<void>;
  /** Resolves when the client has ended a connection. */
  readonly ended: Promise<void>;
}

async function cloud(shows: MadeCertificate, answer: string): Promise<Cloud> {
  const got: Buffer[] = [];
  let connections = 0;
  let over = (): void => undefined;
  const ended = new Promise<void>((resolve) => { over = resolve; });
  let came = (): void => undefined;
  const received = new Promise<void>((resolve) => { came = resolve; });
  const server = tls.createServer({ key: shows.key, cert: shows.cert }, (socket) => {
    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => { got.push(chunk); socket.write(answer); came(); });
  });
  server.on('connection', (raw) => { connections += 1; raw.on('close', () => over()); });
  server.on('tlsClientError', () => undefined);
  scope.after(() => { server.close(); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { port: (server.address() as net.AddressInfo).port, got: () => Buffer.concat(got).toString('latin1'), connections: () => connections, received, ended };
}

/** The certificates of this file, made once: an authority of its own, and what it gave. */
const made = ((): (() => { readonly root: MadeCertificate; readonly good: MadeCertificate; readonly other: MadeCertificate; readonly self: MadeCertificate }) => {
  let held: { root: MadeCertificate; good: MadeCertificate; other: MadeCertificate; self: MadeCertificate } | undefined;
  return () => {
    const make = certificatesIn(scope);
    held ??= {
      root: make('root', '/CN=Made-up authority', CA), good: make('good', '/CN=good', SERVER(`DNS:${HOST}`), 'root'),
      other: make('other', '/CN=other', SERVER('DNS:other.example.test'), 'root'), self: make('self', `/CN=${HOST}`, SERVER(`DNS:${HOST}`)),
    };
    return held;
  };
})();

const asking = (port: number, over: Partial<CloudRoadOptions> = {}) =>
  cloudAsk({
    signals: [], timeoutMs: 10_000, proxyIsSet: false,
    connect: (options) => tls.connect({ ...options, host: '127.0.0.1', port, ca: [...(options.ca as string[]), made().root.cert] }),
    ...over,
  });

const reasonOf = (answer: Promise<unknown>): Promise<unknown> => answer.then(() => 'answered', (error: Error & { readonly reason?: string }) => {
  assert.doesNotMatch(error.message, /sentinel|bucket|amazonaws|example/);
  return error.reason;
});

const OK = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok';

test('the_request_goes_out_once_to_its_own_host_and_the_connection_is_ended', SKIP, async () => {
  const server = await cloud(made().good, OK);
  const answer = await asking(server.port)(HOST, REQUEST);
  assert.deepEqual([answer.status, answer.body.toString('latin1')], [200, 'ok']);
  assert.match(server.got(), /^GET \/bucket\/key HTTP\/1\.1\r\n/);
  assert.deepEqual(server.got().match(/^(?:host|connection):.*$/gim), [`Host: ${HOST}`, 'Connection: close']);
  await server.ended;
});

test('a_certificate_that_is_not_accepted_gets_no_byte_of_the_request', SKIP, async () => {
  for (const shows of [made().self, made().other]) {
    const server = await cloud(shows, OK);
    assert.equal(await reasonOf(asking(server.port)(HOST, REQUEST)), 'certificate');
    await server.ended;
    assert.deepEqual([server.connections(), server.got()], [1, '']);
  }
});

test('production_trusts_the_public_authorities_by_name_and_nothing_less', async () => {
  let given: tls.ConnectionOptions = {};
  const connect = (options: tls.ConnectionOptions): tls.TLSSocket => {
    given = options;
    const socket = new tls.TLSSocket(undefined as unknown as net.Socket);
    setImmediate(() => socket.destroy());
    return socket;
  };
  await reasonOf(asking(0, { connect })(HOST, REQUEST));
  assert.deepEqual(given, { host: HOST, port: 443, servername: HOST, ca: [...tls.rootCertificates], rejectUnauthorized: true, minVersion: 'TLSv1.2' });
});

test('a_redirect_is_an_answer_and_is_not_followed', SKIP, async () => {
  const elsewhere = await cloud(made().good, OK);
  const server = await cloud(made().good, `HTTP/1.1 307 Temporary Redirect\r\nLocation: https://127.0.0.1:${elsewhere.port}/\r\nContent-Length: 0\r\n\r\n`);
  assert.equal((await asking(server.port)(HOST, REQUEST)).status, 307);
  assert.deepEqual([server.connections(), elsewhere.connections()], [1, 0]);
});

test('an_answer_ends_at_its_limits', SKIP, async () => {
  const huge = (method: string, atMost?: number) => async (): Promise<unknown> => {
    const server = await cloud(made().good, 'HTTP/1.1 200 OK\r\nContent-Length: 4194305\r\n\r\n');
    return reasonOf(asking(server.port)(HOST, { ...REQUEST, method, atMost }));
  };
  assert.equal(await huge('HEAD')(), 'answered');
  assert.equal(await huge('GET')(), 'too-large');
  assert.equal(await huge('GET', 5_000_000)(), 'too-large');
  const silent = await cloud(made().good, '');
  assert.equal(await reasonOf(asking(silent.port, { timeoutMs: 300 })(HOST, REQUEST)), 'timeout');
  await silent.ended;
});

test('an_abort_ends_the_socket_and_one_that_came_before_opens_none', SKIP, async () => {
  const server = await cloud(made().good, 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n');
  const stop = new AbortController();
  const answer = reasonOf(asking(server.port, { signals: [stop.signal] })(HOST, REQUEST));
  await Promise.race([server.received, answer]);
  stop.abort();
  assert.equal(await answer, 'aborted');
  await server.ended;
  const connect = (): tls.TLSSocket => assert.fail('a connection was opened');
  assert.equal(await reasonOf(asking(server.port, { signals: [stop.signal], connect })(HOST, REQUEST)), 'aborted');
});

test('a_failed_connection_says_that_no_proxy_is_used_only_when_one_is_set', SKIP, async () => {
  const words = (proxyIsSet: boolean): Promise<string> => asking(1, { proxyIsSet })(HOST, REQUEST).then(() => '', (error: Error) => error.message);
  assert.match(await words(true), /^No secure connection .* uses no proxy\.$/);
  assert.doesNotMatch(await words(false), /proxy/);
});
