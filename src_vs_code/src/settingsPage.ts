import * as crypto from 'node:crypto';
import { clientNameOf } from './bridgedDbSentences';
import { DB_ENGINES, sendsPasswordAsIs } from './dbEngine';
import { pageChromeCss } from './pageChrome';
import { zoomControlHtml, zoomScript } from './zoomControl';

/** The HTML of *Settings* in the "…" menu of the view. Free of `vscode`; the host half is `settingsPanel.ts`. */

export interface SettingsPageState {
  readonly acceptsSelfSigned: boolean;
  readonly uiScale: number;
}

/** A database that may get its password without TLS, as the list shows it. */
export interface PlainRow {
  readonly id: string;
  readonly text: string;
}

/** The databases that are sent the password as it is, by name. */
const SENT_AS_IS = DB_ENGINES.filter(sendsPasswordAsIs).map(clientNameOf);

const listed = (names: readonly string[], last: 'and' | 'or'): string => `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}`;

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
  const plain = document.getElementById('plainPasswords');
  function showPlain(rows) {
    plain.replaceChildren(...rows.map(({ id, text }) => {
      const row = document.createElement('label');
      const allowed = document.createElement('input');
      row.className = 'check';
      allowed.type = 'checkbox';
      allowed.checked = true;
      allowed.addEventListener('change', () => {
        allowed.disabled = true;
        vscode.postMessage({ type: 'forgetPlain', id });
      });
      row.append(allowed, ' ' + text);
      return row;
    }));
    document.getElementById('noPlain').hidden = rows.length > 0;
  }
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'plainPasswords') { showPlain(event.data.rows); }
    if (event.data?.type !== 'acceptSelfSigned') { return; }
    box.checked = event.data.value === true;
    if (event.data.saved === true) { box.disabled = false; }
  });
  vscode.postMessage({ type: 'ready' });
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
  label.check { display: block; margin: 4px 0; }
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
  <p class="hint">On: an agent on a server can query a database that has a self-signed certificate, one of a private CA or one for another name,
    and a ${listed(['PostgreSQL', 'MySQL', 'MariaDB', 'MongoDB', ...SENT_AS_IS], 'or')} with no TLS. It applies to all your database entries, but an entry that itself asks for a checked
    certificate still needs one. A certificate of a public CA for the right name is accepted without it.</p>
  <p class="hint">The first certificate of a database is remembered. If the database shows another one later, or no TLS, the query is refused.</p>
  <p class="hint"><strong>The risk:</strong> the first certificate is taken without a question. Somebody who controls the database's address at that
    moment, an agent on the server included, can show their own and get the password. With no TLS, somebody in the database's place can use the login of a query to work there as the
    user of the entry.</p>
  <h3>Passwords sent without TLS</h3>
  <div id="plainPasswords"></div>
  <p class="hint" id="noPlain">None.</p>
  <p class="hint">${listed(SENT_AS_IS, 'and')} are sent the password as it is. When a query would send one without TLS, or to a server whose first certificate no public CA vouches for, it is refused and a message asks you. The databases you allowed
    without TLS are listed here, each as seen from one server. A permission also holds for
    a later password of that entry. Clear a box to take it back.</p>
</fieldset>
<script nonce="${nonce}">${script()}</script>
</body>
</html>`;
}
