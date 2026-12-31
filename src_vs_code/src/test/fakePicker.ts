import { CLOSE_AND_RUN, RUN } from '../folderRun';
import type { World } from './vpnWorld';

/**
 * The folder run picker's panel under the `vscode` stub (#463, S4): `window.createWebviewPanel` and the little of `workspace`
 * the panel's zoom reads. Not named `*.test.ts`, so the runner never treats it as a suite.
 *
 * <p>A test can drive the panel itself (`send`), or let it play the person the folder's native question used to stand for: the
 * page is shown as a modal of the world (its text the page's visible text, prefixed as the question was, so `FOLDER_MODAL`,
 * `holdDialogs` and `opts.modal` work as before), and the answer ticks EVERY row that has a checkbox and presses the button
 * chosen: `Run` when a listed row has no terminal open, `Close Open Terminals and Run` when one has, as the question offered.
 * A dismissal is Cancel. The answer reaches the host a tick later, as a webview's message does.</p>
 */

export interface FakePanel {
  readonly viewType: string;
  readonly title: string;
  readonly options: unknown;
  /** The page as last assigned, and how many times it was assigned. */
  html: string;
  htmlWrites: number;
  /** What the host posted to the page (the zoom's `uiScale`). */
  posted: unknown[];
  disposed: boolean;
  /** A message from the page, delivered to the host's listener whether or not the panel is closed: the host must drop it. */
  send(message: unknown): void;
}

/** What a page holds for the emulated answer: each checkbox's row index, and whether any row is `run` or `open`. */
function rowsOf(html: string): { ticks: number[]; anyRun: boolean; anyOpen: boolean } {
  const ticks = [...html.matchAll(/<input type="checkbox" class="tick" data-row="(\d+)"/g)].map((m) => Number(m[1]));
  const kinds = [...html.matchAll(/<details class="item" data-row="\d+" data-approved="[01]" data-open="([01])"/g)].map((m) => m[1]);
  return { ticks, anyRun: kinds.includes('0'), anyOpen: kinds.includes('1') };
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

/** The page's visible text: what is inside `<main>`, without its tags, its entities read back. */
export function pageText(html: string): string {
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  return main
    .replace(/<[^>]*>/g, '')
    .replace(/&(lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity])
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** The folder's name, from the panel's title. */
const folderOf = (title: string): string => title.replace(/^Run in Folder: /, '');

/** The page as the world's modal, answered as `opts.modal` (or the test, when held) says. */
function emulate(w: World, panel: FakePanel): void {
  const { ticks, anyRun, anyOpen } = rowsOf(panel.html);
  const buttons = [...(anyRun ? [RUN] : []), ...(anyOpen ? [CLOSE_AND_RUN] : [])];
  const ask = w.vscode.window as { showWarningMessage(text: string, options: object, ...buttons: string[]): Promise<string | undefined> };
  void ask.showWarningMessage(`Run the entries of "${folderOf(panel.title)}"?\n\n${pageText(panel.html)}`, { modal: true }, ...buttons).then((choice) => {
    const message = choice !== undefined && buttons.includes(choice) ? { type: 'run', rows: ticks, closing: choice === CLOSE_AND_RUN } : { type: 'cancel' };
    setImmediate(() => panel.send(message));
  });
}

/**
 * Install the fake panel and the workspace bits on `w.vscode`; answers the panels made, oldest first. `emulated: false` leaves
 * every page to the test.
 */
export function fakePicker(w: World, emulated: boolean): FakePanel[] {
  const panels: FakePanel[] = [];
  const noHook = { dispose: (): undefined => undefined };
  const worldSettings = w.vscode.workspace as { getConfiguration(): object };
  Object.assign(w.vscode, {
    ViewColumn: { Active: -1 },
    ConfigurationTarget: { Global: 1 },
    workspace: {
      getConfiguration: () => ({ ...worldSettings.getConfiguration(), update: () => Promise.resolve() }),
      onDidChangeConfiguration: () => noHook,
    },
  });
  (w.vscode.window as Record<string, unknown>).createWebviewPanel = (viewType: string, title: string, _column: unknown, options: unknown) => {
    const listeners: { message: ((m: unknown) => void)[]; dispose: (() => void)[] } = { message: [], dispose: [] };
    const record: FakePanel = { viewType, title, options, html: '', htmlWrites: 0, posted: [], disposed: false, send: (m) => [...listeners.message].forEach((l) => l(m)) };
    panels.push(record);
    return {
      webview: {
        get html(): string {
          return record.html;
        },
        set html(value: string) {
          record.html = value;
          record.htmlWrites += 1;
          if (emulated) {
            emulate(w, record);
          }
        },
        onDidReceiveMessage: (l: (m: unknown) => void) => (listeners.message.push(l), noHook),
        postMessage: (m: unknown) => (record.posted.push(m), Promise.resolve(true)),
      },
      onDidDispose: (l: () => void) => (listeners.dispose.push(l), noHook),
      reveal: () => undefined,
      dispose: () => {
        if (!record.disposed) {
          record.disposed = true;
          [...listeners.dispose].forEach((l) => l());
        }
      },
    };
  };
  return panels;
}
