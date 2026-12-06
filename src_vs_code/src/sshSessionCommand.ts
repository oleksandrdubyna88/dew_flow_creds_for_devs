/**
 * The name of a tmux session and the remote command that attaches it (PLAN_open_terminal_attaches_a_session.md §6.1, D3).
 * Pure and free of `vscode`: the broker's action, `creds-mcp` and the terminal all read the same rule from here.
 *
 * <p><b>The name is the only text of a caller's that reaches the remote command, so it is checked against an alphabet,
 * never escaped.</b> The command is fixed text plus that name. The alphabet has no `.` and no `:` (tmux changes both in a
 * session name, and `-t a.b` names a pane), no `=` (it would meet the `=` that makes `attach-session` match the whole
 * name), no quote, no space, no `$` and no leading `-` (ssh or tmux would read it as an option). A name of this alphabet
 * needs no quoting in any shell, which is why the command is one word for ssh's remote shell and is not put through
 * `quoteFor` here. The one word that IS quoted is `'=<name>'` of `attach-session`: a shell such as zsh expands a word that
 * starts with `=` (`=work` means "the path of the program work"), so the single quotes keep the `=` for tmux. The alphabet has no
 * quote, so nothing in the name can end them.</p>
 *
 * <p>`sessionRemoteCommand` checks the name and the mode again and throws: a request that did not come from `parseSessionRequest`
 * (built by hand, or changed after it was checked) must not reach a remote shell.</p>
 */

/** `create-or-attach` is the default: tmux creates the session when it is not there. `attach-only` fails when it is not. */
export const SESSION_MODES = ['create-or-attach', 'attach-only'] as const;

export type SessionMode = (typeof SESSION_MODES)[number];

/** The one default of the mode, said once. */
export const DEFAULT_SESSION_MODE: SessionMode = 'create-or-attach';

/** A checked session call: the name and the mode, both known good. */
export interface SessionRequest {
  readonly session: string;
  readonly mode: SessionMode;
}

/** The longest name, and the one pattern: 1 to 64 characters, the first not a `-`. */
export const SESSION_NAME_MAX = 64;
const SESSION_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;

export const SESSION_BAD_NAME_SENTENCE =
  `session must be 1 to ${SESSION_NAME_MAX} characters: letters, digits, "_" and "-", and it must not start with "-".`;
export const SESSION_BAD_MODE_SENTENCE = 'sessionMode must be "create-or-attach" or "attach-only".';
export const SESSION_MODE_NEEDS_SESSION_SENTENCE = 'sessionMode needs session.';

export type SessionParse =
  | { readonly ok: true; readonly request: SessionRequest | undefined }
  | { readonly ok: false; readonly error: string };

/** True for a text of the alphabet and the length: the one test of a name, used by the parse and again by the remote command. */
export function isSessionName(value: unknown): value is string {
  return typeof value === 'string' && SESSION_NAME.test(value);
}

function isSessionMode(value: unknown): value is SessionMode {
  return typeof value === 'string' && (SESSION_MODES as readonly string[]).includes(value);
}

/** The name was sent and is not text of the alphabet and the length. `undefined` is "not sent". */
function nameRefusal(session: unknown): string | undefined {
  return session !== undefined && !isSessionName(session) ? SESSION_BAD_NAME_SENTENCE : undefined;
}

/** The mode was sent and is not one of the two words. */
function modeRefusal(sessionMode: unknown): string | undefined {
  return sessionMode !== undefined && !isSessionMode(sessionMode) ? SESSION_BAD_MODE_SENTENCE : undefined;
}

/** A mode with no session to apply it to. */
function aloneRefusal(session: unknown, sessionMode: unknown): string | undefined {
  return session === undefined && sessionMode !== undefined ? SESSION_MODE_NEEDS_SESSION_SENTENCE : undefined;
}

/** The checked request, from fields that passed the three refusals above. */
function requestOf(session: unknown, sessionMode: unknown): SessionRequest | undefined {
  return typeof session === 'string' ? { session, mode: isSessionMode(sessionMode) ? sessionMode : DEFAULT_SESSION_MODE } : undefined;
}

/**
 * Check the two optional fields of a call, as the agent sent them (any JSON value). `undefined` is "not sent"; `null`, an
 * empty text and every non-text are sent and wrong. Neither field: no session (`request: undefined`). The name is judged
 * first, then the mode, then a mode that stands alone.
 */
export function parseSessionRequest(session: unknown, sessionMode: unknown): SessionParse {
  const error = nameRefusal(session) ?? modeRefusal(sessionMode) ?? aloneRefusal(session, sessionMode);
  return error === undefined ? { ok: true, request: requestOf(session, sessionMode) } : { ok: false, error };
}

/**
 * The remote command: fixed text and the checked name. `=` before the name of `attach-session` makes tmux match the whole
 * name and not a prefix of one; it stands inside single quotes so that no shell expands it (zsh does). Throws for a name or a mode
 * that is not the checked kind: no hand-built request reaches a remote shell.
 */
export function sessionRemoteCommand(request: SessionRequest): string {
  if (!isSessionName(request.session) || !isSessionMode(request.mode)) {
    throw new Error('A session command is built only from a checked session name and mode.');
  }
  return request.mode === 'attach-only' ? `tmux attach-session -t '=${request.session}'` : `tmux new-session -A -s ${request.session}`;
}

/** The one notice of a session terminal whose ssh ended with a code that is not 0 (PLAN_open_terminal_attaches_a_session.md §6.2). */
export function sessionEndedSentence(entryName: string, session: string, code: number): string {
  return `The SSH terminal for "${entryName}" [${session}] ended with exit code ${code}.`;
}
