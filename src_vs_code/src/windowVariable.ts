/**
 * The number of this window, in the terminals of this window (PLAN_open_terminal_attaches_a_session.md S6).
 *
 * <p>The extension writes `CREDS_WINDOW=<pid>` into the environment collection it already holds, so every terminal opened
 * afterwards in this window has it, and so has an agent started in one of them (measured in a local window and in a
 * Remote-WSL window, M5). `creds-mcp` reads it and asks that window first for a call that opens a session terminal.</p>
 *
 * <p>The pid is the number in the announcement's file name (`credsAgentServer.announce` writes `process.pid`), and that file is
 * not secret. The value is a hint and no permission: a window that does not hold the entry answers `not_found` and the walk goes
 * on, the entry's switches and the consent dialog decide in whichever window answers, and a wrong, dead or missing value leaves
 * the order of today. Pure: no `vscode` value is imported here, so a test needs no stub.</p>
 *
 * <p>Said plainly (plan section 5): it works for an agent started in an integrated terminal of that window that was opened after
 * the extension wrote the variable. An agent started from a panel or a desktop app has no variable and gets today's order.</p>
 */

/** The name `creds-mcp` reads: `Endpoints.WindowVariable` in `src_broker_client`. */
export const WINDOW_VARIABLE = 'CREDS_WINDOW';

/** What the function needs of the collection: one write. */
export interface WindowVariableTarget {
  replace(variable: string, value: string): void;
}

/** Write this window's number. A pid that is not a positive whole number is not written: a wrong value must change nothing. */
export function markWindowInTerminals(collection: WindowVariableTarget, pid: number): void {
  if (Number.isSafeInteger(pid) && pid > 0) {
    collection.replace(WINDOW_VARIABLE, String(pid));
  }
}
