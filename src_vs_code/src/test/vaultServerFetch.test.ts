import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import * as http from 'node:http';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import * as zlib from 'node:zlib';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { vaultServerFetch } from '../vaultServerFetch';
import { CA, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';

/** `vaultServerFetch` against a real TLS server on loopback: what its callers relied on `fetch` for, and what it must never do. */

/** An answer that never ends, sent as it is or compressed. */
function endless(packed: boolean, closed: () => void): http.RequestListener {
  return (request, response) => {
    const gzip = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH });
    gzip.pipe(response.setHeader('Content-Encoding', packed ? 'gzip' : 'identity') as http.ServerResponse, { end: false });
    const more = setInterval(() => (packed ? gzip : response).write(Buffer.alloc(1000, 'x')), 2);
    request.socket.once('close', () => {
      clearInterval(more);
      closed();
    });
  };
}

/** A connection goes back to the pool a moment after its answer. */
async function connectionIsFree(): Promise<void> {
  for (const until = Date.now() + 2000; Object.keys(https.globalAgent.freeSockets).length === 0 && Date.now() < until; ) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function readOneAndCancel(signal: AbortSignal): Promise<void> {
  const { body } = await vaultServerFetch(`${base}/backup`, { signal });
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  assert.equal((await reader.read()).done, false);
  await reader.cancel();
}

const scope = cleanupScope();
const skip = NO_OPENSSL;
let server: https.Server;
let base = '';
let answer: http.RequestListener = () => undefined;
let connections = 0;

before(async () => {
  if (skip !== false) {
    return;
  }
  const make = certificatesIn(scope);
  const ca = make('ca', '/CN=throwaway test CA', CA);
  https.globalAgent.options.ca = ca.cert;
  server = https.createServer(make('server', '/CN=vault', SERVER('IP:127.0.0.1'), 'ca'), (request, response) => answer(request, response));
  server.on('connection', () => (connections += 1));
  base = await listening(server);
});

after(() => {
  delete https.globalAgent.options.ca;
  https.globalAgent.destroy();
  scope.close();
  server?.closeAllConnections();
  server?.close();
});

async function listening(on: http.Server | https.Server): Promise<string> {
  on.listen(0, '127.0.0.1');
  await once(on, 'listening');
  return `${on instanceof https.Server ? 'https' : 'http'}://127.0.0.1:${(on.address() as AddressInfo).port}`;
}

test('a conditional write arrives whole, and its answer comes back with every header', { skip }, async () => {
  const arrived: { headers?: http.IncomingHttpHeaders; body?: string } = {};
  answer = (request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      Object.assign(arrived, { headers: request.headers, body: Buffer.concat(parts).toString('utf8') });
      response.setHeader('ETag', '"8"').setHeader('Content-Encoding', 'gzip').end(zlib.gzipSync('{"ok":"да"}'));
    });
  };

  const response = await vaultServerFetch(`${base}/api/vault`, { method: 'PUT', headers: new Headers({ Authorization: 'Bearer t', 'If-Match': '"7"' }), body: 'сейф 🔑' });

  assert.equal(arrived.body, 'сейф 🔑');
  assert.deepEqual([arrived.headers?.authorization, arrived.headers?.['if-match'], arrived.headers?.['content-length']], ['Bearer t', '"7"', '13']);
  assert.deepEqual([response.status, response.headers.get('etag'), await response.json()], [200, '"8"', { ok: 'да' }]);
});

test('an answer without a body is an answer, and the next request uses the same connection', { skip }, async () => {
  const sockets = new Set<unknown>();
  for (const status of [204, 304, 204]) {
    answer = (request, response) => {
      sockets.add(request.socket);
      response.writeHead(status).end();
    };
    const response = await vaultServerFetch(`${base}/api/vault`);
    assert.deepEqual([response.status, response.body], [status, null]);
    await connectionIsFree();
  }
  assert.equal(sockets.size, 1);
});

test('a broken connection is reported after one try: nobody can push the connection to a weaker kind by breaking it', { skip }, async () => {
  let tries = 0;
  const breaking = http.createServer().on('connection', (socket) => {
    tries += 1;
    socket.destroy();
  });
  const at = (await listening(breaking)).replace('http:', 'https:');
  await assert.rejects(vaultServerFetch(`${at}/api/vault`, { headers: { Authorization: 'Bearer t' } }));
  breaking.close();
  assert.equal(tries, 1);
});

test('a redirect is refused in words, and neither the token nor the vault goes on', { skip }, async () => {
  const requests: string[] = [];
  const sendTo = (location: string): void => {
    answer = (request, response) => {
      requests.push(request.url ?? '');
      response.writeHead(307, { Location: location }).end();
    };
  };
  const put = (): Promise<Response> => vaultServerFetch(`${base}/api/vault`, { method: 'PUT', headers: { Authorization: 'Bearer t' }, body: 'vault' });

  sendTo('https://login.example.test/page?token=abc');
  await assert.rejects(put(), (error: Error) => /redirects to https:\/\/login\.example\.test, /.test(error.message) && !error.message.includes('abc'));
  sendTo('/login');
  await assert.rejects(put(), /does not redirect/);
  assert.deepEqual(requests, ['/api/vault', '/api/vault']);

  const plain = http.createServer((_request, response) => response.writeHead(301, { Location: `${base}/api/vault` }).end());
  await assert.rejects(vaultServerFetch(`${await listening(plain)}/api/vault`), new RegExp(`over https only. Use the address ${base}$`));
  plain.close();
  assert.equal(requests.length, 2, 'the request was sent on from http');
});

test('a name and a password in the address are refused before anything is sent', { skip }, async () => {
  const was = connections;
  await assert.rejects(vaultServerFetch(`${base.replace('https://', 'https://me:secret@')}/api/vault`), TypeError);
  assert.equal(connections, was);
});

test('a timeout has its own name before the answer and in the middle of it, and an answer that breaks off is an error', { skip }, async () => {
  answer = (request, response) => {
    if (request.url !== '/silent') {
      response.writeHead(200, { 'Content-Length': '1000' }).write('part');
    }
    if (request.url === '/breaks') {
      setTimeout(() => request.socket.destroy(), 20);
    }
  };
  const timedOut = { name: 'TimeoutError' };
  await assert.rejects(vaultServerFetch(`${base}/silent`, { signal: AbortSignal.timeout(50) }), timedOut);
  await assert.rejects(vaultServerFetch(`${base}/silent`, { signal: AbortSignal.abort(new DOMException('over', 'TimeoutError')) }), timedOut);
  await assert.rejects((await vaultServerFetch(`${base}/stalls`, { signal: AbortSignal.timeout(300) })).text(), timedOut);
  await assert.rejects((await vaultServerFetch(`${base}/breaks`)).text());
});

test('a compressed body is read no faster than its reader takes it, and a timeout ends it after the server has sent all', { skip }, async () => {
  const size = 64 * 1024 * 1024;
  const packed = zlib.gzipSync(Buffer.alloc(size));
  answer = (_request, response) => response.writeHead(200, { 'Content-Encoding': 'gzip' }).end(packed);

  const deadline = new AbortController();
  const reader = ((await vaultServerFetch(`${base}/backup`, { signal: deadline.signal })).body as ReadableStream<Uint8Array>).getReader();
  let read = (await reader.read()).value?.byteLength ?? 0;
  await new Promise((resolve) => setTimeout(resolve, 200)); // what would be unpacked ahead of the reader is unpacked by now
  deadline.abort(new DOMException('over', 'TimeoutError'));
  await assert.rejects(async () => {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      read += next.value.byteLength;
    }
  }, { name: 'TimeoutError' });

  assert.ok(read < size / 8, `${read} bytes were waiting for a reader that took one piece`);
});

test('a download that is cancelled ends the connection, also a compressed one, and nothing stays on the signal', { skip }, async () => {
  const { signal } = new AbortController();
  for (const packed of [false, true]) {
    const closed = new Promise<void>((resolve) => (answer = endless(packed, resolve)));
    await readOneAndCancel(signal);
    await closed;
  }
  assert.equal(getEventListeners(signal, 'abort').length, 0);
});
