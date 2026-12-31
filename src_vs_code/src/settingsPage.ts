import * as crypto from 'node:crypto';
import { pageChromeCss } from './pageChrome';
import { zoomControlHtml, zoomScript } from './zoomControl';

/** The HTML of *Settings* in the "…" menu of the view. Free of `vscode`; the host half is `settingsPanel.ts`. */

export interface SettingsPageState {
  readonly acceptsSelfSigned: boolean;
  /** Whether this build runs the Remote Bridge flow the checkbox belongs to. */
  readonly bridgeFlow: boolean;
  readonly uiScale: number;
}

const NO_EFFECT = '<p class="hint"><strong>It has no effect yet:</strong> the new Remote Bridge flow is switched off in this version.</p>';

/**
 * The page never decides what the box shows: a click is a request, and the host answers with the value that is really stored. The box takes no
 * other click until that answer (`saved`): the answer to a first click must not turn the box over under a second one.
 */
const script = (): string => `
  const vscode = acquireVsCodeApi();
  const box = document.getElementById('acceptSelfSigned');
  box.addEventListener('change', () => {
    box.disabled = true;
    vscode.postMessage({ type: 'acceptSelfSigned', value: box.checked });
  });
  window.addEventListener('message', (event) => {
    if (event.data?.type !== 'acceptSelfSigned') { return; }
    box.checked = event.data.value === true;
    if (event.data.saved === true) { box.disabled = false; }
  });
  ${zoomScript()}`;

export function renderSettingsHtml(state: SettingsPageState): string {
  const nonce = crypto.randomBytes(16).toString('base64url');
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${pageChromeCss(state.uiScale)}
  body { max-width: 760px; }
  .hint { line-height: 1.5; margin-top: 8px; }
</style>
</head>
<body>
<h2>Settings ${zoomControlHtml(state.uiScale)}</h2>
<fieldset>
  <legend>Databases through a Remote Bridge</legend>
  <div class="check">
    <input type="checkbox" id="acceptSelfSigned"${state.acceptsSelfSigned ? ' checked' : ''}>
    <label for="acceptSelfSigned">Accept Self Signed Database Certificates</label>
  </div>
  ${state.bridgeFlow ? '' : NO_EFFECT}
  <p class="hint">On: an agent on a server can query a database that has a self-signed certificate, one of a private CA or one for another name,
    and a PostgreSQL, MySQL, MariaDB or MongoDB with no TLS. It applies to all your database entries, but an entry that itself asks for a checked
    certificate still needs one. A certificate of a public CA for the right name is accepted without it.</p>
  <p class="hint">The first certificate of a database is remembered. If the database shows another one later, or no TLS, the query is refused.</p>
  <p class="hint"><strong>The risk:</strong> the first certificate is taken without a question. Somebody who controls the database's address at that
    moment, an agent on the server included, can show their own and get the password. With no TLS, somebody in the database's place can use the login of a query to work there as the
    user of the entry.</p>
</fieldset>
<script nonce="${nonce}">${script()}</script>
</body>
</html>`;
}
