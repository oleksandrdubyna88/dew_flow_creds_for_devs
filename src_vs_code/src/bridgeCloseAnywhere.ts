import { type BoardEntry, type BoardFs, type BoardWatch, closeElsewhere, frozenHolder, lockState } from './bridgeBoard';
import { splitBridgeKey } from './bridgeSessions';
import { entityKey } from './entityFlags';

/**
 * The person's Close of a Remote Bridge from ANY VS Code window (F-M7-8, `research/PLAN_bridge_every_window.md`). This window's own bridge
 * closes here; one another window holds is asked to close through the board, and is believed closed only when that window's lock is let
 * go. Its restore record (the bridge comes back after a reboot) goes only then: a bridge that stays open keeps it. Pure of `vscode`.
 */

/** How it ended: `closed`, `not-open` (nothing held it), or `no-answer` (another window holds it and did not let go). */
export type CloseOutcome = 'closed' | 'not-open' | 'no-answer';

export interface CloseAnywhereDeps {
  /** The new flow's switch (§4.5); off, only this window's old road is closed. */
  readonly flowOn: boolean;
  /** Whether this window holds the bridge to `key`. */
  readonly holdsHere: (key: string) => boolean;
  /** This window's Close (`closeScoped` of `agentCommands.ts`): `true` when it had one. */
  readonly closeHere: (accountId: string, nodeId: string) => Promise<boolean>;
  /** Drops the restore record of the bridge. */
  readonly removeOptIn: (accountId: string, nodeId: string) => void;
  /** The board; absent, a Close reaches this window's bridges only. */
  readonly board?: { readonly io: BoardFs; readonly watch: Pick<BoardWatch, 'entryFor' | 'folderOf' | 'poll'> };
  readonly sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Board = NonNullable<CloseAnywhereDeps['board']>;

/** The board, when the bridge to `key` may be another window's: the new flow is on and this window does not hold it. */
function boardFor(deps: CloseAnywhereDeps, key: string): Board | undefined {
  return deps.flowOn && !deps.holdsHere(key) ? deps.board : undefined;
}

/** Where the bridge to a key is held, as far as this window can tell. */
type Where =
  | { readonly kind: 'here' }
  | { readonly kind: 'there'; readonly board: Board; readonly entry: Pick<BoardEntry, 'folder' | 'id'> }
  /** Its lock could not be read: whether another window holds it is not known, so nothing is closed and no restore record goes. */
  | { readonly kind: 'unknown'; readonly board: Board };

/**
 * Where the bridge to `key` is held. The board's entry first; with none (its state not written yet, or this window's read is old), a
 * fresh lock still counts: that window holds it, and its restore record is not this window's to drop.
 */
async function whereHeld(deps: CloseAnywhereDeps, key: string): Promise<Where> {
  const board = boardFor(deps, key);
  if (board === undefined) {
    return { kind: 'here' };
  }
  const entry = board.watch.entryFor(key);
  return entry === undefined ? lockOf(board, board.watch.folderOf(key)) : { kind: 'there', board, entry };
}

/**
 * The lock of `folder` when the board has no entry, read as `lockState` reads it for a close (no acquisition asked yet, so any live holder
 * is `taken`): a live holder is another window's; none (the folder gone, or a holder gone stale) is this window's to close; anything
 * else (a folder without `holder.json`, an empty or broken one, a read that failed) is unknown, and closes nothing.
 */
async function lockOf(board: Board, folder: string): Promise<Where> {
  const reading = await lockState(board.io, folder, '');
  if (reading.kind === 'taken') {
    return { kind: 'there', board, entry: { folder, id: reading.id } };
  }
  return reading.kind === 'released' ? releasedOrFrozen(board, folder) : { kind: 'unknown', board };
}

/**
 * A lock with no live beat: this window's to close, unless its holder's process still runs. A frozen holder thaws with its bridge up, so it
 * is asked like a live one, and its restore record goes only when it lets the lock go (the F-M7-8 follow-up).
 */
async function releasedOrFrozen(board: Board, folder: string): Promise<Where> {
  const frozen = await frozenHolder(board.io, folder);
  return frozen === undefined ? { kind: 'here' } : { kind: 'there', board, entry: { folder, id: frozen.id } };
}

/** This window's own Close. */
async function closeHere(deps: CloseAnywhereDeps, accountId: string, nodeId: string): Promise<CloseOutcome> {
  return (await deps.closeHere(accountId, nodeId)) ? 'closed' : 'not-open';
}

/** The request to the holding window, and the restore record dropped once its lock is let go. */
async function closeThere(deps: CloseAnywhereDeps, there: { readonly board: Board; readonly entry: Pick<BoardEntry, 'folder' | 'id'> }, accountId: string, nodeId: string): Promise<CloseOutcome> {
  const outcome = await closeElsewhere(there.board.io, there.entry, deps.sleep ?? realSleep);
  if (outcome === 'closed') {
    deps.removeOptIn(accountId, nodeId);
  }
  await there.board.watch.poll();
  return outcome;
}

export function closeAnywhereOf(deps: CloseAnywhereDeps): (accountId: string, nodeId: string) => Promise<CloseOutcome> {
  return async (accountId, nodeId) => {
    const where = await whereHeld(deps, entityKey(accountId, nodeId));
    if (where.kind === 'here') {
      return closeHere(deps, accountId, nodeId);
    }
    if (where.kind === 'unknown') {
      await where.board.watch.poll();
      return 'no-answer';
    }
    return closeThere(deps, where, accountId, nodeId);
  };
}

/** What the holder does when another window's request closed its bridge to `key`: the restore record goes (set on the sessions). */
export function closedByRequestOf(removeOptIn: CloseAnywhereDeps['removeOptIn']): (key: string) => void {
  return (key) => {
    const { accountId, nodeId } = splitBridgeKey(key);
    removeOptIn(accountId, nodeId);
  };
}
