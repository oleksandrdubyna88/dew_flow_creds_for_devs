import * as nodePath from 'node:path';
import { type BoardFs, type HolderRecord, holderIn, isFresh, nodeBoardFs, objectOf, runs } from './bridgeBoard';
import { readBounded } from './carefulFile';
import type { CliEndpoint } from './cliEndpoint';
import { nodeLockFs, type WindowLock } from './windowLock';

/**
 * The board of the SSH agents (#468): what every VS Code window of a profile reads to know which window serves an agent, and with which keys.
 *
 * <p>One folder for each window whose agent has started, `<globalStorage>/agent-windows/window-<pid>/`: `holder.json` is the
 * {@link WindowLock} of that window, beaten every 4 s, and `report.json` is its report (`agentBoardPublisher.ts`). A report is believed only
 * while the holder is fresh and the report names its acquisition.</p>
 *
 * <p>Nothing is decided by it. A program that runs as the person can write a false report and gains a false picture until that window's next
 * beat: no signature, no prompt and no action reads this board. A report holds ids, fingerprints and times, and never an entry's name.</p>
 *
 * <p>Pure of `vscode`: the filesystem, the clock and the processes arrive as a port.</p>
 */

export const AGENT_WINDOWS_DIR = 'agent-windows';
export const REPORT_FILE = 'report.json';
/** A report names at most this many keys; `more` counts the rest. */
export const MAX_REPORT_KEYS = 128;
/** A report, and a holder file, is never read or written beyond this. */
export const MAX_REPORT_BYTES = 64 * 1024;

/** What a window says about one loaded key, in the file and on its row: a field added here is a field in clear text on disk. Times are epoch milliseconds; an absent one means: none. */
export interface AgentKeyFacts {
  readonly accountId: string;
  readonly entityId: string;
  readonly fingerprint: string;
  /** Where its open window for any signature ends. */
  readonly all?: number;
  /** Where its open window for SSH logins ends. */
  readonly login?: number;
  readonly paused: boolean;
  /** When a forwarded request for it was last seen. */
  readonly forwardedAt?: number;
}

/** What a window tells of its agent. */
export interface AgentState {
  /** The window's label, as its signing prompt shows it. */
  readonly window: string;
  /** The agent's address; absent when it is stopped. */
  readonly socket?: string;
  readonly keys: readonly AgentKeyFacts[];
  /** How many loaded keys are not in `keys`. */
  readonly more: number;
}

interface AgentReport extends AgentState {
  readonly v: 1;
  /** The lock acquisition that wrote it. */
  readonly id: string;
}

/** A window whose agent is known: this one from its own manager, another from its report of `at`. */
export interface LiveAgentWindow extends AgentState {
  readonly kind: 'live';
  readonly pid: number;
  readonly here: boolean;
  readonly at: number;
}

/** One row of the section. */
export type AgentWindow =
  | LiveAgentWindow
  /** It beats, and its report is missing, broken or of a newer version. */
  | { readonly kind: 'unreadable'; readonly pid: number }
  /** It stopped beating at `at`, and its process runs. */
  | { readonly kind: 'quiet'; readonly pid: number; readonly at: number }
  /** An older version: it announces an agent and has no folder here. */
  | { readonly kind: 'unreported'; readonly pid: number };

export function agentWindowFolder(storageDir: string, pid: number): string {
  return nodePath.join(storageDir, AGENT_WINDOWS_DIR, `window-${pid}`);
}

/** The real filesystem for this board: every read is careful and bounded, and a rename waits for a reader that has the file open (Windows). */
export function agentBoardFs(): BoardFs {
  return { ...nodeBoardFs(), readFile: (file) => readBounded(file, MAX_REPORT_BYTES), rename: nodeLockFs().rename };
}

// ---------- the report ----------

/** The text of the report of acquisition `id`: at most {@link MAX_REPORT_KEYS} keys and {@link MAX_REPORT_BYTES} bytes. */
export function reportText(id: string, state: AgentState): string {
  const whole = textOf(id, state, state.keys);
  return fits(whole) && state.keys.length <= MAX_REPORT_KEYS ? whole : shortened(id, state);
}

const fits = (text: string): boolean => Buffer.byteLength(text) <= MAX_REPORT_BYTES;

/** The keys that sign without asking first, then the paused ones: as long as a listed key asks, every key that is only counted asks too. */
function shortened(id: string, state: AgentState): string {
  let kept = [...state.keys].sort((a, b) => weightOf(b) - weightOf(a)).slice(0, MAX_REPORT_KEYS);
  while (kept.length > 0 && !fits(textOf(id, state, kept))) {
    kept = kept.slice(0, -1);
  }
  return textOf(id, state, kept);
}

function weightOf(key: AgentKeyFacts): number {
  const open = key.all !== undefined || key.login !== undefined;
  return (open ? 2 : 0) + (key.paused ? 1 : 0);
}

function textOf(id: string, { window, socket, keys, more }: AgentState, kept: readonly AgentKeyFacts[]): string {
  return JSON.stringify({ v: 1, id, window, socket, keys: kept, more: more + keys.length - kept.length } satisfies AgentReport);
}

/** One key of one window: an entry's id alone can stand in two accounts. */
export function keyIdOf({ accountId, entityId }: Pick<AgentKeyFacts, 'accountId' | 'entityId'>): string {
  return JSON.stringify([accountId, entityId]);
}

/** The report in `raw`, when acquisition `id` wrote it and every field is of its type; else `undefined`, never a throw. */
export function parseReport(raw: string | undefined, id: string): AgentState | undefined {
  const record = objectOf(raw);
  return record !== undefined && isReport(record, id) ? { window: record.window, socket: record.socket, keys: record.keys, more: record.more } : undefined;
}

function isReport(record: Record<string, unknown>, id: string): record is Record<string, unknown> & AgentReport {
  return [record.v === 1, record.id === id, isText(record.window), isOptional(record.socket, isText), isCount(record.more), areKeys(record.keys)].every(Boolean);
}

/** No key twice: a row's id is made of the key's ids, and VS Code refuses a whole tree with one id on two rows. */
function areKeys(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > MAX_REPORT_KEYS || !value.every(isKey)) {
    return false;
  }
  return new Set(value.map(keyIdOf)).size === value.length;
}

function isKey(value: unknown): value is AgentKeyFacts {
  const key = Object(value) as Record<string, unknown>;
  const times = [key.all, key.login, key.forwardedAt].every((time) => isOptional(time, isTime));
  return [isText(key.accountId), isText(key.entityId), isFingerprint(key.fingerprint), typeof key.paused === 'boolean', times].every(Boolean);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isFingerprint(value: unknown): boolean {
  return isText(value) && /^SHA256:[A-Za-z0-9+/]{43}$/.test(value);
}

function isCount(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** A time that a clock can show: a `Date` of anything larger throws, and a throw while a row is drawn is a tree that is not drawn. */
const LAST_TIME = 8_000_000_000_000_000;

function isTime(value: unknown): value is number {
  return isCount(value) && (value as number) <= LAST_TIME;
}

function isOptional(value: unknown, is: (value: unknown) => boolean): boolean {
  return value === undefined || is(value);
}

// ---------- reading the board ----------

/** What a window needs to read the board. */
export interface AgentBoardSource {
  readonly io: BoardFs;
  readonly storageDir: string;
  /** This window's process: its folder and its announcement are never read, its rows come from its own manager. */
  readonly pid: number;
  /** The windows that announce themselves (`cliEndpoint.ts`), dead ones included. */
  readonly announced: () => readonly Pick<CliEndpoint, 'pid' | 'agentSocket'>[];
  readonly lockOf: (folder: string) => Pick<WindowLock, 'take' | 'release'>;
}

/** Every OTHER window whose agent has started, by process id. A folder that cannot be read is left out; the board never throws. */
export async function readAgentBoard(source: AgentBoardSource): Promise<readonly AgentWindow[]> {
  // The announcements first: a window announces its agent just before it makes its folder, and must not look like an older version meanwhile.
  const announced = announcedPids(source);
  const names = await source.io.list(nodePath.join(source.storageDir, AGENT_WINDOWS_DIR)).catch((): readonly string[] => []);
  const pids = names.flatMap(pidOfFolder).filter((pid) => pid !== source.pid);
  const reported = await Promise.all(pids.map((pid) => windowIn(source, pid).catch(() => undefined)));
  const unreported = announced.filter((pid) => !pids.includes(pid)).map((pid) => ({ kind: 'unreported' as const, pid }));
  return [...reported.filter((window): window is AgentWindow => window !== undefined), ...unreported].sort((a, b) => a.pid - b.pid);
}

/** The process id a window's folder is named for; nothing for what a lock leaves beside it (`.break`, `.stale-…`) or another spelling of the number. */
function pidOfFolder(name: string): number[] {
  const pid = /^window-([1-9]\d{0,9})$/.exec(name)?.[1];
  return pid === undefined ? [] : [Number(pid)];
}

/** The other live windows that announce an agent, each once. */
function announcedPids(source: AgentBoardSource): number[] {
  const pids = source.announced().filter((one) => one.agentSocket !== undefined).map((one) => one.pid);
  return [...new Set(pids)].filter((pid) => pid !== source.pid && runs(source.io, pid));
}

/** One folder's window, or `undefined` when it has no row. The folder of a dead one is removed. */
async function windowIn(source: AgentBoardSource, pid: number): Promise<AgentWindow | undefined> {
  const folder = agentWindowFolder(source.storageDir, pid);
  const holder = holderFor(await holderIn(source.io, folder), pid);
  const beats = holder !== undefined && isFresh(source.io, holder);
  return beats ? reportedIn(source.io, folder, pid, holder) : silentIn(source, folder, pid, holder);
}

/** A window that does not beat: quiet while its process runs, and no row and no folder when it does not. */
async function silentIn(source: AgentBoardSource, folder: string, pid: number, holder: HolderRecord | undefined): Promise<AgentWindow | undefined> {
  if (!runs(source.io, pid)) {
    await removeFolder(source.lockOf(folder));
    return undefined;
  }
  return holder === undefined ? undefined : { kind: 'quiet', pid, at: holder.at };
}

/** The holder, when it is the window the folder is named for. Another process there is a window that clears the folder of a dead one. */
function holderFor(holder: HolderRecord | undefined, pid: number): HolderRecord | undefined {
  return holder?.pid === pid && isTime(holder.at) ? holder : undefined;
}

async function reportedIn(io: BoardFs, folder: string, pid: number, holder: HolderRecord): Promise<AgentWindow> {
  const raw = await io.readFile(nodePath.join(folder, REPORT_FILE)).catch(() => undefined);
  const state = parseReport(raw, holder.id);
  return state === undefined ? { kind: 'unreadable', pid } : { kind: 'live', pid, here: false, at: holder.at, ...state };
}

/** Through the lock, so that it takes only what is stale, and one window at a time: a fresh folder is never removed. */
async function removeFolder(lock: Pick<WindowLock, 'take' | 'release'>): Promise<void> {
  const held = await lock.take();
  if (held !== undefined) {
    await lock.release(held);
  }
}

/** What makes the section repaint: everything but the time of a live window's last beat, which moves every 4 s. */
export function agentBoardSignature(windows: readonly AgentWindow[]): string {
  return JSON.stringify(windows.map((window) => (window.kind === 'live' ? { ...window, at: 0 } : window)));
}
