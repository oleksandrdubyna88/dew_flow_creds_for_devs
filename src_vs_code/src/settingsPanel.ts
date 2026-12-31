import * as vscode from 'vscode';
import { BRIDGE_FLOW_ENABLED } from './bridgeFlowSwitch';
import { DB_CERT_SETTING, acceptsSelfSigned, setAcceptsSelfSigned } from './dbCertSetting';
import { describeError } from './describeError';
import { plainPlaceText } from './dbRoadNotices';
import { plainStoreIn } from './dbPlainStore';
import { renderSettingsHtml } from './settingsPage';
import { applyZoomDelta, currentUiScale, pushUiScaleTo } from './uiScaleHost';

/** *Settings* in the "…" menu of the view: one page, reused while it is open. */

let panel: vscode.WebviewPanel | undefined;

interface SettingsMessage {
  readonly type?: unknown;
  readonly value?: unknown;
  readonly id?: unknown;
  readonly delta?: unknown;
}

/** What is stored, never what was clicked: a box that shows "off" while the value is still on would hide that passwords go to unproven servers. */
function showStored(webview: vscode.Webview, saved: boolean): void {
  if (panel?.webview === webview) {
    void webview.postMessage({ type: 'acceptSelfSigned', value: acceptsSelfSigned(), saved });
  }
}

async function save(webview: vscode.Webview, value: unknown): Promise<void> {
  try {
    if (typeof value === 'boolean') {
      await setAcceptsSelfSigned(value);
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`"Accept Self Signed Database Certificates" could not be saved and is still ${acceptsSelfSigned() ? 'on' : 'off'}: ${describeError(error)}`);
  }
  showStored(webview, true);
}

/** Again what is stored: a permission that could not be taken back is still in the list. */
function showPlain(webview: vscode.Webview, storageDir: string): void {
  const rows = plainStoreIn(storageDir).list().map((place) => ({ id: place.id, text: plainPlaceText(place) }));
  void webview.postMessage({ type: 'plainPasswords', rows });
}

function forgetPlain(webview: vscode.Webview, storageDir: string, id: unknown): void {
  try {
    plainStoreIn(storageDir).forget(String(id));
  } catch (error) {
    void vscode.window.showErrorMessage(`The permission could not be taken back and still holds: ${describeError(error)}`);
  }
  showPlain(webview, storageDir);
}

type Handler = (webview: vscode.Webview, message: SettingsMessage, storageDir: string) => Promise<void> | void;

const HANDLERS: Readonly<Record<string, Handler>> = {
  acceptSelfSigned: (webview, { value }) => save(webview, value),
  zoom: (_webview, { delta }) => applyZoomDelta(delta),
  ready: (webview, _message, storageDir) => showPlain(webview, storageDir),
  forgetPlain: (webview, { id }, storageDir) => forgetPlain(webview, storageDir, id),
};

export function showSettings(storageDir: string): void {
  if (panel !== undefined) {
    panel.reveal();
    return;
  }
  const opened = vscode.window.createWebviewPanel('credSshSettings', 'CredsForDevs: Settings', vscode.ViewColumn.Active, {
    enableScripts: true,
    localResourceRoots: [],
    retainContextWhenHidden: true, // a change made while the tab is hidden still reaches the box
  });
  panel = opened;
  const { webview } = opened;
  webview.onDidReceiveMessage((message: SettingsMessage) => void HANDLERS[String(message.type)]?.(webview, message, storageDir));
  webview.html = renderSettingsHtml({ acceptsSelfSigned: acceptsSelfSigned(), bridgeFlow: BRIDGE_FLOW_ENABLED, uiScale: currentUiScale() });
  const hooks = [
    pushUiScaleTo(webview),
    vscode.workspace.onDidChangeConfiguration((change) => change.affectsConfiguration(DB_CERT_SETTING) && showStored(webview, false)),
    opened.onDidChangeViewState(() => opened.visible && showPlain(webview, storageDir)), // allowed in a message meanwhile
  ];
  opened.onDidDispose(() => {
    hooks.forEach((hook) => hook.dispose());
    panel = undefined;
  });
}
