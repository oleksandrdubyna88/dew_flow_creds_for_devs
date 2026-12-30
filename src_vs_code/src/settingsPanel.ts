import * as vscode from 'vscode';
import { BRIDGE_FLOW_ENABLED } from './bridgeFlowSwitch';
import { DB_CERT_SETTING, acceptsSelfSigned, setAcceptsSelfSigned } from './dbCertSetting';
import { describeError } from './describeError';
import { renderSettingsHtml } from './settingsPage';
import { applyZoomDelta, currentUiScale, pushUiScaleTo } from './uiScaleHost';

/** *Settings* in the "…" menu of the view: one page, reused while it is open. */

let panel: vscode.WebviewPanel | undefined;

interface SettingsMessage {
  readonly type?: unknown;
  readonly value?: unknown;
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

async function onMessage(webview: vscode.Webview, message: SettingsMessage): Promise<void> {
  if (message.type === 'acceptSelfSigned') {
    await save(webview, message.value);
  } else if (message.type === 'zoom') {
    await applyZoomDelta(message.delta);
  }
}

export function showSettings(): void {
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
  webview.onDidReceiveMessage((message: SettingsMessage) => void onMessage(webview, message));
  webview.html = renderSettingsHtml({ acceptsSelfSigned: acceptsSelfSigned(), bridgeFlow: BRIDGE_FLOW_ENABLED, uiScale: currentUiScale() });
  const hooks = [
    pushUiScaleTo(webview),
    vscode.workspace.onDidChangeConfiguration((change) => change.affectsConfiguration(DB_CERT_SETTING) && showStored(webview, false)),
  ];
  opened.onDidDispose(() => {
    hooks.forEach((hook) => hook.dispose());
    panel = undefined;
  });
}
