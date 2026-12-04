import * as fs from 'node:fs';
import { type BoardFs, nodeBoardFs, ownerFolderOf, takeCloseRequest, writeState } from './bridgeBoard';
import { BridgeSession, type BridgeConnection, type SessionState } from './bridgeSession';
import { HEARTBEAT_MS, type Holding, type LockFs, WindowLock, nodeLockFs } from './windowLock';

/**
 * The Remote Bridges of this window, one session each (change 11.1, the 72-hour slice, S2), and the rule that ONE window owns a bridge.
 *
 * <p>Every window of a profile shares the storage folder, so two windows could each keep a bridge to the same server, and their notes
 * would replace each other on every reconnect. A bridge's owner is a {@link WindowLock} in that folder: the window that takes it keeps it
 * with a heartbeat; a second window is refused ("owned elsewhere"), it does not take the bridge over. A window frozen past the lock's TTL
 * can lose it; its session learns that at the next retry and closes.</p>
 */

/** The owner of one bridge, while held. */
export interface Ownership {
  owns(): boolean;
  release(): Promise<void>;
  /** Puts the bridge's state on the board every window reads (F-M7-8). Absent where no board is kept (a test of the sessions alone). */
  publish?(state: SessionState): void;
}

/**
 * Takes the owner lock of `key` in `ownersDir`, or `undefined` when another window holds it. `onCloseRequest` is called when another
 * window asks, through the board, to close this bridge; `onHeld` when a beat finds the bridge held by a lock (`bridgeHolds.ts`).
 */
export type TakeOwnership = (key: string, onCloseRequest?: () => void, onHeld?: () => void, onLost?: () => void) => Promise<Ownership | undefined>;

/** Options of {@link windowOwnership} beyond the folders. */
export interface OwnershipOptions {
  /** How a holder that broke in waits (a test drives it). */
  readonly wait?: (ms: number) => Promise<void>;
  /** Clause 5, read at every beat: whether `key` is held for THIS window (a lock in any window wrote a hold it has not acted since). */
  readonly held?: (key: string) => boolean;
}

/** `<accountId>:<nodeId>` (`entityKey`) split at its LAST colon: a node id is a UUID and has none, an account id may. */
export function splitBridgeKey(key: string): { readonly accountId: string; readonly nodeId: string } {
  const at = key.lastIndexOf(':');
  return { accountId: key.slice(0, at), nodeId: key.slice(at + 1) };
}

/**
 * The production owner: a {@link WindowLock} per bridge, beaten every {@link HEARTBEAT_MS}, asked after each beat whether it is still ours.
 * While ours, each beat also reads the board's close request for this acquisition, and `publish` writes the state beside the lock.
 */
export function windowOwnership(ownersDir: string, io: LockFs = nodeLockFs(), board: BoardFs = nodeBoardFs(), options: OwnershipOptions = {}): TakeOwnership {
  return async (key, onCloseRequest, onHeld, onLost) => {
    await fs.promises.mkdir(ownersDir, { recursive: true });
    const folder = ownerFolderOf(ownersDir, key);
    const lock = new WindowLock(folder, io);
    const held = await lock.take();
    if (held === undefined || !(await settled(lock, held, options.wait ?? sleep))) {
      return undefined;
    }
    return ownedBridge({ lock, held, key, folder, board, isHeld: options.held }, { onCloseRequest, onHeld, onLost });
  };
}

interface Owned {
  readonly lock: WindowLock;
  readonly held: Holding;
  readonly key: string;
  readonly folder: string;
  readonly board: BoardFs;
  readonly isHeld: ((key: string) => boolean) | undefined;
}

/** The heartbeat of one acquisition, and the {@link Ownership} its session sees. */
function ownedBridge(owned: Owned, calls: { readonly onCloseRequest?: () => void; readonly onHeld?: () => void; readonly onLost?: () => void }): Ownership {
  const { lock, held, key, folder, board } = owned;
  let ours = true;
  // Set by `release()` and never cleared: a beat already running when the bridge is let go must not make it ours again.
  let released = false;
  const { publish, republish } = statePublisher(board, folder, { id: held.id, ...splitBridgeKey(key) }, () => ours);
  /** A beat that found the lock still ours: a hold closes it; else the state again, and a close request another window left. */
  const whileOurs = async (): Promise<void> => {
    if (heldNow(owned, calls.onHeld)) {
      return;
    }
    republish();
    // Checked again after the read, in the same step as the call: a release while it waited may already have let a new bridge of this
    // key be opened, and the callback closes by key.
    const asked = await takeCloseRequest(board, folder, held.id);
    if (asked && !released) {
      obey(calls.onCloseRequest);
    }
  };
  const onBeat = async (still: boolean): Promise<void> => {
    const was = ours;
    ours = still && !released;
    if (ours) {
      await whileOurs();
      return;
    }
    // The lock was broken under a live holder (a frozen host, or a claim moved aside with three windows at once): its connection must
    // end now, not at its next retry, or two windows serve (the M7 review, 2026-12-04). The restore record stays.
    obey(lostNow(was, released) ? calls.onLost : undefined);
  };
  const beat = setInterval(() => {
    void lock
      .beat(held)
      .then(() => lock.holds(held))
      .then(onBeat)
      .catch(() => undefined);
  }, HEARTBEAT_MS);
  beat.unref();
  return {
    publish,
    owns: () => ours,
    release: async () => {
      clearInterval(beat);
      released = true;
      ours = false;
      await lock.release(held);
    },
  };
}

/** Ours until this beat, and not let go by this window: the lock was broken under it. */
function lostNow(was: boolean, released: boolean): boolean {
  return was && !released;
}

function obey(callback: (() => void) | undefined): void {
  callback?.();
}

/** A lock in another window (*Lock Vaults* is the person's word for the whole machine) closes this bridge within a beat (§4.7). */
function heldNow(owned: Owned, onHeld: (() => void) | undefined): boolean {
  if (owned.isHeld?.(owned.key) !== true) {
    return false;
  }
  onHeld?.();
  return true;
}

/**
 * A holder that broke a stale lock waits one beat and a second before it serves, then asks again whether the lock is its own: a holder it
 * moved aside by mistake (three windows at once, `windowLock.ts`) learns at that beat that it lost, so two never serve at once (F-M7-7).
 */
async function settled(lock: WindowLock, held: Holding, wait: (ms: number) => Promise<void>): Promise<boolean> {
  if (held.broke !== true) {
    return true;
  }
  await wait(BROKE_IN_WAIT_MS);
  if (await lock.holds(held)) {
    return true;
  }
  await lock.release(held);
  return false;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** How long a holder that broke in waits before it serves: one heartbeat of the holder it may have moved, and a second. */
export const BROKE_IN_WAIT_MS = HEARTBEAT_MS + 1_000;

/**
 * The board's writer of one acquisition (F-M7-8): one write at a time, in order, so a later state never lands under an earlier one; only
 * while `ours`; never `closed` (the release removes the folder). `republish` writes the last state again at a beat, so one write that
 * failed (a file held by a scanner on Windows) does not hide the bridge from the other windows for good.
 */
function statePublisher(board: BoardFs, folder: string, who: { readonly id: string; readonly accountId: string; readonly nodeId: string }, ours: () => boolean): { publish(state: SessionState): void; republish(): void } {
  let writes = Promise.resolve();
  let last: SessionState | undefined;
  const publish = (state: SessionState): void => {
    last = state;
    writes = writes.then(() => (ours() && state !== 'closed' ? writeState(board, folder, { ...who, state }) : undefined)).catch(() => undefined);
  };
  return { publish, republish: () => (last === undefined ? undefined : publish(last)) };
}

interface Held {
  readonly session: BridgeSession;
  readonly ownership: Ownership;
}

export interface BridgeSessionsDeps {
  readonly takeOwnership: TakeOwnership;
  readonly unlocked: () => boolean;
  /** A session changed state: the tree repaints, the log says what happened. */
  readonly onState: (key: string, state: SessionState) => void;
}

export class BridgeSessions {
  private readonly held = new Map<string, Held>();
  /** The release of each owner lock let go, so a Close that comes after the session's own `closed` still waits for it. */
  private readonly releases = new Map<string, Promise<void>>();

  constructor(private readonly deps: BridgeSessionsDeps) {}

  /** Whether `key` has a bridge this window keeps: open, reconnecting, or waiting for the unlock. */
  has(key: string): boolean {
    const held = this.held.get(key);
    return held !== undefined && held.session.state !== 'closed';
  }

  /** The state of this window's own bridge to `key`, or `undefined` when this window keeps none. */
  stateOf(key: string): SessionState | undefined {
    return this.has(key) ? this.held.get(key)?.session.state : undefined;
  }

  remotePathFor(key: string): string | undefined {
    return this.held.get(key)?.session.remotePath;
  }

  /**
   * A new session for `key`, replacing this window's own if it had one. Its first connection is the person's: when it fails, the session
   * ends and the owner lock is let go. `'owned-elsewhere'` when another window holds the bridge.
   */
  async open(key: string, connect: (first: boolean) => Promise<BridgeConnection | undefined>): Promise<{ readonly remotePath: string } | 'owned-elsewhere' | undefined> {
    const session = await this.start(key, connect);
    return session === undefined ? 'owned-elsewhere' : session.begin();
  }

  /**
   * A bridge the person opened before this window started (D8): its session connects in the background and retries until it can, with
   * no person asked. `false` when another window holds it (that window keeps it; this one stays out).
   */
  async restore(key: string, connect: (first: boolean) => Promise<BridgeConnection | undefined>): Promise<boolean> {
    const session = await this.start(key, connect);
    session?.resume();
    return session !== undefined;
  }

  /** A new session for `key` under this window's ownership, replacing this window's own; `undefined` when another window owns it. */
  private async start(key: string, connect: (first: boolean) => Promise<BridgeConnection | undefined>): Promise<BridgeSession | undefined> {
    await this.close(key);
    // Held by a lock: closed, the owner lock let go, and the restore record kept (a lock is not a Close).
    const closeKept = (): void => void this.close(key).catch(() => undefined);
    const ownership = await this.deps.takeOwnership(key, () => void this.closeByRequest(key), closeKept, closeKept);
    if (ownership === undefined) {
      return undefined;
    }
    const session = new BridgeSession({
      connect,
      unlocked: this.deps.unlocked,
      owns: ownership.owns,
      onState: (state) => {
        if (state === 'closed') {
          void this.forget(key, session);
        }
        ownership.publish?.(state);
        this.deps.onState(key, state);
      },
    });
    this.held.set(key, { session, ownership });
    ownership.publish?.(session.state);
    return session;
  }

  /**
   * Set by the commands: what a close asked by ANOTHER window also does here, in the holder (its restore record goes, so the bridge does
   * not come back at the next unlock or reboot, whether or not the asking window saw the close).
   */
  whenClosedByRequest: ((key: string) => void) | undefined;

  /** Another window asked, through the board, to close `key`: the same Close as the person's here, then `whenClosedByRequest`. */
  private async closeByRequest(key: string): Promise<void> {
    const had = this.held.has(key);
    // The session is ended and forgotten before the lock is let go; a release that fails (a folder a scanner holds on Windows) must not
    // keep the restore record of a bridge that is closed, nor reject into the extension host: the lock goes stale and is broken later.
    // The record goes only when the session really went: a stop that threw leaves it held, and then its record must stay.
    await this.close(key).catch(() => undefined);
    if (had && !this.held.has(key)) {
      this.whenClosedByRequest?.(key);
    }
  }

  /** Close `key`'s bridge: no reconnect, the owner lock let go. `true` when there was one. */
  async close(key: string): Promise<boolean> {
    const held = this.held.get(key);
    if (held === undefined) {
      return false;
    }
    held.session.close();
    await this.forget(key, held.session);
    return true;
  }

  /** The keys of the bridges this window keeps. */
  keys(): string[] {
    return [...this.held.keys()].filter((key) => this.has(key));
  }

  /** The vault locked: every connection ends now, and each session waits for the unlock. */
  lockAll(): void {
    for (const held of this.held.values()) {
      held.session.lock();
    }
  }

  /** The vault unlocked: every waiting session connects again. */
  unlockAll(): void {
    for (const held of this.held.values()) {
      held.session.unlock();
    }
  }

  /** The window is going: every bridge closes and every owner lock is let go. */
  dispose(): void {
    for (const key of [...this.held.keys()]) {
      void this.close(key);
    }
  }

  private forget(key: string, session: BridgeSession): Promise<void> {
    const held = this.held.get(key);
    if (held?.session !== session) {
      return this.releases.get(key) ?? Promise.resolve();
    }
    this.held.delete(key);
    const released = held.ownership.release().finally(() => {
      if (this.releases.get(key) === released) {
        this.releases.delete(key);
      }
    });
    this.releases.set(key, released);
    return released;
  }
}
