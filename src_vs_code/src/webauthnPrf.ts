import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { CeremonyPage } from './ceremonyPage';
import { webauthnUserHandle } from './cryptoUtils';
import { startLoopbackServer } from './loopbackServer';
import { browserErrorHint } from './webauthnHint';
import { escapeHtml, jsonForScript } from './webviewHtml';
import { CURRENT_RP_ID } from './webauthnRp';

/**
 * Security-key unlock via WebAuthn + the **PRF** extension.
 *
 * The extension host has no WebAuthn API, so the flow runs in the user's
 * browser exactly like our Google sign-in: a one-shot loopback page is
 * opened on `http://creds-for-devs.localhost:<port>` — loopback per RFC 6761
 * with no DNS setup, a secure context, and an RP ID no other local page can
 * claim (see `webauthnRp.ts`) — the page asks the platform for the key — the
 * OS shows its native "touch your security key" dialog — and posts the PRF
 * output back. Credentials registered before 0.81 are bound to the bare
 * `localhost`; `authenticateSecurityKey` takes the RP ID so those still open.
 *
 * The PRF output is a stable 32-byte secret per (credential, salt) pair, so
 * the same physical key derives the same wrapping key on any machine.
 */

const RP_NAME = 'CredsForDevs';
const TIMEOUT_MS = 2 * 60_000;
const OPENED_AGAIN =
  'The browser page was opened a second time, by another browser or program or by a reload with cookies blocked, so it was stopped. Start again from VS Code.';

export interface PrfResult {
  /** base64url credential id. */
  credentialId: string;
  /** 32-byte PRF secret. */
  secret: Buffer;
}

export class WebAuthnError extends Error {
  constructor(
    message: string,
    /** The person ended it (cancel, timeout): no other RP ID is tried after this. */
    readonly final: boolean = false,
  ) {
    super(message);
    this.name = 'WebAuthnError';
  }
}

/** The authenticator has a credential of this account already (`excludeCredentials`), so no second one was made. */
export class AlreadyRegistered extends WebAuthnError {}

/** What a ceremony asks the browser for, and the words around it. */
export interface Ceremony {
  readonly op: 'register' | 'authenticate';
  /** The name the browser shows and stores with the credential. */
  readonly userLabel: string;
  readonly userHandle: Buffer;
  readonly rpId: string;
  /** register only: the PRF input, base64. */
  readonly prfSalt: string;
  /** authenticate only: the credentials that may answer, each with its own PRF input (base64). */
  readonly saltsByCredential: Readonly<Record<string, string>>;
  readonly attachment: 'platform' | 'cross-platform';
  /** What the browser should offer first (`PublicKeyCredentialHint`); nothing for the vault, as ever. */
  readonly hints: readonly string[];
  /** register only: credential ids, one of which on the same authenticator refuses the registration. */
  readonly exclude: readonly string[];
  readonly words: CeremonyWords;
}

export interface CeremonyWords {
  /** The page's tab title. */
  readonly page: string;
  /** The notification in VS Code while the browser waits. */
  readonly progress: string;
  /** On the page: the touch that registers, the one that derives after it, and the only one of an authentication. */
  readonly first: string;
  readonly second: string;
  readonly touch: string;
  /** On the page and as the error: the authenticator released nothing. */
  readonly noPrf: string;
  /** What the person reads for a browser's refusal: its message, and the `DOMException`'s name. */
  readonly explain: (error: string, name?: string) => string;
  readonly timedOut: string;
  readonly cancelled: string;
}

const VAULT_WORDS: Omit<CeremonyWords, 'progress'> = {
  page: 'CredsForDevs — security key',
  first: 'Touch your security key (1 of 2) — registering it…',
  second: 'Touch your security key (2 of 2) — this one derives the encryption key…',
  touch: 'Touch your security key…',
  noPrf: 'The key did not return a PRF result (needs Chrome/Edge + a FIDO2 key with hmac-secret).',
  explain: (error) => browserErrorHint(error),
  timedOut: 'Timed out waiting for the security key (2 minutes).',
  cancelled: 'Security-key flow cancelled.',
};

/** The vault's own ceremony: a security key, under the handle derived from the account's email. */
function vaultCeremony(op: Ceremony['op'], userLabel: string, progress: string, rpId: string): Ceremony {
  return {
    op,
    userLabel,
    userHandle: webauthnUserHandle(userLabel),
    rpId,
    prfSalt: '',
    saltsByCredential: {},
    attachment: 'cross-platform',
    hints: [],
    exclude: [],
    words: { ...VAULT_WORDS, progress },
  };
}

/**
 * Register a NEW security key for an account and return its PRF secret.
 * `prfSalt` must be stored alongside the wrap: the same salt is required to
 * reproduce the secret later.
 */
export function registerSecurityKey(
  userLabel: string,
  prfSalt: string,
): Promise<PrfResult> {
  return runCeremony({ ...vaultCeremony('register', userLabel, 'Touch your security key to register it…', CURRENT_RP_ID), prfSalt });
}

/**
 * Ask for one of the already-registered keys and return its PRF secret.
 * `credentialIds` narrows the prompt to the keys this vault knows.
 */
export function authenticateSecurityKey(
  userLabel: string,
  saltsByCredential: Readonly<Record<string, string>>,
  /** The RP ID these credentials were created under — legacy wraps answer only under `localhost`. */
  rpId: string = CURRENT_RP_ID,
): Promise<PrfResult> {
  return runCeremony({ ...vaultCeremony('authenticate', userLabel, 'Touch your security key to unlock the vault…', rpId), saltsByCredential });
}

interface FlowPayload {
  credentialId?: string;
  prf?: string;
  error?: string;
  /** The `DOMException`'s name: the one way to tell "registered already" from a cancel. */
  errorName?: string;
}

/**
 * One ceremony in the person's browser: the loopback page, the prompt of the system, and the 32 bytes it releases.
 * `stop` ends it at any moment, with its reason as the error and on the page.
 */
export async function runCeremony(ceremony: Ceremony, stop?: AbortSignal): Promise<PrfResult> {
  const { words } = ceremony;
  const served = await servedPage(ceremony);
  const ends = (): void => served.page.end(stop?.reason as Error);
  const timeout = setTimeout(() => served.page.end(new WebAuthnError(words.timedOut, true)), TIMEOUT_MS);
  stop?.addEventListener('abort', ends);
  try {
    stop?.throwIfAborted(); // it may have come while the server started
    return resultOf(payloadOf(await answerFrom(served, words)), words);
  } finally {
    stop?.removeEventListener('abort', ends);
    clearTimeout(timeout);
    served.page.close();
  }
}

interface ServedPage {
  readonly page: CeremonyPage;
  readonly url: string;
}

async function servedPage(ceremony: Ceremony): Promise<ServedPage> {
  const nonce = crypto.randomBytes(16).toString('hex');
  // Unguessable path segment: another local process cannot even fetch the
  // page (and thus the challenge/nonce) without knowing this secret path.
  const pathToken = crypto.randomBytes(24).toString('base64url');
  const html = renderPage(pageOptions(ceremony, nonce, pathToken));

  // Bound to loopback only; the browser reaches it through the RP ID's name, which resolves
  // to loopback without touching DNS (`.localhost`, RFC 6761) — the name IS the credential scope.
  const { server, port } = await startLoopbackServer();
  const host = `${ceremony.rpId}:${port}`;
  const page = new CeremonyPage(server, { host, pathToken, nonce, html, openedAgain: () => new WebAuthnError(OPENED_AGAIN, true) });
  return { page, url: `http://${host}/${pathToken}` };
}

/** What the page posted, while the notification with its *Cancel* is shown. */
function answerFrom({ page, url }: ServedPage, words: CeremonyWords): Thenable<string> {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: words.progress, cancellable: true },
    (_progress, cancel) => {
      cancel.onCancellationRequested(() => page.end(new WebAuthnError(words.cancelled, true)));
      // Not waited for: VS Code may ask first whether to open the link, and Cancel and the time limit hold then too.
      // "No" is not the end either, because that question also offers to copy the link.
      vscode.env.openExternal(vscode.Uri.parse(url)).then(undefined, (error: Error) => page.end(error));
      return page.answer;
    },
  );
}

function payloadOf(answer: string): FlowPayload {
  try {
    return JSON.parse(answer) as FlowPayload;
  } catch {
    throw new WebAuthnError('Malformed result from the browser page.');
  }
}

function pageOptions(ceremony: Ceremony, nonce: string, pathToken: string): PageOptions {
  const { page, first, second, touch, noPrf } = ceremony.words;
  return {
    op: ceremony.op,
    rpId: ceremony.rpId,
    nonce,
    pathToken,
    challenge: crypto.randomBytes(32).toString('base64url'),
    prfSalt: base64url(ceremony.prfSalt),
    userLabel: ceremony.userLabel,
    userHandle: ceremony.userHandle.toString('base64url'),
    credentialIds: Object.keys(ceremony.saltsByCredential),
    saltsByCredential: Object.fromEntries(Object.entries(ceremony.saltsByCredential).map(([id, salt]) => [id, base64url(salt)])),
    attachment: ceremony.attachment,
    hints: ceremony.hints,
    exclude: ceremony.exclude,
    words: { page, first, second, touch, noPrf },
  };
}

function base64url(base64: string): string {
  return Buffer.from(base64, 'base64').toString('base64url');
}

function resultOf(payload: FlowPayload, words: CeremonyWords): PrfResult {
  if (payload.error !== undefined) {
    throw refusalOf(payload.error, payload.errorName, words);
  }
  if (payload.credentialId === undefined || payload.prf === undefined) {
    throw new WebAuthnError('The browser returned no PRF result.');
  }
  return { credentialId: payload.credentialId, secret: secretOf(payload.prf) };
}

function secretOf(prf: string): Buffer {
  const secret = Buffer.from(prf, 'base64');
  if (secret.length !== 32) {
    secret.fill(0);
    throw new WebAuthnError('The security key returned an unexpected PRF secret length.');
  }
  return secret;
}

function refusalOf(error: string, name: string | undefined, words: CeremonyWords): WebAuthnError {
  return name === 'InvalidStateError' ? new AlreadyRegistered(words.explain(error, name)) : new WebAuthnError(words.explain(error, name));
}

interface PageOptions {
  op: 'register' | 'authenticate';
  /** The relying-party id for both `create` and `get` — see `webauthnRp.ts`. */
  rpId: string;
  nonce: string;
  pathToken: string;
  challenge: string;
  prfSalt: string;
  /** authenticate only: each credential's OWN salt (base64url), keyed by credential id. */
  saltsByCredential: Record<string, string>;
  userLabel: string;
  /** Stable per account, so re-registering REPLACES this key's slot — see webauthnUserHandle. */
  userHandle: string;
  credentialIds: string[];
  attachment: Ceremony['attachment'];
  hints: readonly string[];
  exclude: readonly string[];
  words: Pick<CeremonyWords, 'page' | 'first' | 'second' | 'touch' | 'noPrf'>;
}

/**
 * The loopback page. Kept free of backslash escapes on purpose: this string
 * is embedded in a TypeScript template literal, where `\\` collapses and
 * would silently break the script (a lesson learned the hard way).
 */
// eslint-disable-next-line max-lines-per-function
function renderPage(options: PageOptions): string {
  const data = jsonForScript(options);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${escapeHtml(options.words.page)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 12vh auto; max-width: 34rem;
         padding: 0 1.5rem; color: #ddd; background: #1e1e1e; }
  h1 { font-size: 1.3rem; }
  .box { border: 1px solid #444; border-radius: .5rem; padding: 1rem 1.25rem; }
  .ok { color: #3fb950; }
  .err { color: #f85149; white-space: pre-wrap; }
  button { padding: .5rem 1.2rem; border: 0; border-radius: .25rem;
           background: #3b6fb6; color: #fff; cursor: pointer; font-size: 1rem; }
</style>
</head>
<body>
  <h1>CredsForDevs</h1>
  <div class="box">
    <p id="status">Starting…</p>
    <p><button id="retry" style="display:none">Try again</button></p>
  </div>
<script>
  const CONFIG = ${data};
  const status = document.getElementById('status');
  const retry = document.getElementById('retry');

  function b64urlToBytes(value) {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
    return out;
  }
  function bytesToB64(bytes) {
    let s = '';
    const view = new Uint8Array(bytes);
    for (let i = 0; i < view.length; i++) { s += String.fromCharCode(view[i]); }
    return btoa(s);
  }
  function bytesToB64Url(bytes) {
    return bytesToB64(bytes).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  // Whether VS Code took it: after a cancel or a timeout nobody listens here any more.
  let answering = false;
  async function post(payload) {
    answering = true;
    try {
      const response = await fetch('/' + CONFIG.pathToken + '/result?nonce=' + encodeURIComponent(CONFIG.nonce), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  const GONE = 'VS Code is no longer waiting for this page. Start again from VS Code.';
  const ended = new AbortController();
  // Takes the system's prompt away too. No "Try again": nobody is there to hear the answer. The first reason stays.
  function overHere(why) {
    if (ended.signal.aborted) { return; }
    ended.abort();
    status.className = 'err';
    status.textContent = why;
    retry.style.display = 'none';
  }
  // VS Code tells the page why it ended: a cancel, the time limit, a locked vault. Cut without a word, it is gone —
  // or it has just taken the answer, and then the answer's own request says how that went.
  async function hearTheEnd() {
    let why = '';
    try {
      const response = await fetch('/' + CONFIG.pathToken + '/end?nonce=' + encodeURIComponent(CONFIG.nonce));
      why = response.ok ? await response.text() : '';
    } catch {}
    if (why !== '' || !answering) { overHere(why || GONE); }
  }

  async function run() {
    retry.style.display = 'none';
    try {
      if (!window.PublicKeyCredential) {
        throw new Error('This browser has no WebAuthn support.');
      }
      const challenge = b64urlToBytes(CONFIG.challenge);
      const salt = b64urlToBytes(CONFIG.prfSalt);
      let credentialId = CONFIG.credentialIds[0];

      if (CONFIG.op === 'register') {
        status.textContent = CONFIG.words.first;
        const created = await navigator.credentials.create({
          signal: ended.signal,
          publicKey: {
            challenge: challenge,
            rp: { id: CONFIG.rpId, name: ${jsonForScript(RP_NAME)} },
            user: {
              // Stable, NOT random. A resident credential is keyed by (rp.id, user.id),
              // so a fresh id every time claimed another of the key's ~25 slots instead
              // of replacing this account's own — and a full key refuses create().
              id: b64urlToBytes(CONFIG.userHandle),
              name: CONFIG.userLabel,
              displayName: CONFIG.userLabel,
            },
            pubKeyCredParams: [ { type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 } ],
            authenticatorSelection: {
              authenticatorAttachment: CONFIG.attachment,
              residentKey: 'required',
              // 'required', not 'preferred': see the note on browserErrorHint below.
              userVerification: 'required',
            },
            hints: CONFIG.hints,
            // A key that holds one of these already refuses, instead of silently replacing it.
            excludeCredentials: CONFIG.exclude.map((id) => ({ type: 'public-key', id: b64urlToBytes(id) })),
            timeout: 90000,
            extensions: { prf: {} },
          },
        });
        if (!created) { throw new Error('Registration returned no credential.'); }
        credentialId = created.id;
      }

      // Two touches when registering, and it cannot be one: create() with the PRF
      // extension only reports whether PRF is AVAILABLE - it does not return a PRF
      // result. The 32 bytes that wrap the master key come from an assertion, so a
      // registration is necessarily create-then-get. Saying so stops the second
      // prompt reading as 'that did not work, try again'.
      status.textContent = CONFIG.op === 'register'
        ? CONFIG.words.second
        : CONFIG.words.touch;
      const allow = (CONFIG.op === 'register' ? [credentialId] : CONFIG.credentialIds)
        .filter(Boolean)
        .map((id) => ({ type: 'public-key', id: b64urlToBytes(id) }));
      // Registration evaluates over the one salt just minted. Authentication names
      // each credential's OWN salt - sending one salt for all is the bug where every
      // touch of the 'wrong' key failed forever on a vault with several wraps.
      const prfExt = CONFIG.op === 'register'
        ? { eval: { first: salt } }
        : { evalByCredential: Object.fromEntries(Object.entries(CONFIG.saltsByCredential)
            .map(function (e) { return [e[0], { first: b64urlToBytes(e[1]) }]; })) };
      const assertion = await navigator.credentials.get({
        signal: ended.signal,
        publicKey: {
          challenge: challenge,
          rpId: CONFIG.rpId,
          allowCredentials: allow,
          // 'required' — a touch alone is not enough; see browserErrorHint.
          userVerification: 'required',
          hints: CONFIG.hints,
          timeout: 90000,
          extensions: { prf: prfExt },
        },
      });
      if (!assertion) { throw new Error('No assertion returned.'); }
      const results = assertion.getClientExtensionResults();
      const first = results && results.prf && results.prf.results && results.prf.results.first;
      if (!first) {
        throw new Error(CONFIG.words.noPrf);
      }
      if (!(await post({ credentialId: assertion.id, prf: bytesToB64(first) }))) {
        overHere(GONE);
        return;
      }
      status.className = 'ok';
      status.textContent = 'Done — you can close this tab and return to VS Code.';
    } catch (error) {
      if (ended.signal.aborted) { return; }
      status.className = 'err';
      status.textContent = 'Failed: ' + (error && error.message ? error.message : String(error));
      retry.style.display = '';
      await post({ error: (error && error.message) ? error.message : String(error), errorName: error && error.name });
    }
  }

  retry.addEventListener('click', run);
  hearTheEnd();
  run();
</script>
</body>
</html>`;
}
