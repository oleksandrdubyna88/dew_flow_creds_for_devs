import type * as http from 'node:http';

/** What the only request that counts begins with. */
const REDIRECT = 'GET /?';
const TIMEOUT_MS = 5 * 60_000;

export interface CallbackResult {
  code: string;
}

export interface PendingCallback {
  /** Google's answer. Settles when the browser's page is written, or its connection is gone. */
  readonly answer: Promise<CallbackResult>;
  /** Over, now: whoever waits for the answer hears `reason` at once. */
  end(reason: Error): void;
}

/** What the browser is shown, and how the sign-in ends — not at all for a stray request. */
interface Verdict {
  readonly page: string;
  readonly outcome?: CallbackResult | Error;
}

/**
 * Google's redirect, on a listener that any local program can also reach. Google sends the browser to `/?…` and
 * nowhere else, so everything else is a 404 and the wait goes on. A target is compared as text and never parsed as
 * a URL, because `new URL` throws for some of them, and an error thrown here belongs to nobody. Pure of `vscode`.
 */
export function waitForCallback(server: http.Server, expectedState: string, timeoutMs = TIMEOUT_MS): PendingCallback {
  let succeed: (result: CallbackResult) => void = () => undefined;
  let end: (reason: Error) => void = () => undefined;
  const answer = new Promise<CallbackResult>((resolve, reject) => {
    succeed = resolve;
    end = reject;
  });
  // It can end before anyone waits for it: while the browser is still being opened.
  answer.catch(() => undefined);
  const timer = setTimeout(
    () => end(new Error('Timed out waiting for the Google sign-in redirect (5 minutes).')),
    timeoutMs,
  );
  answer.finally(() => clearTimeout(timer)).catch(() => undefined);

  let taken = false;
  server.on('request', (req, res) => {
    const verdict = taken ? undefined : verdictOn(req, expectedState);
    if (verdict === undefined) {
      res.writeHead(404).end();
      return;
    }
    const { outcome } = verdict;
    if (outcome !== undefined) {
      taken = true;
      // Not before: the caller cuts every connection once it has the answer.
      res.once('close', () => (outcome instanceof Error ? end(outcome) : succeed(outcome)));
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
    res.end(
      `<html><body style="font-family:sans-serif"><h3>${verdict.page}</h3>` +
        '<p>You can close this tab and return to VS Code.</p></body></html>',
    );
  });
  return { answer, end };
}

function verdictOn(req: http.IncomingMessage, expectedState: string): Verdict | undefined {
  const line = `${req.method} ${req.url}`;
  if (!line.startsWith(REDIRECT)) {
    return undefined;
  }
  const query = new URLSearchParams(line.slice(REDIRECT.length));
  const error = query.get('error');
  return error === null
    ? codeVerdict(query.get('code'), query.get('state'), expectedState)
    : { page: 'Sign-in failed.', outcome: new Error(`Google reported an authorization error: ${error}.`) };
}

function codeVerdict(code: string | null, state: string | null, expectedState: string): Verdict {
  if (code === null || state === null) {
    return { page: 'Unexpected request.' };
  }
  return state === expectedState
    ? { page: 'Signed in with Google.', outcome: { code } }
    : { page: 'Sign-in failed.', outcome: new Error('State mismatch in the Google redirect — possible interception.') };
}
