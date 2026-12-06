/**
 * What a NEW tmux session runs: the `start` request of `creds_open_terminal` (PLAN_open_terminal_attaches_a_session.md section 16).
 * Pure and free of `vscode`, like `sshSessionCommand.ts`, which builds the remote command from it. `creds-mcp` keeps the same rule a
 * second time in `SessionRule.cs`, and the live check `sessionRuleParityLeg` of `creds-mcp-itest.cjs` holds the two together.
 *
 * <p>Nothing of `start` is escaped. Each field is checked against a small alphabet, and the remote command is fixed text plus those
 * checked words, so no quoting rule of any login shell can be got wrong. The program is the one word `claude`, the id is 8-4-4-4-12
 * hexadecimal digits, and the folder is an absolute POSIX path of letters, digits, spaces and `/ . _ - + @`: no `#` (tmux formats
 * the text of `-c`), no `'`, `"`, `$`, backtick or backslash (a shell reads them), no control character, no leading `-`. The one
 * character of the alphabet a shell splits on, the space, is why the folder still stands in single quotes in the command.</p>
 */

/** The only program a new session may start. An allow-list of one. */
export const SESSION_START_PROGRAM = 'claude';

/** The longest folder, in characters. */
export const SESSION_FOLDER_MAX = 1024;

/** What a new session runs, checked: the program, and optionally the id to resume (lower case) and the folder to start in. */
export interface SessionStart {
  readonly program: typeof SESSION_START_PROGRAM;
  readonly resume?: string;
  readonly folder?: string;
}

export const SESSION_START_NEEDS_SESSION_SENTENCE = 'start needs session.';
export const SESSION_START_ATTACH_ONLY_SENTENCE = 'start cannot be used with sessionMode "attach-only": a reconnect never starts anything.';
export const SESSION_START_BAD_SHAPE_SENTENCE = 'start must be an object with the fields program, resume and folder only.';
export const SESSION_START_BAD_PROGRAM_SENTENCE = 'start.program must be "claude".';
export const SESSION_START_BAD_RESUME_SENTENCE = 'start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.';
export const SESSION_START_BAD_FOLDER_SENTENCE =
  `start.folder must be an absolute path on the host: it starts with "/", has 1 to ${SESSION_FOLDER_MAX} characters, and uses only letters, digits, spaces and these characters: / . _ - + @`;

const FIELDS: ReadonlySet<string> = new Set(['program', 'resume', 'folder']);
const RESUME_ID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const FOLDER = /^\/[A-Za-z0-9 ._+@/-]{0,1023}$/;
const LOWER_RESUME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (fields: Fields, key: string): boolean => Object.keys(fields).includes(key);
const isResumeId = (value: unknown): value is string => typeof value === 'string' && RESUME_ID.test(value);
const isLowerResumeId = (value: unknown): value is string => typeof value === 'string' && LOWER_RESUME_ID.test(value);
const isFolder = (value: unknown): value is string => typeof value === 'string' && FOLDER.test(value);

/** `start` with no session to start in, or with a mode that never starts anything. */
function placeRefusal(session: unknown, sessionMode: unknown): string | undefined {
  if (session === undefined) {
    return SESSION_START_NEEDS_SESSION_SENTENCE;
  }
  return sessionMode === 'attach-only' ? SESSION_START_ATTACH_ONLY_SENTENCE : undefined;
}

/** `start` is not an object, or has a field that is not one of the three. */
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
 * "not sent". Judged in this order: a session to start in, a mode that starts, the shape, the program, the id, the folder.
 */
export function startRefusal(session: unknown, sessionMode: unknown, start: unknown): string | undefined {
  if (start === undefined) {
    return undefined;
  }
  return placeRefusal(session, sessionMode) ?? shapeRefusal(start) ?? fieldsRefusal(start as Fields, isResumeId);
}

/** The program, the id (`isId` says what an id is), the folder. */
function fieldsRefusal(fields: Fields, isId: (value: unknown) => boolean): string | undefined {
  return programRefusal(fields) ?? sentRefusal(fields, 'resume', isId, SESSION_START_BAD_RESUME_SENTENCE) ?? sentRefusal(fields, 'folder', isFolder, SESSION_START_BAD_FOLDER_SENTENCE);
}

/** The checked `start` of a call that `startRefusal` passed: the id in lower case, a field that was not sent left out. `undefined` for no start. */
export function startOf(start: unknown): SessionStart | undefined {
  if (!isObject(start)) {
    return undefined;
  }
  const resume = typeof start.resume === 'string' ? { resume: start.resume.toLowerCase() } : {};
  const folder = typeof start.folder === 'string' ? { folder: start.folder } : {};
  return { program: SESSION_START_PROGRAM, ...resume, ...folder };
}

/** True for a start that is already the checked kind: the three known fields at most, the id in lower case. A hand-built one is not. */
export function isSessionStart(value: unknown): value is SessionStart {
  return isObject(value) && shapeRefusal(value) === undefined && fieldsRefusal(value, isLowerResumeId) === undefined;
}

/** The words after the session name of a new session's command: ` -c '<folder>'`, then ` -- claude`, then ` --resume <id>`. */
export function startWords(start: SessionStart): string {
  const folder = start.folder === undefined ? '' : ` -c '${start.folder}'`;
  const resume = start.resume === undefined ? '' : ` --resume ${start.resume}`;
  return `${folder} -- ${start.program}${resume}`;
}
