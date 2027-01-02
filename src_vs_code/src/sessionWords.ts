/**
 * What a tmux session may be called and which folder on a host it may start in: one rule for `creds_open_terminal` (`sshSessionStart.ts`)
 * and for a Terminal entry that keeps Claude Code in tmux (`claudeTmux.ts`). Pure, and it imports nothing, so both may read it.
 */

/** The longest folder, in characters. */
export const SESSION_FOLDER_MAX = 1024;

/** The longest name of a tmux session (and of `start.name`), and the one pattern: 1 to 64 characters, the first not a `-`. */
export const SESSION_NAME_MAX = 64;
/** As text too: the entity form checks them while the person types. */
export const SESSION_PATTERNS = { name: '^\\w[\\w-]{0,63}$', folder: '^/[A-Za-z0-9 ._+@/-]{0,1023}$' } as const;
const SESSION_NAME = new RegExp(SESSION_PATTERNS.name);
const FOLDER = new RegExp(SESSION_PATTERNS.folder);

/** True for a text of the alphabet and the length: the one test of a name, used by the parse and again by the remote command. */
export function isSessionName(value: unknown): value is string {
  return typeof value === 'string' && SESSION_NAME.test(value);
}

/** An absolute POSIX path of letters, digits, spaces and `/ . _ - + @`: nothing that a shell or tmux reads, but the space. */
export function isSessionFolder(value: unknown): value is string {
  return typeof value === 'string' && FOLDER.test(value);
}
