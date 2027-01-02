import * as assert from 'node:assert/strict';
import { once } from 'node:events';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import * as tls from 'node:tls';
import * as vscode from 'vscode';

import { cleanupScope } from '../../../scripts/lib/leftovers.cjs';
import { vaultServerFetch } from '../../vaultServerFetch';
import { CA, SERVER, certificatesIn } from '../dbCertWorld';

/**
 * The connection to a vault server inside the real editor (#644). Only here is it VS Code's own `https` that answers: it puts a proxy
 * agent and its own certificate rules into every request, and it is the runtime that has, or has not, the post-quantum group.
 */

const HYBRID = 'X25519MLKEM768';

/** In the editor's Node, and not yet in the type package of this repository. */
const trust = tls as unknown as { getCACertificates(kind: 'default'): string[]; setDefaultCACertificates(certificates: string[]): void };

interface Loopback {
  readonly port: number;
  readonly requests: () => number;
}

async function opened(server: http.Server | https.Server, closing: (() => void)[]): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closing.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as net.AddressInfo).port;
}

/** A proxy that refuses with `refusal`, or connects every name to `port()`. */
function proxyTo(port: () => number, refusal: () => number | undefined): http.Server {
  return http.createServer().on('connect', (_request, client: net.Socket) => {
    const status = refusal();
    if (status !== undefined) {
      client.end(`HTTP/1.1 ${status} Refused\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    const server = net.connect(port(), '127.0.0.1', () => {
      client.write('HTTP/1.1 200 OK\r\n\r\n');
      server.pipe(client).pipe(server);
    });
    server.on('error', () => client.destroy());
    client.on('error', () => server.destroy());
  });
}

async function editorSetting(name: string, value: unknown): Promise<void> {
  await vscode.workspace.getConfiguration('http').update(name, value, vscode.ConfigurationTarget.Global);
}

export async function theServerLinkIsPostQuantum(): Promise<void> {
  const scope = cleanupScope();
  const closing: (() => void)[] = [() => scope.close()];
  try {
    const make = certificatesIn(scope);
    const ca = make('ca', '/CN=throwaway test CA', CA);
    const trusted = make('server', '/CN=vault', SERVER('IP:127.0.0.1,DNS:vault.example.test'), 'ca');
    // For the whole runtime, not for an agent: behind a proxy the editor uses its own one.
    const known = trust.getCACertificates('default');
    trust.setDefaultCACertificates([...known, ca.cert]);
    closing.push(() => trust.setDefaultCACertificates(known));
    const serve = async (pair: { key: string; cert: string }, ecdhCurve?: string): Promise<Loopback> => {
      let requests = 0;
      const options = { key: pair.key, cert: pair.cert, ...(ecdhCurve === undefined ? {} : { ecdhCurve }) };
      const port = await opened(https.createServer(options, (_request, response) => response.end(`${(requests += 1)}`)), closing);
      return { port, requests: () => requests };
    };
    await direct(await serve(trusted, HYBRID), await serve(trusted, 'X25519'));
    await behindAProxy(await serve(trusted, HYBRID), await serve(make('other', '/CN=vault', SERVER('DNS:vault.example.test'))), closing);
  } finally {
    closing.reverse().forEach((close) => close());
    await editorSetting('proxy', undefined);
    await editorSetting('proxyStrictSSL', undefined);
  }
}

async function direct(hybridOnly: Loopback, classicalOnly: Loopback): Promise<void> {
  assert.equal((await vaultServerFetch(`https://127.0.0.1:${hybridOnly.port}/`)).status, 200, 'a server with the post-quantum group only');
  assert.equal((await vaultServerFetch(`https://127.0.0.1:${classicalOnly.port}/`)).status, 200, 'a server without the group');
}

async function behindAProxy(hybridOnly: Loopback, untrusted: Loopback, closing: (() => void)[]): Promise<void> {
  let to = hybridOnly;
  let refusal: number | undefined;
  const proxy = await opened(proxyTo(() => to.port, () => refusal), closing);
  await editorSetting('proxyStrictSSL', false);
  await editorSetting('proxy', `http://127.0.0.1:${proxy}`);
  // The name exists nowhere, so an answer can only have come through the proxy; until the editor has taken the setting there is none.
  const through = (port: number): Promise<Response> => vaultServerFetch(`https://vault.example.test:${port}/`, { signal: AbortSignal.timeout(5000) });
  const until = Date.now() + 15_000;
  let status = 0;
  while (status !== 200 && Date.now() < until) {
    status = await through(8443).then((response) => response.status, () => new Promise<number>((resolve) => setTimeout(resolve, 100, 0)));
  }
  assert.equal(status, 200, 'through a proxy, to a server with the post-quantum group only');

  to = untrusted;
  await assert.rejects(through(8444), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }, 'an unknown certificate was accepted');
  assert.equal(untrusted.requests(), 0, 'a request reached a server with an unknown certificate');

  refusal = 404; // for a vault "404" means: there is none yet
  await assert.rejects(through(8445), /a proxy on the way refused the connection \(HTTP 404\)/);
}
