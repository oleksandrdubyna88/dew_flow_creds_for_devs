import { type BoardEntry, type BoardFs, type BoardWatch, closeElsewhere } from './bridgeBoard';
import { entityKey } from './entityFlags';

/**
 * The person's Close of a Remote Bridge from ANY VS Code window (F-M7-8, `todo/PLAN_bridge_every_window.md`). This window's own bridge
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
  readonly board?: { readonly io: BoardFs; readonly watch: Pick<BoardWatch, 'entryFor' | 'poll'> };
  readonly sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Board = NonNullable<CloseAnywhereDeps['board']>;

/** The board, when the bridge to `key` may be another window's: the new flow is on and this window does not hold it. */
function boardFor(deps: CloseAnywhereDeps, key: string): Board | undefined {
  return deps.flowOn && !deps.holdsHere(key) ? deps.board : undefined;
}

/** The board and its entry of a bridge another window holds, or `undefined` when this window must close it itself. */
function heldElsewhere(deps: CloseAnywhereDeps, key: string): { readonly board: Board; readonly entry: BoardEntry } | undefined {
  const board = boardFor(deps, key);
  if (board === undefined) {
    return undefined;
  }
  const entry = board.watch.entryFor(key);
  return entry === undefined ? undefined : { board, entry };
}

/** This window's own Close. */
async function closeHere(deps: CloseAnywhereDeps, accountId: string, nodeId: string): Promise<CloseOutcome> {
  return (await deps.closeHere(accountId, nodeId)) ? 'closed' : 'not-open';
}

/** The request to the holding window, and the restore record dropped once its lock is let go. */
async function closeThere(deps: CloseAnywhereDeps, there: { readonly board: Board; readonly entry: BoardEntry }, accountId: string, nodeId: string): Promise<CloseOutcome> {
  const outcome = await closeElsewhere(there.board.io, there.entry, deps.sleep ?? realSleep);
  if (outcome === 'closed') {
    deps.removeOptIn(accountId, nodeId);
  }
  await there.board.watch.poll();
  return outcome;
}

export function closeAnywhereOf(deps: CloseAnywhereDeps): (accountId: string, nodeId: string) => Promise<CloseOutcome> {
  return (accountId, nodeId) => {
    const there = heldElsewhere(deps, entityKey(accountId, nodeId));
    return there === undefined ? closeHere(deps, accountId, nodeId) : closeThere(deps, there, accountId, nodeId);
  };
}
