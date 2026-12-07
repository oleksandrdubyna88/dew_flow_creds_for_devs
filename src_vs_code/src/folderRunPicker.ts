import * as vscode from 'vscode';
import { FORM_WEBVIEW_OPTIONS, FormPanelRegistry, createFormPanelRegistry } from './formPanels';
import { PickerMessage, PickerPageState, readPickerMessage, renderPickerPage } from './folderRunPickerPage';
import { escapeControl } from './transitSecretReport';
import { applyZoomDelta, pushUiScaleTo } from './uiScaleHost';

/**
 * The folder run picker's panel (#463, `todo/PLAN_folder_run_picker.md` §1 and §4): the `vscode` half of the page that
 * `folderRunPickerPage.ts` writes. One picker per window: a new one disposes the open one. The page is assigned once.
 *
 * <p>The panel is registered in the window's OWN registry (`createFormPanelRegistry`, hooked to the lock by the caller with
 * `closeFormsOnLock`), never in `formPanels`: the lock notice counts those as forms whose typed input was lost (D13). A message
 * is read by `readPickerMessage` and nothing else; one that arrives after the panel closed, or after a Run, does nothing.</p>
 */

/** One window's picker: the lock registry, and the open panel (at most one). */
export interface PickerWindow {
  readonly registry: FormPanelRegistry;
  readonly open: { panel: vscode.WebviewPanel | undefined };
}

export function pickerWindow(): PickerWindow {
  return { registry: createFormPanelRegistry(), open: { panel: undefined } };
}

/** What the caller does with the person's answer. The page holds no id: a Run carries row indices, read against `canRun`. */
export interface PickerAnswers {
  /** One entry per listed row: whether it had a checkbox. */
  readonly canRun: readonly boolean[];
  /** The page is on screen (the memory's first write). */
  shown(): void;
  /** Run was pressed: the panel is already closed. */
  run(rows: readonly number[], closing: boolean): Promise<void>;
  /** A message the page never sends: the panel is already closed. */
  unreadable(): void;
}

/** The panel's life: `closed` once it is disposed, `ran` once a Run was taken (a second one does nothing). */
interface Life {
  closed: boolean;
  ran: boolean;
}

/**
 * Show the picker; resolves when it is gone and what it started is over: after the run a Run message started, or when it is
 * cancelled, closed, locked or replaced.
 */
export function showPicker(win: PickerWindow, folderName: string, state: PickerPageState, answers: PickerAnswers): Promise<void> {
  win.open.panel?.dispose();
  const panel = vscode.window.createWebviewPanel('credSshFolderRun', `Run in Folder: ${escapeControl(folderName)}`, vscode.ViewColumn.Active, FORM_WEBVIEW_OPTIONS);
  win.open.panel = panel;
  const forget = win.registry.register(panel);
  const zoom = pushUiScaleTo(panel.webview);
  const life: Life = { closed: false, ran: false };
  return new Promise<void>((resolve, reject) => {
    panel.onDidDispose(() => {
      life.closed = true;
      forget();
      zoom.dispose();
      if (win.open.panel === panel) {
        win.open.panel = undefined;
      }
      if (!life.ran) {
        resolve();
      }
    });
    // A run's own failure reaches the caller, as it did when the click awaited the run.
    panel.webview.onDidReceiveMessage((raw: unknown) => {
      // Dropped after the panel closed, and after the one Run: a lock, a replacement or a second press acts on nothing.
      if (!life.closed && !life.ran) {
        void onMessage(panel, life, raw, answers).then((ran) => (ran ? resolve() : undefined), reject);
      }
    });
    panel.webview.html = renderPickerPage(state);
    answers.shown();
  });
}

/** One message on an open panel: read, and only what was read acts. Answers whether it was THE run. */
async function onMessage(panel: vscode.WebviewPanel, life: Life, raw: unknown, answers: PickerAnswers): Promise<boolean> {
  const message = readPickerMessage(raw, answers.canRun);
  if (message?.type !== 'run') {
    await notRun(panel, message, answers);
    return false;
  }
  life.ran = true;
  panel.dispose();
  await answers.run(message.rows, message.closing);
  return true;
}

/** Zoom, Cancel, or a message the page never sends (the panel closes, and the caller says so). */
async function notRun(panel: vscode.WebviewPanel, message: PickerMessage | undefined, answers: PickerAnswers): Promise<void> {
  if (message?.type === 'zoom') {
    await applyZoomDelta(message.delta);
    return;
  }
  panel.dispose();
  if (message === undefined) {
    answers.unreadable();
  }
}
