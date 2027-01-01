import * as crypto from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import type { SessionState } from './bridgeSession';
import { entityKey } from './entityFlags';
import { LOCK_TTL_MS } from './windowLock';

/**
 * The bridge board (F-M7-8): what every VS Code window of this PC reads to know the bridges ANOTHER
 * window holds, and how it asks that window to close one.
 *
 * <p>It lives in the owner folders of `bridgeSessions.ts`: one folder per bridge, `<owners>/<sha256(key)[0:32]>/`, whose `holder.json` is the
 * {@link WindowLock} of the holding window (`{ id, at }`, beaten every 4 s). Beside it the holder writes `state.json` (`{ id, accountId,
 * nodeId, state, at }`), and another window may write `close-request.json` (`{ id, at }`). Every file carries the lock ACQUISITION id: a
 * state is believed only while the fresh `holder.json` names the same id, and a request is obeyed only by that acquisition, so a crashed
 * holder's leftovers never speak for its successor. The release of the lock removes the folder, and both files with it.</p>
 *
 * <p>Pure of `vscode`: the filesystem and the clock arrive as a port.</p>
 */

export const HOLDER_FILE = 'holder.json';
export const STATE_FILE = 'state.json';
export const REQUEST_FILE = 'close-request.json';
/** How long a window that asked another to close a bridge waits for the lock to be let go. */
export const CLOSE_WAIT_MS = 10_000;
/**
 * A close request older than this is nobody's: whoever reads it deletes it. The same span as the asker's wait, counted from the same
 * instant, so a holder never obeys a request after its asker has told the person "still open".
 */
export const REQUEST_TTL_MS = CLOSE_WAIT_MS;
/** How often a window reads the board (the lock's heartbeat). */
export const BOARD_POLL_MS = 4_000;

/** The states a held bridge can be in; `closed` is never on the board (the release removes the folder). */
const LIVE_STATES: readonly SessionState[] = ['connecting', 'open', 'waiting', 'locked'];

/** What the board needs of a filesystem. `readFile` answers `undefined` only for a file that is not there, and throws on any other error. */
export interface BoardFs {
  /** The names in `dir`; an empty list when `dir` is not there. */
  list(dir: string): Promise<readonly string[]>;
  readFile(file: string): Promise<string | undefined>;
  writeFile(file: string, text: string): Promise<void>;
  /** Atomic within a directory: the destination is replaced, never briefly absent. */
  rename(from: string, to: string): Promise<void>;
  /** Removes one file; a file that is not there is no error. */
  removeFile(file: string): Promise<void>;
  /** Whether `path` is there; `false` only when it is not, and a throw on any other error. */
  exists(path: string): Promise<boolean>;
  now(): number;
  /** Whether process `pid` runs. Absent: no holder is known alive past its beat, and a stale one reads as dead. */
  alive?(pid: number): boolean;
}

/** One bridge another window (or this one) holds, as the board shows it. */
export interface BoardEntry {
  readonly key: string;
  readonly accountId: string;
  readonly nodeId: string;
  readonly state: SessionState;
  /** The lock acquisition that wrote it. */
  readonly id: string;
  readonly folder: string;
}

/** The owner folder of `key`: the one name `windowOwnership` takes its lock in. */
export function ownerFolderOf(ownersDir: string, key: string): string {
  return nodePath.join(ownersDir, crypto.createHash('sha256').update(key).digest('hex').slice(0, 32));
}

/** Writes `text` as `file` so that no reader sees it half-written: a draft named for `id`, then a rename. */
export async function writeAtomic(io: BoardFs, file: string, id: string, text: string): Promise<void> {
  const draft = `${file}.${id}.draft`;
  await io.writeFile(draft, text);
  await io.rename(draft, file);
}

/** The holder's state of its bridge, for every window: written at each state change, by the acquisition `id` only. */
export function writeState(io: BoardFs, folder: string, entry: { readonly id: string; readonly accountId: string; readonly nodeId: string; readonly state: SessionState }): Promise<void> {
  return writeAtomic(io, nodePath.join(folder, STATE_FILE), entry.id, JSON.stringify({ ...entry, at: io.now() }));
}

/** `raw` parsed, or `undefined` when it is not JSON. */
function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** A JSON object of `raw`, or `undefined` for anything else (an empty or broken file is no record, never a throw). */
export function objectOf(raw: string | undefined): Record<string, unknown> | undefined {
  const value = raw === undefined ? undefined : parsed(raw);
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

/** The lock's holder, with its process where one is written; `undefined` when the file is absent, empty or not that shape. */
export interface HolderRecord {
  readonly id: string;
  readonly at: number;
  readonly pid?: unknown;
}

function holderOf(raw: string | undefined): HolderRecord | undefined {
  const record = objectOf(raw);
  return record !== undefined && typeof record.id === 'string' && typeof record.at === 'number' ? { id: record.id, at: record.at, pid: record.pid } : undefined;
}

/**
 * Whether the window of `holder` may still have its bridge up: it beat within {@link LOCK_TTL_MS}, or its process still runs. The second is
 * a frozen window (a debugger, a stall, a PC that slept): it may thaw and beat again, so a Close asks it like a live one (#505). A holder
 * with no process id (an older build) that went quiet reads as dead. A process id that the system gave to another program reads as alive:
 * the person is then told that the close is not confirmed, which is the safe answer.
 */
function mayStillServe(io: BoardFs, holder: HolderRecord): boolean {
  return isFresh(io, holder) || runs(io, holder.pid);
}

/** Whether `pid` is a process id, and that process runs. */
export function runs(io: BoardFs, pid: unknown): boolean {
  return Number.isInteger(pid) && (pid as number) > 0 && io.alive?.(pid as number) === true;
}

/** The holder of `folder` while it is fresh (it beat within {@link LOCK_TTL_MS}), else `undefined`. */
export async function freshHolder(io: BoardFs, folder: string): Promise<{ readonly id: string } | undefined> {
  const holder = await holderIn(io, folder);
  return holder !== undefined && isFresh(io, holder) ? holder : undefined;
}

/** The holder of `folder`, fresh or not; `undefined` when none can be read there. */
export async function holderIn(io: BoardFs, folder: string): Promise<HolderRecord | undefined> {
  return holderOf(await io.readFile(nodePath.join(folder, HOLDER_FILE)));
}

/** Whether the holder beat within {@link LOCK_TTL_MS}. */
export function isFresh(io: BoardFs, holder: HolderRecord): boolean {
  return io.now() - holder.at < LOCK_TTL_MS;
}

interface StateRecord {
  readonly id: string;
  readonly accountId: string;
  readonly nodeId: string;
  readonly state: SessionState;
}

/** Whether a parsed `state.json` has every field, and a live state. */
function isStateRecord(record: Record<string, unknown>): record is Record<string, unknown> & StateRecord {
  return [typeof record.id === 'string', typeof record.accountId === 'string', typeof record.nodeId === 'string', LIVE_STATES.includes(record.state as SessionState)].every(Boolean);
}

/** The bridge a state record names, when it was written by acquisition `id` and holds a live state; else `undefined`. */
function stateFor(record: Record<string, unknown> | undefined, id: string): Omit<StateRecord, 'id'> | undefined {
  return record !== undefined && isStateRecord(record) && record.id === id ? { accountId: record.accountId, nodeId: record.nodeId, state: record.state } : undefined;
}

/** One folder's entry, or `undefined`: a stale or absent holder, a broken state, another acquisition's state, a state for another key. */
async function entryIn(io: BoardFs, ownersDir: string, folder: string): Promise<BoardEntry | undefined> {
  const holder = await freshHolder(io, folder);
  if (holder === undefined) {
    return undefined;
  }
  const state = stateFor(objectOf(await io.readFile(nodePath.join(folder, STATE_FILE))), holder.id);
  if (state === undefined) {
    return undefined;
  }
  const key = entityKey(state.accountId, state.nodeId);
  // A state that names another bridge than its folder's is not believed: the folder is the lock, and the lock is the truth.
  return ownerFolderOf(ownersDir, key) === folder ? { key, ...state, id: holder.id, folder } : undefined;
}

/** Every bridge held on this PC now, by key order. A folder that cannot be read is left out; the board never throws. */
export async function readBoard(io: BoardFs, ownersDir: string): Promise<readonly BoardEntry[]> {
  let names: readonly string[];
  try {
    names = await io.list(ownersDir);
  } catch {
    return [];
  }
  const entries = await Promise.all(names.map((name) => entryIn(io, ownersDir, nodePath.join(ownersDir, name)).catch(() => undefined)));
  return entries.filter((entry): entry is BoardEntry => entry !== undefined).sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Asks the holder of `entry` to close it, as of `at` (the start of the asker's wait). `false` when the request could not be written (the
 * folder is gone: the lock was let go).
 */
export async function requestClose(io: BoardFs, entry: Pick<BoardEntry, 'folder' | 'id'>, at: number = io.now()): Promise<boolean> {
  try {
    await writeAtomic(io, nodePath.join(entry.folder, REQUEST_FILE), entry.id, JSON.stringify({ id: entry.id, at }));
    return true;
  } catch {
    return false;
  }
}

/**
 * The holder's look at its folder, at each beat: `true` when a fresh request names its own acquisition `id` (the request is then
 * deleted). A request that is stale, broken or for another acquisition is deleted and answered `false`.
 */
export async function takeCloseRequest(io: BoardFs, folder: string, id: string): Promise<boolean> {
  const file = nodePath.join(folder, REQUEST_FILE);
  const raw = await io.readFile(file);
  if (raw === undefined) {
    return false;
  }
  const ours = isRequestFor(objectOf(raw), id, io.now());
  // A delete that fails must not stop the close it was for: a second read of the same request closes nothing new.
  await io.removeFile(file).catch(() => undefined);
  return ours;
}

/** Whether a request record is fresh (younger than {@link REQUEST_TTL_MS}) and names acquisition `id`. */
function isRequestFor(request: Record<string, unknown> | undefined, id: string, now: number): boolean {
  return request?.id === id && typeof request.at === 'number' && now - request.at < REQUEST_TTL_MS;
}

/** What the lock of a bridge says to a window that asked acquisition `id` to close it. */
export type LockReading =
  | { readonly kind: 'held' }
  /** No live holder: the folder is gone, or `holder.json` names another acquisition that went stale. */
  | { readonly kind: 'released' }
  /** Another acquisition holds it NOW, or went quiet while its process still runs ({@link mayStillServe}): not closed. */
  | { readonly kind: 'taken'; readonly id: string }
  /** `holder.json` cannot be read, is not a holder, or is not written yet in a folder that is there (a take in progress): never a close. */
  | { readonly kind: 'unknown' };

/** Reads the lock of `folder` for a window that asked acquisition `id` to close. Never throws. */
export async function lockState(io: BoardFs, folder: string, id: string): Promise<LockReading> {
  let raw: string | undefined;
  try {
    raw = await io.readFile(nodePath.join(folder, HOLDER_FILE));
  } catch {
    return { kind: 'unknown' };
  }
  return raw === undefined ? folderReading(io, folder) : readingOf(io, holderOf(raw), id);
}

/** No `holder.json`: released only when the folder is gone too; a folder without it is a take between its `mkdir` and its write. */
async function folderReading(io: BoardFs, folder: string): Promise<LockReading> {
  const there = await io.exists(folder).catch(() => undefined);
  return there === false ? { kind: 'released' } : { kind: 'unknown' };
}

/** A holder read back, as a {@link LockReading}. The asked acquisition still named, even stale, is `held`: a frozen holder may wake. */
function readingOf(io: BoardFs, holder: HolderRecord | undefined, id: string): LockReading {
  if (holder === undefined) {
    return { kind: 'unknown' };
  }
  if (holder.id === id) {
    return { kind: 'held' };
  }
  return mayStillServe(io, holder) ? { kind: 'taken', id: holder.id } : { kind: 'released' };
}

/**
 * Closes a bridge another window holds: the request, then a wait of at most `waitMs` for the lock to have no live holder. Only the lock
 * says `closed`: a state file that went missing, a file that cannot be read, or a lock another acquisition took meanwhile (a reloaded
 * window restored the bridge) is never one. That new acquisition is asked once too: the person asked to close this bridge, not one id.
 */
export async function closeElsewhere(
  io: BoardFs,
  entry: Pick<BoardEntry, 'folder' | 'id'>,
  sleep: (ms: number) => Promise<void>,
  waitMs: number = CLOSE_WAIT_MS,
): Promise<'closed' | 'no-answer'> {
  const at = io.now();
  await requestClose(io, entry, at);
  const until = at + waitMs;
  const asked = new Set([entry.id]);
  let target = entry.id;
  for (let reading = await lockState(io, entry.folder, target); reading.kind !== 'released'; reading = await lockState(io, entry.folder, target)) {
    target = await askNewHolder(io, { folder: entry.folder, at }, reading, asked, target);
    if (io.now() >= until) {
      return 'no-answer';
    }
    await sleep(250);
  }
  return 'closed';
}

/** A lock another acquisition took: it is asked to close too, once. Answers the id now waited for (`current` when nothing changed). */
async function askNewHolder(io: BoardFs, request: { readonly folder: string; readonly at: number }, reading: LockReading, asked: Set<string>, current: string): Promise<string> {
  if (reading.kind !== 'taken' || asked.has(reading.id)) {
    return current;
  }
  asked.add(reading.id);
  // Dated as the first request: it expires when the asker stops waiting, like that one.
  await requestClose(io, { folder: request.folder, id: reading.id }, request.at);
  return reading.id;
}

/** The real filesystem, as the board sees it. */
export function nodeBoardFs(): BoardFs {
  const absent = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'ENOENT';
  return {
    list: (dir) => fsp.readdir(dir).catch((error: unknown) => (absent(error) ? [] : Promise.reject(error))),
    readFile: (file) => fsp.readFile(file, 'utf8').then((text) => text as string | undefined, (error: unknown) => (absent(error) ? undefined : Promise.reject(error))),
    writeFile: (file, text) => fsp.writeFile(file, text, 'utf8'),
    rename: (from, to) => fsp.rename(from, to),
    removeFile: (file) => fsp.rm(file, { force: true }),
    exists: (path) => fsp.stat(path).then(() => true, (error: unknown) => (absent(error) ? false : Promise.reject(error))),
    now: () => Date.now(),
    alive: processRuns,
  };
}

/** `kill(pid, 0)` sends nothing and says whether the process is there; `EPERM` means it is, under another user. */
function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string } | null)?.code === 'EPERM';
  }
}

/** A board as this window last read it: `read` every {@link BOARD_POLL_MS}, and `onChange` (a repaint) only when its `signature` changed. */
export class PolledBoard<T> {
  protected entries: readonly T[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The number of the newest read started: an older read that ends later must not put back what a newer one saw gone. */
  private started = 0;

  constructor(
    private readonly read: () => Promise<readonly T[]>,
    private readonly signature: (entries: readonly T[]) => string,
    private readonly onChange: () => void,
  ) {}

  start(): void {
    void this.poll().catch(() => undefined);
    this.timer = setInterval(() => void this.poll().catch(() => undefined), BOARD_POLL_MS);
    this.timer.unref?.();
  }

  /** Reads the board once; answers whether it changed. Also called after this window's own change, so a repaint needs no wait. */
  async poll(): Promise<boolean> {
    const mine = ++this.started;
    const next = await this.read();
    if (mine !== this.started) {
      return false;
    }
    const before = this.signature(this.entries);
    this.entries = next;
    if (this.signature(next) === before) {
      return false;
    }
    this.onChange();
    return true;
  }

  all(): readonly T[] {
    return this.entries;
  }

  dispose(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
    }
  }
}

/** The bridge board, polled. */
export class BoardWatch extends PolledBoard<BoardEntry> {
  constructor(
    io: BoardFs,
    private readonly ownersDir: string,
    onChange: () => void,
  ) {
    super(() => readBoard(io, ownersDir), (list) => list.map((entry) => `${entry.key}|${entry.state}|${entry.id}`).join('\n'), onChange);
  }

  /** The owner folder of `key` on this board. */
  folderOf(key: string): string {
    return ownerFolderOf(this.ownersDir, key);
  }

  entryFor(key: string): BoardEntry | undefined {
    return this.entries.find((entry) => entry.key === key);
  }
}
