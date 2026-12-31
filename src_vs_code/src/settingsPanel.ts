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

/** What the page needs from the extension: its folder, and the name an entry has now. */
export interface SettingsHost {
  readonly storageDir: string;
  readonly nameOf: (accountId: string, entityId: string) => string | undefined;
}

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
function showPlain(webview: vscode.Webview, { storageDir, nameOf }: SettingsHost): void {
  const rows = plainStoreIn(storageDir).list().map((one) => ({ id: one.id, text: plainPlaceText(nameOf(one.accountId, one.entityId), nameOf(one.serverAccountId, one.serverEntityId), one.at) }));
  void webview.postMessage({ type: 'plainPasswords', rows });
}

function forgetPlain(webview: vscode.Webview, host: SettingsHost, id: unknown): void {
  try {
    plainStoreIn(host.storageDir).forget(String(id));
  } catch (error) {
    void vscode.window.showErrorMessage(`The permission could not be taken back and still holds: ${describeError(error)}`);
  }
  showPlain(webview, host);
}

type Handler = (webview: vscode.Webview, message: SettingsMessage, host: SettingsHost) => Promise<void> | void;

const HANDLERS: Readonly<Record<string, Handler>> = {
  acceptSelfSigned: (webview, { value }) => save(webview, value),
  zoom: (_webview, { delta }) => applyZoomDelta(delta),
  ready: (webview, _message, host) => showPlain(webview, host),
  forgetPlain: (webview, { id }, host) => forgetPlain(webview, host, id),
};

export function showSettings(host: SettingsHost): void {
  if (panel !== undefined) {
    panel.reveal();
    showPlain(panel.webview, host);
    return;
  }
  const opened = vscode.window.createWebviewPanel('credSshSettings', 'CredsForDevs: Settings', vscode.ViewColumn.Active, {
    enableScripts: true,
    localResourceRoots: [],
    retainContextWhenHidden: true, // a change made while the tab is hidden still reaches the box
  });
  panel = opened;
  const { webview } = opened;
  webview.onDidReceiveMessage((message: SettingsMessage) => void HANDLERS[String(message.type)]?.(webview, message, host));
  webview.html = renderSettingsHtml({ acceptsSelfSigned: acceptsSelfSigned(), bridgeFlow: BRIDGE_FLOW_ENABLED, uiScale: currentUiScale() });
  const hooks = [
    pushUiScaleTo(webview),
    vscode.workspace.onDidChangeConfiguration((change) => change.affectsConfiguration(DB_CERT_SETTING) && showStored(webview, false)),
    opened.onDidChangeViewState(() => opened.visible && showPlain(webview, host)), // allowed in a message meanwhile
  ];
  opened.onDidDispose(() => {
    hooks.forEach((hook) => hook.dispose());
    panel = undefined;
  });
}
