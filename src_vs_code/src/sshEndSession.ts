/**
 * Ending a tmux session on a host, for `creds_end_session` (PLAN_session_start_login_shell.md D4). Pure and free of `vscode`: the
 * broker's action (`sshUseActions.ts`) runs the command this file builds and answers with what this file reads from how it ended.
 *
 * <p>The name is the only text of a caller's in the command, checked against the alphabet of a session name (no quote, no space, no
 * `$`, no `=`), and checked again where the command is built. `=` before it makes tmux match the whole name and not a prefix of one,
 * inside single quotes so that no shell expands it (zsh does).</p>
 *
 * <p>The answer is an outcome and fixed words. Nothing the host or ssh wrote is passed on: ssh's text can name a local path, and a
 * session answer names none.</p>
 */

import type { ExecResponseBody, EndSessionResponseBody } from './brokerProtocol';
import { SESSION_BAD_NAME_SENTENCE, isSessionName } from './sshSessionCommand';

/** The longest the end of a session may take. */
export const END_SESSION_TIMEOUT_MS = 30_000;

export type SessionNameParse = { readonly ok: true; readonly session: string } | { readonly ok: false; readonly error: string };

export const END_SESSION_TAKES_NO_START_SENTENCE = 'creds_end_session takes entry and session only: it ends a session and starts none.';

/** The fields of an opening call. A body that carries one mixes the two, and ending is not what such a caller surely meant. */
const OPENING_FIELDS: readonly string[] = ['start', 'sessionMode'];

const fieldsOf = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {});

/** The `session` of an end call, from any JSON the client sent. It is required: there is no "the only session". */
export function endSessionNameOf(body: unknown): SessionNameParse {
  const fields = fieldsOf(body);
  if (OPENING_FIELDS.some((field) => field in fields)) {
    return { ok: false, error: END_SESSION_TAKES_NO_START_SENTENCE };
  }
  return isSessionName(fields.session) ? { ok: true, session: fields.session } : { ok: false, error: SESSION_BAD_NAME_SENTENCE };
}

/** The remote command. Throws for a name that is not the checked kind: no hand-built request reaches a remote shell. */
export function endSessionCommand(session: string): string {
  if (!isSessionName(session)) {
    throw new Error('A command that ends a session is built only from a checked session name.');
  }
  return `tmux kill-session -t '=${session}'`;
}

/** The one dialog text of an end call: which session, and what stops. */
export function endSessionSummary(session: string): string {
  return `end the tmux session "${session}" on the host (tmux kill-session): every program running in it stops; no terminal opens`;
}

/** What tmux says, with exit 1, when there is nothing of that name to end: no session, no server, no socket. The whole line. */
const NOTHING_THERE = /^(can't find session: .*|no server running on .*|error connecting to .*\(No such file or directory\))$/;

/** tmux's own line is the last one: what a startup file of the host or ssh itself wrote stands before it and says nothing about the session. */
const lastLine = (text: string): string => text.trimEnd().split('\n').slice(-1).join('').trim();

type Outcome = Pick<EndSessionResponseBody, 'outcome' | 'reason'>;

const NOT_THERE: Outcome = { outcome: 'not_there', reason: 'The host has no session of that name, or no tmux server is running.' };
const NOT_ENDED: Outcome = { outcome: 'failed', reason: 'tmux could not end the session; it may still be running.' };
const NO_ANSWER: Outcome = { outcome: 'unreachable', reason: 'No answer in time; the session may or may not have ended.' };
const UNFINISHED: Outcome = { outcome: 'failed', reason: 'The command did not finish successfully; the session may still be running.' };

/** The exit codes with one meaning: `ssh` ends with 255 for its own failures, a shell with 127 for a program it does not find. */
const BY_CODE: ReadonlyMap<number, Outcome> = new Map([
  [0, { outcome: 'ended' }],
  [127, { outcome: 'failed', reason: 'tmux was not found on the host.' }],
  [255, { outcome: 'unreachable', reason: 'ssh could not connect or authenticate.' }],
]);

/** Exit 1 is tmux's own refusal: what it wrote says whether there was anything to end. */
const refusedByTmux = (stderr: string): Outcome => (NOTHING_THERE.test(lastLine(stderr)) ? NOT_THERE : NOT_ENDED);

const byCode = (code: number | null): Outcome => BY_CODE.get(code ?? -1) ?? UNFINISHED;

function outcomeOf(run: ExecResponseBody): Outcome {
  if (run.timedOut) {
    return NO_ANSWER;
  }
  return run.exitCode === 1 ? refusedByTmux(run.stderr) : byCode(run.exitCode);
}

/** The answer of an end call, from how its one command ended. */
export function endSessionAnswer(session: string, run: ExecResponseBody): EndSessionResponseBody {
  return { session, ...outcomeOf(run), exitCode: run.timedOut ? null : run.exitCode };
}
