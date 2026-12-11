/**
 * When the shell a composed line is pinned to does not start in a WSL window (security review 2026-12-06, finding 5, owner's
 * follow-up): the terminal ends at once with a failure code, and the person is told which distribution and which shell, and may
 * retry. Pure: the times, the code and the names are arguments, so the decision is table tested; the `vscode` half is
 * `pinnedTerminal.watchComposedStart`.
 */

/** A terminal that ends with a failure code within this time of being opened did not start its shell. */
export const START_WINDOW_MS = 5000;

/** Whether a terminal that closed `closedAt - openedAt` ms after it opened, with `code`, never started its shell. A close by the person has no code. */
export function failedToStart(openedAt: number, closedAt: number, code: number | undefined): boolean {
  return code !== undefined && code !== 0 && closedAt - openedAt <= START_WINDOW_MS;
}

/** The sentence: the distribution (when it is known), the shell that did not start, and what to do. */
export function shellStartSentence(distro: string, shellPath: string): string {
  const where = distro.length > 0 ? `the WSL distribution "${distro}"` : 'this WSL window';
  return `The terminal could not start ${shellPath} in ${where}: the shell is missing or cannot run there, so the line was not typed. Install it in that distribution (it is the system shell, \`sh\`), or choose Retry.`;
}
