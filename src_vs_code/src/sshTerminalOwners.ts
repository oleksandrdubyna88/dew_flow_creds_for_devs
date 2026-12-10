/**
 * Which entry, of which account, and which tmux session, each SSH terminal of this window was opened for.
 *
 * <p>An SSH terminal's tab names its folder and entry (`Creds SSH: <folder> / <entry>`), but the tab is NOT how a
 * session is found again. Two entries may share a name in one folder, the same entry id may exist in two accounts, and
 * a move changes the folder half of the tab. A lookup by title would then bring another entry's session forward (a
 * shell on the wrong server), or on the password road close it, or miss this entry's own session after a move and
 * leave its tab, which holds the password in its environment, open. So reuse and disposal ask this map, keyed by the
 * terminal object (the extension host keeps one object per terminal for its whole life), and never the title.</p>
 *
 * <p>The identity of a terminal is (account, entry, session) (PLAN_open_terminal_attaches_a_session.md D4). A plain Connect
 * has no session, and its key can never equal the key of a session terminal: the third part of a session key is a text and
 * the third part of a plain key is `null`. So a plain Connect never finds a session terminal, a session call never finds a
 * plain terminal, and the password road, which closes only a plain terminal, never closes a session one.</p>
 *
 * <p>A terminal this window did not open (one restored after a reload) is nobody's, so it is neither reused nor
 * closed; Connect opens a new one beside it. No `vscode` import, and the keys are held weakly, so a closed terminal
 * leaves nothing behind.</p>
 */
const ownerOf = new WeakMap<object, string>();

/** One string per identity. A JSON array is unambiguous whatever the three texts hold, so two identities never collide. */
const ownerKey = (accountId: string, entryId: string, session: string | undefined): string => JSON.stringify([accountId, entryId, session ?? null]);

/** The target (`sshTargetKey`: login, host, port as one unambiguous text) each terminal was opened with. An entry may be edited while its tab is open. */
const targetOf = new WeakMap<object, string>();

/**
 * Remembers that `terminal` was opened for the entry `entryId` of the account `accountId`, and for `session` when it is a session call's,
 * and with `target` when the caller names it (a reuse then asks `openedForTarget`).
 */
export function claimSshTerminal(terminal: object, accountId: string, entryId: string, session?: string, target?: string): void {
  ownerOf.set(terminal, ownerKey(accountId, entryId, session));
  if (target !== undefined) {
    targetOf.set(terminal, target);
  }
}

/** True only for a terminal that was opened with exactly this target: after an edit of the host, the login or the port its tab is not the entry's any more. */
export function openedForTarget(terminal: object, target: string): boolean {
  return targetOf.get(terminal) === target;
}

/** True only for a terminal this window opened for that entry of that account, and for that session (none: a plain Connect's). */
export function isSshTerminalOf(terminal: object, accountId: string, entryId: string, session?: string): boolean {
  return ownerOf.get(terminal) === ownerKey(accountId, entryId, session);
}

/**
 * The end of the last task of each identity that has one running or waiting. An entry leaves the map when its task is the
 * last one and has ended, so the map holds only the identities in flight.
 */
const tails = new Map<string, Promise<void>>();

/**
 * Runs `task` after every earlier task of the same (account, entry, session) has ended, and returns the task's own result.
 *
 * <p>The lookup of a live terminal and the creation of the terminal are one step per identity: a second call for the same
 * three values waits for the first one, and then finds the terminal it made (D4). A task that throws or rejects does not hold
 * the next one back. Tasks of different identities do not wait for each other.</p>
 */
export function runOnePerIdentity<T>(accountId: string, entryId: string, session: string, task: () => Promise<T>): Promise<T> {
  const key = ownerKey(accountId, entryId, session);
  const earlier = tails.get(key) ?? Promise.resolve();
  const run = earlier.then(task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) {
      tails.delete(key);
    }
  });
  return run;
}
