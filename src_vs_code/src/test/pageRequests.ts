import * as http from 'node:http';

/** What a browser sends to the page of a ceremony, for the stand-in browsers of the tests. */

export interface Asked {
  method?: string;
  /** Sent as it stands, unlike the path of a URL, which is tidied up first. */
  path?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface Answered {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * One request as a browser sends it: to loopback, under the name in the URL. A real browser resolves `.localhost`
 * by itself (RFC 6761, and measured in Edge); the OS resolver under Node may not, so the address is given here.
 */
export function send(url: string, asked: Asked = {}): Promise<Answered> {
  const { host, port, pathname, search } = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, agent: false, method: asked.method ?? 'GET', path: asked.path ?? pathname + search, headers: { Host: host, ...asked.headers } },
      (response) => {
        let body = '';
        response.on('data', (chunk) => (body += String(chunk)));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }));
      },
    );
    request.on('error', reject);
    request.end(asked.body);
  });
}

export function fetchPage(url: string): Promise<Answered> {
  return send(url);
}

/** What the page's own script posts, from the page's own origin unless the test says otherwise. */
export function postResult(url: string, nonce: unknown, payload: unknown, headers: Record<string, string> = {}): Promise<Answered> {
  return send(`${url}/result?nonce=${String(nonce)}`, {
    method: 'POST',
    headers: { Origin: new URL(url).origin, ...headers },
    body: JSON.stringify(payload),
  });
}

/** The request with which the page waits to hear why it ended. Resolves when the server holds it: that is what "100 Continue" says. */
export function listenForTheEnd(url: string, nonce: unknown): Promise<{ readonly heard: Promise<string> }> {
  const { host, port, pathname } = new URL(url);
  return new Promise((held) => {
    const heard = new Promise<string>((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, agent: false, path: `${pathname}/end?nonce=${String(nonce)}`, headers: { Host: host, Expect: '100-continue' } }, (response) => {
        let body = '';
        response.on('data', (chunk) => (body += String(chunk)));
        response.on('end', () => resolve(body));
      });
      request.on('error', reject).on('continue', () => held({ heard }));
      request.end();
    });
    heard.catch(() => undefined); // cut without a word when the answer was taken
  });
}
