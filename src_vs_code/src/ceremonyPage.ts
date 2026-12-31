import * as crypto from 'node:crypto';
import type * as http from 'node:http';

/** How long a browser keeps the cookie of `CeremonyPage`: longer than any ceremony lasts. */
const COOKIE_SECONDS = 10 * 60;
/** How long the last words to a page may take to be written before its connection is cut. */
const LAST_WORDS_MS = 1000;
const TEXT = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };

export interface CeremonyPageOptions {
  /** `<rp id>:<port>`, as the browser is sent there: the only name the page answers to. */
  readonly host: string;
  /** Unguessable path segment: without it another local process cannot even fetch the page. */
  readonly pathToken: string;
  /** Stands in the page and nowhere else: an answer has to name it. */
  readonly nonce: string;
  readonly html: string;
  /** Why the ceremony ends when a second browser or program asks for the page. */
  readonly openedAgain: () => Error;
}

/**
 * The page of one security-key ceremony, and the one answer it may give.
 *
 * <p>The first browser that asks for the page gets a cookie with it, and only that browser gets the page again: a
 * reload is a normal thing to do while the system's prompt is open. Anyone else who asks has read the address
 * somewhere, and from then on nobody can tell which of the two will answer — so the ceremony ends, whichever came
 * first.</p>
 *
 * <p>A request is compared as text and never parsed as a URL, because `new URL` throws for some of them, and an
 * error thrown here belongs to nobody. Pure of `vscode`.</p>
 */
export class CeremonyPage {
  /** What the page posted. Rejects with the reason given to `end`. */
  readonly answer: Promise<string>;
  private readonly cookie = `ceremony=${crypto.randomBytes(24).toString('base64url')}`;
  private readonly routes: ReadonlyMap<string, (req: http.IncomingMessage, res: http.ServerResponse) => void>;
  private served = false;
  /** It ended, or its one answer is taken: a later answer is refused, so no page says "done" when nobody took it. */
  private over = false;
  /** The pages that want to hear why it ended: a request each, answered only then. */
  private readonly listening = new Set<http.ServerResponse>();
  /** Why it ended, on its way to a page: the one thing `close` waits for. */
  private readonly lastWords: http.ServerResponse[] = [];
  private resolve: (body: string) => void = () => undefined;
  private reject: (reason: Error) => void = () => undefined;

  constructor(
    private readonly server: http.Server,
    private readonly options: CeremonyPageOptions,
  ) {
    this.answer = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    // It can end before anyone waits for it: while the browser is still being opened.
    this.answer.catch(() => undefined);
    this.routes = new Map([
      [`GET /${options.pathToken}`, (req, res) => this.servePage(req, res)],
      [`POST /${options.pathToken}/result?nonce=${options.nonce}`, (req, res) => this.takeAnswer(req, res)],
      [`GET /${options.pathToken}/end?nonce=${options.nonce}`, (_req, res) => void this.listening.add(res.once('close', () => this.listening.delete(res)))],
    ]);
    server.on('request', (req, res) => this.handle(req, res));
  }

  /** Over, now: whoever waits for the answer hears `reason` at once, whatever a browser still holds open. The page hears it too. */
  end(reason: Error): void {
    if (!this.over) {
      this.listening.forEach((res) => this.sayLast(res, 200, reason)); // once, and not after its answer was taken
    }
    this.over = true;
    this.reject(reason);
    this.close();
  }

  /** No new connection, and the open ones are cut — once the last words are written, or cannot be. */
  close(): void {
    const cut = (): void => this.server.closeAllConnections();
    this.server.close();
    void Promise.all(this.lastWords.map(written)).then(cut);
    setTimeout(cut, LAST_WORDS_MS).unref();
  }

  private sayLast(res: http.ServerResponse, status: number, reason: Error): void {
    this.lastWords.push(res);
    res.writeHead(status, TEXT).end(reason.message);
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const route = this.routes.get(`${req.method} ${req.url}`);
    if (route === undefined || req.headers.host !== this.options.host) {
      res.writeHead(404).end();
      return;
    }
    route(req, res);
  }

  private servePage(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (this.served && !this.isFirstReader(req)) {
      const reason = this.options.openedAgain();
      this.sayLast(res, 410, reason);
      this.end(reason); // before anyone can answer
      return;
    }
    this.served = true;
    res
      .writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${this.cookie}; Path=/${this.options.pathToken}; Max-Age=${COOKIE_SECONDS}; HttpOnly; SameSite=Lax`,
      })
      .end(this.options.html);
  }

  private isFirstReader(req: http.IncomingMessage): boolean {
    return (req.headers.cookie ?? '').split('; ').includes(this.cookie);
  }

  private takeAnswer(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.headers.origin !== `http://${this.options.host}`) {
      res.writeHead(403).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (this.over) {
        res.writeHead(410).end();
        return;
      }
      this.over = true;
      // Only once the 204 is on its way, so that the page and VS Code say the same about how it ended.
      res.once('finish', () => this.resolve(Buffer.concat(chunks).toString('utf8')));
      res.writeHead(204).end();
    });
  }
}

function written(res: http.ServerResponse): Promise<void> {
  return res.closed ? Promise.resolve() : new Promise((resolve) => res.once('close', resolve));
}
