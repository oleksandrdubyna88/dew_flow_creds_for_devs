import * as vscode from 'vscode';
import { HELP_LANGUAGES, HelpLanguage } from './helpContent';
import { helpForAi } from './helpMarkdown';
import { HelpPageOptions, renderHelpHtml } from './helpPage';
import { applyZoomDelta, currentUiScale, pushUiScaleTo } from './uiScaleHost';

/**
 * The help panel (tails T21/T22): one webview, reused while open. The language lives in the
 * setting `credSshManager.helpLanguage` — a real setting so it syncs — and nothing else reads
 * it, which is what scopes the choice to the help pages as the owner asked.
 */

const SECTION = 'credSshManager';
const LANGUAGE_KEY = 'helpLanguage';
const EXTENSION = 'remsoftdev.creds-for-devs';

let panel: vscode.WebviewPanel | undefined;

interface HelpMessage {
  type: string;
  language?: string;
  delta?: number;
  article?: string;
}

async function onHelpMessage(message: HelpMessage): Promise<void> {
  const handlers: Record<string, () => Promise<void>> = {
    // `message.delta` as it arrives, never `?? 0`: zero is finite, so a default would walk a
    // press that named no delta straight past the host's guard and write the size back for nothing.
    zoom: () => applyZoomDelta(message.delta),
    language: () => setHelpLanguage(message.language ?? ''),
    copyForAi: () => copyForAi(message.article ?? ''),
  };
  if (Object.hasOwn(handlers, message.type)) {
    await handlers[message.type]?.();
  }
}

/** This build's number, for the first line of the copied text. */
const version = (): string => String((vscode.extensions.getExtension(EXTENSION)?.packageJSON as { version?: string } | undefined)?.version);

/** One article, or the whole help when the page shows the index. It is the public text of the help and nothing of a vault. */
async function copyForAi(article: string): Promise<void> {
  await vscode.env.clipboard.writeText(helpForAi(article, helpLanguage(), version()));
  await panel?.webview.postMessage({ type: 'copied' });
}

/** Writes the setting only for a language the catalog knows — the value comes off a select. */
async function setHelpLanguage(language: string): Promise<void> {
  if (!(HELP_LANGUAGES as readonly string[]).includes(language)) {
    return;
  }
  await vscode.workspace
    .getConfiguration(SECTION)
    .update(LANGUAGE_KEY, language, vscode.ConfigurationTarget.Global);
}

export function helpLanguage(): HelpLanguage {
  const value = vscode.workspace.getConfiguration(SECTION).get<string>(LANGUAGE_KEY, 'en');
  return (HELP_LANGUAGES as readonly string[]).includes(value) ? (value as HelpLanguage) : 'en';
}

/** The pictures are in the package: the page loads nothing from the network. */
function picturesFolder(): vscode.Uri | undefined {
  const root = vscode.extensions.getExtension(EXTENSION)?.extensionUri;
  return root === undefined ? undefined : vscode.Uri.joinPath(root, 'media', 'help');
}

const picturesFor = (webview: vscode.Webview, folder: vscode.Uri | undefined): HelpPageOptions['pictures'] =>
  folder === undefined ? undefined : { url: (file) => webview.asWebviewUri(vscode.Uri.joinPath(folder, file)).toString(), source: webview.cspSource };

export function showHelp(): void {
  if (panel !== undefined) {
    panel.reveal();
    return;
  }
  const media = picturesFolder();
  panel = vscode.window.createWebviewPanel(
    'credSshHelp',
    'CredsForDevs — Help',
    vscode.ViewColumn.Active,
    { enableScripts: true, localResourceRoots: media === undefined ? [] : [media] },
  );
  const render = (): void => {
    if (panel !== undefined) {
      panel.webview.html = renderHelpHtml({ language: helpLanguage(), uiScale: currentUiScale(), pictures: picturesFor(panel.webview, media) });
    }
  };
  render();
  const zoomHook = pushUiScaleTo(panel.webview);
  const languageHook = vscode.workspace.onDidChangeConfiguration((change) => {
    if (change.affectsConfiguration(`${SECTION}.${LANGUAGE_KEY}`)) {
      render();
    }
  });
  panel.webview.onDidReceiveMessage((message: HelpMessage) => void onHelpMessage(message));
  panel.onDidDispose(() => {
    zoomHook.dispose();
    languageHook.dispose();
    panel = undefined;
  });
}
