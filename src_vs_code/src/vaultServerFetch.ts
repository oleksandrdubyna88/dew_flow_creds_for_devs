import * as http from 'node:http';
import * as https from 'node:https';
import { Duplex, Readable, finished, pipeline } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import * as tls from 'node:tls';
import * as zlib from 'node:zlib';

/**
 * Every request to a vault server goes through here, so that the key of the connection is agreed with a post-quantum
 * group when both ends have one (#644). What somebody records today cannot then be opened with a later quantum computer.
 *
 * <p><b>Why not `fetch`.</b> Measured in VS Code 1.151: its `fetch` offers X25519, P-256 and P-384 only, and there is no
 * option for it. `https.request` takes the groups with the request. With the request, NOT with an agent: behind
 * `http.proxy` VS Code puts its own agent in the place of ours, and the groups would go with it. And never
 * `tls.DEFAULT_ECDH_CURVE`, which is the whole extension host's, other extensions' too.</p>
 *
 * <p><b>No second, weaker try.</b> The server chooses from one offer: one without the group, or that prefers another, answers with
 * X25519 as before. A connection that BREAKS is reported and not repeated without the group: whoever can break it could
 * otherwise choose the weaker kind for everybody.</p>
 *
 * <p>An editor whose runtime does not know the group goes the same way, with the groups that its runtime offers by itself.</p>
 */

/** What is offered, best first: the hybrid group, then what `fetch` offers. */
const GROUPS = 'X25519MLKEM768:X25519:P-256:P-384';

/** What the callers use of a request. */
export interface VaultRequest {
  readonly method?: string;
  readonly headers?: RequestInit['headers'];
  readonly body?: string;
  readonly signal?: AbortSignal;
}

/** Asked once: a runtime that does not know one group refuses the whole list. */
let offered: { readonly ecdhCurve?: string } | undefined;

function groupsOffered(): { readonly ecdhCurve?: string } {
  offered ??= accepted(GROUPS) ? { ecdhCurve: GROUPS } : {};
  return offered;
}

function accepted(groups: string): boolean {
  try {
    tls.createSecureContext({ ecdhCurve: groups });
    return true;
  } catch {
    return false;
  }
}

/** A request to the vault server at `url`. Answers and fails as `fetch` does, except that it is not sent on to another address. */
export async function vaultServerFetch(url: string, init: VaultRequest = {}): Promise<Response> {
  const at = new URL(url);
  return notRedirected(staysWithFetch(at) ? await fetch(url, { ...init, redirect: 'manual' }) : await answered(url, init), at);
}

/** An `http` address, and one with a name or a password in it: `fetch` refuses that one, `https` would send them. */
function staysWithFetch(url: URL): boolean {
  return url.protocol !== 'https:' || url.username !== '' || url.password !== '';
}

/** How a caller reaches the server. An object, so that a test can answer in the server's place. */
export const serverLink = { fetch: vaultServerFetch };

const REDIRECTS: readonly number[] = [301, 302, 303, 307, 308];

/**
 * A vault server never redirects; a sign-in page in front of it does, and nginx does from `http` to `https`. Followed, the
 * request went on without its token and ended in "sign in again", or a whole vault went to an address nobody saved.
 */
function notRedirected(response: Response, from: URL): Response {
  const location = response.headers.get('location');
  if (location === null || !REDIRECTS.includes(response.status)) {
    return response;
  }
  void response.body?.cancel();
  throw new Error(redirectText(from, location));
}

function redirectText(from: URL, location: string): string {
  const to = new URL(URL.canParse(location, from.href) ? location : '', from);
  // Only the origin: the address of a sign-in page can carry tokens.
  return wantsHttps(from, to)
    ? `it answers over https only. Use the address ${to.origin}`
    : `it redirects to ${to.origin}, and a vault server does not redirect. Check its address, or the proxy in front of it`;
}

function wantsHttps(from: URL, to: URL): boolean {
  return from.protocol === 'http:' && to.protocol === 'https:' && to.hostname === from.hostname;
}

function answered(url: string, init: VaultRequest): Promise<Response> {
  const body = init.body === undefined ? undefined : Buffer.from(init.body, 'utf8');
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method: init.method ?? 'GET',
      headers: headersFor(init, body),
      signal: init.signal,
      rejectUnauthorized: true, // said here, so that neither a proxy agent nor the environment decides it
      ...groupsOffered(),
    });
    // `https` says `AbortError` for every end of a signal; the callers tell a timeout by the signal's own reason.
    request.on('error', (error) => reject(init.signal?.aborted === true ? reasonOf(init.signal) : error));
    request.on('response', (answer) => (answer.socket instanceof tls.TLSSocket ? resolve(asResponse(answer, init.signal)) : refusedByProxy(answer)));
    // A proxy that refuses answers in plain text, and VS Code hands that on as the answer of the server. Taken for one,
    // a 404 would say that there is no vault, and a 403 could say that the account is switched off.
    const refusedByProxy = (answer: http.IncomingMessage): void => {
      answer.destroy();
      reject(new Error(`a proxy on the way refused the connection (HTTP ${answer.statusCode})`));
    };
    request.end(body);
  });
}

/** A body that is still being read when the signal fires, the unpacked one too: its reader is told the reason, not "connection reset". */
function endedBy(body: Readable, signal: AbortSignal | undefined): Readable {
  if (signal !== undefined) {
    const stop = (): void => void body.destroy(reasonOf(signal));
    signal.addEventListener('abort', stop, { once: true });
    finished(body, () => signal.removeEventListener('abort', stop));
  }
  return body;
}

function reasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('The request was cancelled.');
}

/** A `Headers` handed to `https` as it is would send none of them. */
function headersFor(init: VaultRequest, body: Buffer | undefined): Record<string, string> {
  const headers = new Headers(init.headers);
  headers.set('Accept-Encoding', 'gzip, br');
  if (body !== undefined) {
    headers.set('Content-Length', String(body.length));
  }
  return Object.fromEntries(headers);
}

const WITHOUT_BODY: readonly number[] = [204, 205, 304];

/** How much of a body waits for its reader, in BYTES: the runtime of an older VS Code counts pieces, and a whole backup would fit. */
const QUEUE = new ByteLengthQueuingStrategy({ highWaterMark: 64 * 1024 });

function asResponse(answer: http.IncomingMessage, signal: AbortSignal | undefined): Response {
  const status = answer.statusCode ?? 0;
  const head = { status, statusText: answer.statusMessage, headers: receivedHeaders(answer) };
  if (WITHOUT_BODY.includes(status)) {
    answer.resume(); // read to its end, or the connection is never used again
    return new Response(null, head);
  }
  // Streamed, never collected: a server backup is larger than the memory it would need.
  const body = Readable.toWeb(endedBy(decoded(answer), signal), { strategy: QUEUE });
  return new Response(body as NodeReadableStream<Uint8Array> as ReadableStream<Uint8Array>, head);
}

function receivedHeaders(answer: http.IncomingMessage): Headers {
  const headers = new Headers();
  for (let at = 0; at < answer.rawHeaders.length; at += 2) {
    headers.append(answer.rawHeaders[at], answer.rawHeaders[at + 1]);
  }
  return headers;
}

const DECODERS = new Map<string, () => Duplex>([
  ['gzip', () => zlib.createGunzip()],
  ['br', () => zlib.createBrotliDecompress()],
]);

function decoded(answer: http.IncomingMessage): Readable {
  const { 'content-encoding': encoding = '' } = answer.headers;
  const decoder = DECODERS.get(encoding.toLowerCase())?.();
  // `pipeline`, not `pipe`: an answer that breaks off fails its reader, and a reader that stops ends the connection.
  return decoder === undefined ? answer : pipeline(answer, decoder, () => undefined);
}
