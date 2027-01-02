import { describeError } from './describeError';
import type * as http from 'node:http';
import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { waitForCallback, type CallbackResult } from './googleCallback';
import { startLoopbackServer } from './loopbackServer';
import {
  GOOGLE_TOKEN_ENDPOINT,
  buildGoogleAuthUrl,
  createPkcePair,
  decodeIdToken,
  type AuthUrlOptions,
} from './googleOauth';

/**
 * A real `google` authentication provider for VS Code, since none ships
 * built-in. Implements the OAuth 2.0 authorization-code flow with PKCE:
 * opens the system browser via `vscode.env.openExternal` and receives the
 * redirect on a one-shot loopback HTTP server (127.0.0.1, random port —
 * Google "Desktop app" clients allow any loopback port).
 *
 * Configuration: `credSshManager.googleClientId` (setting) + the client
 * secret, prompted once and kept in SecretStorage (for Google installed-app
 * clients the "secret" is not confidential, but it still doesn't belong in
 * settings files). Sessions (with tokens) are stored in SecretStorage too.
 */

const PROVIDER_ID = 'google';
const CONFIG_SECTION = 'credSshManager';
const CLIENT_ID_SETTING = 'googleClientId';
const CLIENT_SECRET_KEY = 'credSshManager.googleClientSecret';
const SESSIONS_KEY = 'credSshManager.googleSessions';

interface StoredSession {
  id: string;
  accessToken: string;
  refreshToken?: string;
  /** Google id_token — what the vault server validates. */
  idToken?: string;
  /** id_token expiry (ms epoch), used to refresh before use. */
  idTokenExpiresAt?: number;
  account: { id: string; label: string };
  scopes: string[];
}

// eslint-disable-next-line complexity
function isStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  const account = v.account as Record<string, unknown> | undefined;
  return (
    typeof v.id === 'string' &&
    typeof v.accessToken === 'string' &&
    typeof account?.id === 'string' &&
    typeof account?.label === 'string' &&
    Array.isArray(v.scopes) &&
    v.scopes.every((s) => typeof s === 'string')
  );
}

export class GoogleAuthProvider implements vscode.AuthenticationProvider, vscode.Disposable {
  private readonly emitter =
    new vscode.EventEmitter<vscode.AuthenticationProviderAuthenticationSessionsChangeEvent>();
  readonly onDidChangeSessions = this.emitter.event;

  private readonly registration: vscode.Disposable;

  constructor(
    private readonly secrets: vscode.SecretStorage,
    /** The lease every window of the profile writes under: the sessions are one list, read, changed and stored in one turn of it (#582). */
    private readonly writes: { run<T>(work: () => Promise<T>): Promise<T> } = { run: (work) => work() },
  ) {
    this.registration = vscode.authentication.registerAuthenticationProvider(
      PROVIDER_ID,
      'Google',
      this,
      { supportsMultipleAccounts: true },
    );
  }

  dispose(): void {
    this.registration.dispose();
    this.emitter.dispose();
  }

  async getSessions(
    scopes?: readonly string[],
  ): Promise<vscode.AuthenticationSession[]> {
    const sessions = await this.readSessions();
    if (scopes === undefined) {
      return sessions;
    }
    const wanted = normalizeScopes(scopes);
    return sessions.filter((s) => normalizeScopes(s.scopes) === wanted);
  }

  async createSession(scopes: readonly string[]): Promise<vscode.AuthenticationSession> {
    const clientId = await this.resolveClientId();
    const clientSecret = await this.resolveClientSecret();

    const pkce = createPkcePair();
    const state = crypto.randomBytes(16).toString('base64url');
    const { server, port } = await startLoopbackServer();
    const redirectUri = `http://127.0.0.1:${port}/`;

    const callback = await askInBrowser(server, { clientId, redirectUri, state, codeChallenge: pkce.challenge });

    const token = await exchangeCode({
      code: callback.code,
      clientId,
      clientSecret,
      redirectUri,
      codeVerifier: pkce.verifier,
    });
    const identity = decodeIdToken(token.idToken);

    const session: StoredSession = {
      id: crypto.randomUUID(),
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      idToken: token.idToken,
      idTokenExpiresAt: Date.now() + 55 * 60_000,
      account: { id: identity.sub, label: identity.email },
      scopes: [...scopes],
    };

    // One session per (account, scope-set): replace instead of accumulating.
    const wanted = normalizeScopes(scopes);
    const isReplaced = (s: StoredSession): boolean => s.account.id === session.account.id && normalizeScopes(s.scopes) === wanted;
    const existing = await this.changeSessions((now) => [...now.filter((s) => !isReplaced(s)), session]);
    const removed = existing.filter(isReplaced);
    this.emitter.fire({ added: [session], removed, changed: [] });
    return session;
  }

  async removeSession(sessionId: string): Promise<void> {
    await this.dropSessions((s) => s.id === sessionId);
  }

  /**
   * A currently-valid id_token for this account, refreshed via the stored
   * refresh token when it has aged out. Undefined when we cannot produce
   * one (no session, or the refresh failed) — callers then ask the user to
   * sign in again.
   */
  // eslint-disable-next-line complexity
  async getIdToken(accountId: string): Promise<string | undefined> {
    const sessions = await this.readSessions();
    const session = sessions.find((s) => s.account.id === accountId);
    if (session?.idToken === undefined) {
      return undefined;
    }
    const fresh = (session.idTokenExpiresAt ?? 0) > Date.now() + 60_000;
    if (fresh) {
      return session.idToken;
    }
    if (session.refreshToken === undefined) {
      return undefined;
    }
    const clientId = vscode.workspace
      .getConfiguration(CONFIG_SECTION)
      .get<string>(CLIENT_ID_SETTING, '')
      .trim();
    const clientSecret = await this.secrets.get(CLIENT_SECRET_KEY);
    if (clientId.length === 0 || clientSecret === undefined) {
      return undefined;
    }
    try {
      const refreshed = await refreshIdToken(clientId, clientSecret, session.refreshToken);
      const before = await this.changeSessions((now) =>
        now.map((s) =>
          s.id === session.id
            ? {
                ...s,
                idToken: refreshed.idToken,
                accessToken: refreshed.accessToken ?? s.accessToken,
                idTokenExpiresAt: Date.now() + 55 * 60_000,
              }
            : s,
        ),
      );
      return before.some((s) => s.id === session.id) ? refreshed.idToken : undefined; // signed out meanwhile
    } catch {
      return undefined;
    }
  }

  /** Sign out one Google account: drop every session it owns. */
  async removeSessionsForAccount(accountId: string): Promise<void> {
    await this.dropSessions((s) => s.account.id === accountId);
  }

  private async dropSessions(isDropped: (session: StoredSession) => boolean): Promise<void> {
    const removed = (await this.changeSessions((now) => now.filter((s) => !isDropped(s)))).filter(isDropped);
    if (removed.length > 0) {
      this.emitter.fire({ added: [], removed, changed: [] });
    }
  }

  /** Forget the stored client secret and all Google sessions. */
  async reset(): Promise<void> {
    const sessions = await this.readSessions();
    await this.secrets.delete(SESSIONS_KEY);
    await this.secrets.delete(CLIENT_SECRET_KEY);
    if (sessions.length > 0) {
      this.emitter.fire({ added: [], removed: sessions, changed: [] });
    }
  }

  // ---------- internals ----------

  /**
   * Google requires every OAuth login to come from a registered app, so a
   * client id is unavoidable — but instead of sending the user to the
   * Settings UI, ask for it inline once and save it to settings ourselves.
   */
  private async resolveClientId(): Promise<string> {
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    const stored = config.get<string>(CLIENT_ID_SETTING, '').trim();
    if (stored.length > 0) {
      return stored;
    }
    const entered = await vscode.window.showInputBox({
      title: 'Google sign-in — one-time setup (1/2)',
      prompt:
        'Paste your OAuth client id (Google Cloud Console → Credentials → Create OAuth client ID → Desktop app). Saved to settings; you will not be asked again.',
      placeHolder: '1234567890-xxxxxxxx.apps.googleusercontent.com',
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim().length === 0 ? 'Client id must not be empty.' : undefined),
    });
    if (entered === undefined) {
      throw new Error('Google sign-in cancelled.');
    }
    const clientId = entered.trim();
    await config.update(CLIENT_ID_SETTING, clientId, vscode.ConfigurationTarget.Global);
    return clientId;
  }

  private async resolveClientSecret(): Promise<string> {
    const stored = await this.secrets.get(CLIENT_SECRET_KEY);
    if (stored !== undefined && stored.length > 0) {
      return stored;
    }
    const entered = await vscode.window.showInputBox({
      title: 'Google sign-in — one-time setup (2/2)',
      prompt:
        'Paste the client secret of the same Desktop-app OAuth client (kept in VS Code SecretStorage). ' +
        'Run "CredsForDevs: Reset Google OAuth" to change it later.',
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim().length === 0 ? 'Client secret must not be empty.' : undefined),
    });
    if (entered === undefined) {
      throw new Error('Google sign-in cancelled.');
    }
    const secret = entered.trim();
    await this.secrets.store(CLIENT_SECRET_KEY, secret);
    return secret;
  }

  private async readSessions(): Promise<StoredSession[]> {
    const raw = await this.secrets.get(SESSIONS_KEY);
    if (raw === undefined) {
      return [];
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isStoredSession) : [];
    } catch {
      return [];
    }
  }

  /** Answers the sessions as they were. Nothing is stored when `of` answers the same sessions. */
  private changeSessions(of: (now: StoredSession[]) => StoredSession[]): Promise<StoredSession[]> {
    return this.writes.run(async () => {
      const now = await this.readSessions();
      const next = of(now);
      await (next.length === now.length && next.every((s, i) => s === now[i]) ? undefined : this.secrets.store(SESSIONS_KEY, JSON.stringify(next)));
      return now;
    });
  }
}

/** Exchange a refresh token for a fresh id_token. */
async function refreshIdToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<{ idToken: string; accessToken?: string }> {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof payload.id_token !== 'string') {
    throw new Error(`Google token refresh failed: HTTP ${response.status}`);
  }
  return {
    idToken: payload.id_token,
    accessToken: typeof payload.access_token === 'string' ? payload.access_token : undefined,
  };
}

function normalizeScopes(scopes: readonly string[]): string {
  return [...scopes].sort().join(' ');
}

/** Open Google's page and wait for its redirect. Whatever ends it, the listener and its connections are gone after. */
async function askInBrowser(server: http.Server, request: AuthUrlOptions): Promise<CallbackResult> {
  const pending = waitForCallback(server, request.state);
  try {
    const authUrl = vscode.Uri.parse(buildGoogleAuthUrl(request));
    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Waiting for Google sign-in in your browser…',
        cancellable: true,
      },
      (_progress, cancel) => {
        cancel.onCancellationRequested(() => pending.end(new Error('Google sign-in cancelled.')));
        // Not waited for: VS Code may ask first whether to open the link, and Cancel and the time limit hold then too.
        // "No" is not the end either, because that question also offers to copy the link.
        vscode.env.openExternal(authUrl).then(undefined, (error: Error) => pending.end(error));
        return pending.answer;
      },
    );
  } finally {
    pending.end(new Error('Google sign-in ended.')); // stops the time limit, whichever way it ended
    server.close();
    server.closeAllConnections();
  }
}

interface ExchangeInput {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
}

interface ExchangeResult {
  accessToken: string;
  refreshToken?: string;
  idToken: string;
}

// eslint-disable-next-line complexity
async function exchangeCode(input: ExchangeInput): Promise<ExchangeResult> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
    grant_type: 'authorization_code',
  });
  let response: Response;
  try {
    response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (error) {
    throw new Error(
      `Could not reach Google's token endpoint: ${describeError(error)}`,
    );
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const detail =
      typeof payload.error_description === 'string'
        ? payload.error_description
        : typeof payload.error === 'string'
          ? payload.error
          : `HTTP ${response.status}`;
    throw new Error(`Google token exchange failed: ${detail}`);
  }
  if (typeof payload.access_token !== 'string' || typeof payload.id_token !== 'string') {
    throw new Error('Google token response is missing access_token or id_token.');
  }
  return {
    accessToken: payload.access_token,
    refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : undefined,
    idToken: payload.id_token,
  };
}
