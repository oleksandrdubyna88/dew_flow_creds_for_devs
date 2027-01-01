import * as os from 'node:os';
import { pidIsAlive } from './cliEndpoint';

/** One open window: its number, its process, and when its computer started (a process id means nothing after a restart). */
export interface NumberedWindow {
  readonly n: number;
  readonly pid: number;
  readonly boot: number;
  /** Every change of a keychain value up to this time has reached it (`freshSecrets.ts`); none so far in a window that has just started. */
  readonly heard?: number;
}

/** Every window that starts gets the next number, so a smaller one started earlier. */
export interface WindowList {
  readonly last: number;
  readonly open: readonly NumberedWindow[];
}

export interface Here {
  readonly pid: number;
  readonly boot: number;
  readonly alive: (pid: number) => boolean;
}

/** Two looks at the start of one computer differ by less: its clock is set now and then. */
const SAME_BOOT_MS = 5 * 60_000;

export function thisProcess(): Here {
  return { pid: process.pid, boot: Math.round(Date.now() - os.uptime() * 1000), alive: (pid) => pidIsAlive(pid) };
}

/** The windows of the list whose process is still there. */
export function openWindows(list: WindowList, here: Here): readonly NumberedWindow[] {
  return list.open.filter((window) => Math.abs(window.boot - here.boot) < SAME_BOOT_MS && here.alive(window.pid));
}

/** The list with this window in it, as the last one. */
export function withWindow(list: WindowList, here: Here): WindowList {
  const n = list.last + 1;
  const others = openWindows(list, here).filter((window) => window.pid !== here.pid); // a process that starts again was another window
  return { last: n, open: [...others, { n, pid: here.pid, boot: here.boot }] };
}

/** The list after the window `n` has heard of every change up to `heard`. */
export function withHeard(list: WindowList, n: number, heard: number): WindowList {
  return { ...list, open: list.open.map((window) => (window.n === n ? { ...window, heard } : window)) };
}

/** Up to when every open window has heard; 0 when the list names none, as a damaged one does. */
export function heardByAll(list: WindowList, here: Here): number {
  const heard = openWindows(list, here).map((window) => window.heard ?? 0);
  return heard.length === 0 ? 0 : Math.min(...heard);
}

export function windowListIn(value: unknown): WindowList {
  const list = Object(value) as Partial<WindowList>;
  return Number.isInteger(list.last) && Array.isArray(list.open) ? (value as WindowList) : { last: 0, open: [] };
}
