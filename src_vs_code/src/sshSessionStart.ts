/**
 * What a NEW tmux session runs: the `start` request of `creds_open_terminal` (PLAN_open_terminal_attaches_a_session.md section 16,
 * PLAN_session_start_login_shell.md). Pure and free of `vscode`, like `sshSessionCommand.ts`, which builds the remote command from it.
 * `creds-mcp` keeps the same rule a second time in `SessionRule.cs`; the tests of both sides hold the same literal sentences.
 *
 * <p>Nothing of `start` is escaped. Each field is checked against a small alphabet, and the remote command is fixed text plus those
 * checked words, so no quoting rule of any login shell can be got wrong. The program is the one word `claude`, an id is 8-4-4-4-12
 * hexadecimal digits, a name is the alphabet of a session name, and the folder is an absolute POSIX path of letters, digits, spaces and
 * `/ . _ - + @`: no `#` (tmux formats the text of `-c`), no `'`, `"`, `$`, backtick or backslash (a shell reads them), no control
 * character, no leading `-`. The one character of the alphabet a shell splits on, the space, is why the folder still stands in single
 * quotes in the command.</p>
 *
 * <p>`claude` is started by the account's LOGIN shell (`loginShellUnderSh`): ssh runs a remote command in a non-login shell, which reads
 * no `~/.profile`, and the native install of Claude Code is on `PATH` only through it.</p>
 */

import { loginShellUnderSh } from './remoteLaunch';

/** The only program a new session may start. An allow-list of one. */
export const SESSION_START_PROGRAM = 'claude';

/** The longest folder, in characters. */
export const SESSION_FOLDER_MAX = 1024;

/** The longest name of a tmux session (and of `start.name`), and the one pattern: 1 to 64 characters, the first not a `-`. */
export const SESSION_NAME_MAX = 64;
const SESSION_NAME = /^\w[\w-]{0,63}$/;

/** True for a text of the alphabet and the length: the one test of a name, used by the parse and again by the remote command. */
export function isSessionName(value: unknown): value is string {
  return typeof value === 'string' && SESSION_NAME.test(value);
}

/**
 * What a new session runs, checked: the program, and optionally the id to resume or the id to start with (both lower case), the folder to
 * start in and the name Claude shows. `resumeIfSaved` (with `sessionId` only) resumes that conversation when it was saved. `greet` (with
 * `sessionId` only) gives a NEW conversation the fixed first message `SESSION_GREETING`, so Claude Code saves it at once. `stayOpen` (with
 * `resume` only) keeps a shell open when Claude Code does not end normally, so its message can be read.
 */
export interface SessionStart {
  readonly program: typeof SESSION_START_PROGRAM;
  readonly resume?: string;
  readonly folder?: string;
  readonly name?: string;
  readonly sessionId?: string;
  readonly resumeIfSaved?: true;
  readonly greet?: true;
  readonly stayOpen?: true;
}

/**
 * The first message of a new conversation started with `greet`. A constant of letters, never the caller's text: it needs no quoting in any
 * login shell, and Claude Code saves a conversation only once it has a message, so `--resume` finds it even when nobody typed.
 */
export const SESSION_GREETING = 'Hello';

/**
 * What a `stayOpen` terminal says when Claude Code ended with any code but 0. It does not say "not found": the code cannot tell that from
 * a crash, and Claude Code's own message stands right above. Plain words for `echo`, with nothing that a shell reads: no quote, `$`,
 * backtick, backslash, `;`, glob or parenthesis.
 */
const SESSION_NOT_NORMAL_END = 'creds: Claude Code did not end normally, see its message above. No new conversation was started.';

export const SESSION_START_NEEDS_SESSION_SENTENCE = 'start needs session.';
export const SESSION_START_ATTACH_ONLY_SENTENCE = 'start cannot be used with sessionMode "attach-only": a reconnect never starts anything.';
export const SESSION_START_BAD_SHAPE_SENTENCE = 'start must be an object with the fields program, resume, folder, name, sessionId, resumeIfSaved, greet and stayOpen only.';
export const SESSION_START_BAD_PROGRAM_SENTENCE = 'start.program must be "claude".';
export const SESSION_START_BAD_RESUME_SENTENCE = 'start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.';
export const SESSION_START_BAD_FOLDER_SENTENCE =
  `start.folder must be an absolute path on the host: it starts with "/", has 1 to ${SESSION_FOLDER_MAX} characters, and uses only letters, digits, spaces and these characters: / . _ - + @`;
export const SESSION_START_BAD_NAME_SENTENCE =
  `start.name must be 1 to ${SESSION_NAME_MAX} characters: letters, digits, "_" and "-", and it must not start with "-".`;
export const SESSION_START_BAD_SESSION_ID_SENTENCE = 'start.sessionId must be a session id: 8-4-4-4-12 hexadecimal digits.';
export const SESSION_START_BAD_RESUME_IF_SAVED_SENTENCE = 'start.resumeIfSaved must be true or false.';
export const SESSION_START_RESUME_IF_SAVED_NEEDS_ID_SENTENCE = 'start.resumeIfSaved needs start.sessionId.';
export const SESSION_START_BOTH_IDS_SENTENCE = 'start takes resume or sessionId, not both.';
export const SESSION_START_BAD_GREET_SENTENCE = 'start.greet must be true or false.';
export const SESSION_START_GREET_NEEDS_ID_SENTENCE = 'start.greet needs start.sessionId.';
export const SESSION_START_BAD_STAY_OPEN_SENTENCE = 'start.stayOpen must be true or false.';
export const SESSION_START_STAY_OPEN_NEEDS_RESUME_SENTENCE = 'start.stayOpen needs start.resume.';

const FIELDS: ReadonlySet<string> = new Set(['program', 'resume', 'folder', 'name', 'sessionId', 'resumeIfSaved', 'greet', 'stayOpen']);
const ID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const LOWER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FOLDER = /^\/[A-Za-z0-9 ._+@/-]{0,1023}$/;

type Fields = Record<string, unknown>;

const FLAGS = ['resumeIfSaved', 'greet', 'stayOpen'] as const;
type Flag = (typeof FLAGS)[number];

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (fields: Fields, key: string): boolean => Object.keys(fields).includes(key);
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const isLowerId = (value: unknown): value is string => typeof value === 'string' && LOWER_ID.test(value);
const isFolder = (value: unknown): value is string => typeof value === 'string' && FOLDER.test(value);
const isFlag = (value: unknown): value is boolean => typeof value === 'boolean';

/** `start` with no session to start in, or with a mode that never starts anything. */
function placeRefusal(session: unknown, sessionMode: unknown): string | undefined {
  if (session === undefined) {
    return SESSION_START_NEEDS_SESSION_SENTENCE;
  }
  return sessionMode === 'attach-only' ? SESSION_START_ATTACH_ONLY_SENTENCE : undefined;
}

/** `start` is not an object, or has a field that is not one of the known ones. */
function shapeRefusal(start: unknown): string | undefined {
  return isObject(start) && Object.keys(start).every((key) => FIELDS.has(key)) ? undefined : SESSION_START_BAD_SHAPE_SENTENCE;
}

function programRefusal(fields: Fields): string | undefined {
  return fields.program === SESSION_START_PROGRAM ? undefined : SESSION_START_BAD_PROGRAM_SENTENCE;
}

/** A field that was sent (`null` and `undefined` count as sent and wrong) must pass its test. */
function sentRefusal(fields: Fields, key: string, passes: (value: unknown) => boolean, sentence: string): string | undefined {
  return !has(fields, key) || passes(fields[key]) ? undefined : sentence;
}

/**
 * The sentence that refuses the `start` of a call, or `undefined` when it may be sent. `start` is any JSON value; `undefined` is
 * "not sent". Judged in this order: a session to start in, a mode that starts, the shape, the program, the id to resume, the folder,
 * the name, the id to start with, `resumeIfSaved`, `greet`, `stayOpen`, and the fields against each other.
 */
export function startRefusal(session: unknown, sessionMode: unknown, start: unknown): string | undefined {
  if (start === undefined) {
    return undefined;
  }
  return placeRefusal(session, sessionMode) ?? shapeRefusal(start) ?? fieldsRefusal(start as Fields, isId);
}

/** Each field on its own (`anId` says what an id is), then the fields against each other. */
function fieldsRefusal(fields: Fields, anId: (value: unknown) => boolean): string | undefined {
  const rules: readonly (readonly [string, (value: unknown) => boolean, string])[] = [
    ['resume', anId, SESSION_START_BAD_RESUME_SENTENCE],
    ['folder', isFolder, SESSION_START_BAD_FOLDER_SENTENCE],
    ['name', isSessionName, SESSION_START_BAD_NAME_SENTENCE],
    ['sessionId', anId, SESSION_START_BAD_SESSION_ID_SENTENCE],
    ['resumeIfSaved', isFlag, SESSION_START_BAD_RESUME_IF_SAVED_SENTENCE],
    ['greet', isFlag, SESSION_START_BAD_GREET_SENTENCE],
    ['stayOpen', isFlag, SESSION_START_BAD_STAY_OPEN_SENTENCE],
  ];
  const own = rules.map(([key, passes, sentence]) => sentRefusal(fields, key, passes, sentence)).find((said) => said !== undefined);
  return programRefusal(fields) ?? own ?? togetherRefusal(fields);
}

function togetherRefusal(fields: Fields): string | undefined {
  return [resumeIfSavedRefusal, greetRefusal, stayOpenRefusal, bothIdsRefusal].map((rule) => rule(fields)).find((said) => said !== undefined);
}

const resumeIfSavedRefusal = (fields: Fields): string | undefined =>
  fields.resumeIfSaved === true && !has(fields, 'sessionId') ? SESSION_START_RESUME_IF_SAVED_NEEDS_ID_SENTENCE : undefined;

/** `greet` gives a NEW conversation its first message, so it needs the id of one: never with `resume` alone or with no id. */
const greetRefusal = (fields: Fields): string | undefined =>
  fields.greet === true && !has(fields, 'sessionId') ? SESSION_START_GREET_NEEDS_ID_SENTENCE : undefined;

/** `stayOpen` is about a known conversation, so it needs `resume`: `--session-id`, which starts a new one, is never in its line. */
const stayOpenRefusal = (fields: Fields): string | undefined =>
  fields.stayOpen === true && !has(fields, 'resume') ? SESSION_START_STAY_OPEN_NEEDS_RESUME_SENTENCE : undefined;

const bothIdsRefusal = (fields: Fields): string | undefined =>
  has(fields, 'resume') && has(fields, 'sessionId') ? SESSION_START_BOTH_IDS_SENTENCE : undefined;

/** The text of a field that was sent, as `{ [key]: … }`, else nothing: a field that was not sent is left out. */
function sent(fields: Fields, key: 'resume' | 'folder' | 'name' | 'sessionId', as: (text: string) => string = (text) => text): Record<string, string> {
  const value = fields[key];
  return typeof value === 'string' ? { [key]: as(value) } : {};
}

/** A flag that was sent as `true`, as `{ [key]: true }`, else nothing. */
const raised = (fields: Fields, key: Flag): Partial<Record<Flag, true>> => (fields[key] === true ? { [key]: true } : {});

const lower = (text: string): string => text.toLowerCase();

/**
 * The checked `start` of a call that `startRefusal` passed: the ids in lower case, a field that was not sent left out, and
 * `resumeIfSaved`, `greet` and `stayOpen` only when they are true. `undefined` for no start.
 */
export function startOf(start: unknown): SessionStart | undefined {
  if (!isObject(start)) {
    return undefined;
  }
  return {
    program: SESSION_START_PROGRAM,
    ...sent(start, 'resume', lower),
    ...sent(start, 'folder'),
    ...sent(start, 'name'),
    ...sent(start, 'sessionId', lower),
    ...raised(start, 'resumeIfSaved'),
    ...raised(start, 'greet'),
    ...raised(start, 'stayOpen'),
  };
}

/** True for a start that is already the checked kind: known fields only, the ids in lower case, no `false` flag. A hand-built one is not. */
export function isSessionStart(value: unknown): value is SessionStart {
  return isObject(value) && hasNoFalseFlag(value) && shapeRefusal(value) === undefined && fieldsRefusal(value, isLowerId) === undefined;
}

/** A checked start keeps a flag only when it is true: a `false` one is a hand-built start. */
const hasNoFalseFlag = (fields: Fields): boolean => FLAGS.every((key) => fields[key] !== false);

/** ` <flag> <value>` for a value that is there, else nothing. */
const option = (flag: string, value: string | undefined): string => (value === undefined ? '' : ` ${flag} ${value}`);

/**
 * The line the login shell runs. With `resumeIfSaved` it has two commands: Claude Code ends with an error for an id it never saved
 * ("No conversation found"), and then starts a new conversation with that id. For a saved id `--session-id` is refused ("already in
 * use"), so the second command can neither overwrite nor fork one. `||` is read by sh, bash, zsh, fish and csh.
 *
 * <p>With `greet` the fixed word `SESSION_GREETING` is the last word of the `--session-id` command only: a NEW conversation gets it as its
 * first message (Claude Code's positional prompt). The `--resume` command never gets it, and `greet` is refused without `sessionId`.</p>
 *
 * <p>With `stayOpen` the second command starts no conversation: `/bin/sh` says the fixed sentence and becomes the account's shell. That shell
 * gets no `-l`: this line already runs in the login shell, and a profile read again could change the folder or clear the message.</p>
 */
function claudeLine(start: SessionStart): string {
  const named = option('--name', start.name);
  const greeting = start.greet === true ? ` ${SESSION_GREETING}` : '';
  if (start.resumeIfSaved === true) {
    return `${start.program} --resume ${start.sessionId}${named} || exec ${start.program} --session-id ${start.sessionId}${named}${greeting}`;
  }
  if (start.stayOpen === true) {
    return `${start.program} --resume ${start.resume}${named} || exec /bin/sh -c 'echo ${SESSION_NOT_NORMAL_END}; exec \${SHELL:-sh}'`;
  }
  return `exec ${start.program}${option('--resume', start.resume)}${option('--session-id', start.sessionId)}${named}${greeting}`;
}

/** The words after the session name of a new session's command: ` -c '<folder>'`, then ` -- ` and the login shell that runs claude. */
export function startWords(start: SessionStart): string {
  const folder = start.folder === undefined ? '' : ` -c '${start.folder}'`;
  return `${folder} -- ${loginShellUnderSh(claudeLine(start))}`;
}

/**
 * The id, the folder, the first message and the shell that stays, in the words of the consent text, each only when it was sent. The id and
 * the folder are of the checked alphabet; the rest is constant.
 */
export function startDetail(start: SessionStart): string {
  const resume = start.resume === undefined ? '' : ` resuming "${start.resume}"`;
  const folder = start.folder === undefined ? '' : ` in "${start.folder}"`;
  return `${resume}${folder}${flagDetail(start)}`;
}

/** The two flags the person approves: `greet` and `stayOpen` never stand together. */
function flagDetail(start: SessionStart): string {
  const greet = start.greet === true ? ` with the first message "${SESSION_GREETING}" if the conversation is new` : '';
  return start.stayOpen === true ? ', and leaves a shell open if Claude Code does not end normally' : greet;
}
