import { FOLDER_RULE, HOST_RULE, NAME_RULE, SERVER_RULE, folderOf, hostOf, typedHost } from './claudeTmux';
import type { ClaudeEntry } from './claudeTmux';
import type { EntityFormOptions, KeyCandidate } from './entityFormShape';
import { SESSION_PATTERNS, isSessionFolder, isSessionName } from './sessionWords';
import type { EntityMetadata } from './types';
import { escapeHtml, jsonForScript } from './webviewHtml';

/**
 * *Keep in tmux and start Claude Code* on the Terminal form (#593): its fields, its part of the page's script, and what the posted form
 * says. Pure. Ticked, the entry has a server and a folder instead of a command; unticked, the form is as it was.
 */

/** The last line of the server list: a host that has no SSH entry. No entity has such an id. */
const TYPED = '@typed';

/** Around the fields of an entry with a command of its own, which the box hides: `commandFields` and `argumentFields` in the page. */
export const OWN_COMMAND_FIELDS = ['commandFields', 'argumentFields'] as const;

/** What the form opens with for a new entry. */
const NOTHING_KEPT: ClaudeEntry = { name: '' };

export function claudeTmuxFields(kept: ClaudeEntry = NOTHING_KEPT, servers: readonly KeyCandidate[]): string {
  return `<div class="check">
      <input id="claudeTmux" type="checkbox"${kept.claudeTmux === undefined ? '' : ' checked'}>
      <label for="claudeTmux">Keep in tmux and start Claude Code</label>
    </div>
    <p class="hint">The session has the name of this entry. It is attached when it runs. Otherwise it is made, and its conversation goes on. A new name means another session: the old one stays on the host.</p>
    <div id="claudeTmuxFields" hidden>
      <label for="claudeServer">Server</label>
      <select id="claudeServer">${serverOptions(kept, servers)}</select>
      <p class="hint">Your SSH entries. The last line lets you type a host that has none.</p>
      <div id="claudeHostField" hidden>
        <label for="claudeHost">Host</label>
        <input id="claudeHost" type="text" autocomplete="off" spellcheck="false" placeholder="dev-server" value="${escapeHtml(hostOf(kept))}">
        <p class="hint">A name from your ssh config, an address, or user@host.</p>
      </div>
      <label for="claudeFolder">Folder on the host</label>
      <input id="claudeFolder" type="text" autocomplete="off" spellcheck="false" placeholder="/home/me/app" value="${escapeHtml(folderOf(kept))}">
      <p class="hint bad" id="claudeFolderError" hidden>${escapeHtml(FOLDER_RULE)}</p>
      <p class="hint">Empty is your home folder. For an old conversation: use its folder, and give this entry its exact name. If nothing is found, the tab asks you.</p>
      <label for="claudePreview">What runs</label>
      <input id="claudePreview" type="text" readonly tabindex="-1">
    </div>`;
}

/** Under the Name field. */
export const CLAUDE_NAME_ERROR_HTML = `<p class="hint bad" id="claudeNameError" hidden>${escapeHtml(NAME_RULE)}</p>`;

function serverOptions(kept: ClaudeEntry, servers: readonly KeyCandidate[]): string {
  const selected = kept.sshEntityId || (hostOf(kept) === '' ? '' : TYPED);
  const offered = servers.map((server) => [server.id, `${server.name} · SSH entry`]);
  // A stored entry that is gone is shown as what was chosen. The form does not save until another server is.
  const missing = ['', TYPED, ...servers.map(({ id }) => id)].includes(selected) ? [] : [[selected, '(missing entry)']];
  const options = [['', '— Choose a server —'], ...offered, ...missing, [TYPED, 'Another host from my ssh config…']];
  return options.map(([value, label]) => `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

/**
 * The page's half. FUNCTION DECLARATIONS only, and no backtick, dollar sign before a brace, or script end tag, as in `commandPreviewScript`,
 * which carries this fragment.
 */
export function claudeTmuxFormScript(): string {
  return `function claudeTmuxData() {
    return { on: chk('claudeTmux'), server: val('claudeServer'), host: val('claudeHost'), folder: val('claudeFolder') };
  }

  function setHidden(id, hidden) {
    var element = document.getElementById(id);
    if (element) { element.hidden = hidden; }
  }

  function claudeServerName(data) {
    if (data.server === ${jsonForScript(TYPED)}) { return data.host.trim(); }
    var list = document.getElementById('claudeServer');
    var chosen = list && data.server !== '' ? list.options[list.selectedIndex] : undefined;
    return chosen ? chosen.textContent.replace(' \\u00b7 SSH entry', '') : '';
  }

  function updateClaudeTmux() {
    var data = claudeTmuxData();
    var on = data.on && currentKind() === 'terminal';
    var name = val('name').trim();
    var folder = data.folder.trim();
    ${jsonForScript(OWN_COMMAND_FIELDS)}.forEach(function (id) { setHidden(id, data.on); });
    setHidden('claudeTmuxFields', !data.on);
    setHidden('claudeHostField', data.server !== ${jsonForScript(TYPED)});
    setHidden('claudeNameError', !on || name === '' || new RegExp(${jsonForScript(SESSION_PATTERNS.name)}).test(name));
    setHidden('claudeFolderError', folder === '' || new RegExp(${jsonForScript(SESSION_PATTERNS.folder)}).test(folder));
    var server = claudeServerName(data);
    var preview = document.getElementById('claudePreview');
    if (preview) {
      preview.value = 'Claude Code in tmux session "' + name + '"' + (server === '' ? '' : ' on ' + server) + (folder === '' ? '' : ', in ' + folder);
    }
  }

  function wireClaudeTmux() {
    ['claudeTmux', 'claudeServer', 'claudeHost', 'claudeFolder', 'name', 'entityType'].forEach(function (id) {
      var element = document.getElementById(id);
      if (element) {
        element.addEventListener('input', updateClaudeTmux);
        element.addEventListener('change', updateClaudeTmux);
      }
    });
    updateClaudeTmux();
  }
`;
}

// ---- what was posted ---------------------------------------------------------------------------------------------------

interface Posted {
  readonly server: string;
  readonly host: string;
  readonly folder: string;
}

/** The fields of a ticked form of `kind`, or `undefined`: only a Terminal entry keeps them. */
function postedOf(data: Record<string, unknown>, kind: unknown): Posted | undefined {
  const sent = { ...(data.claudeTmux as object | undefined) } as Record<string, unknown>;
  return sent.on === true && kind === 'terminal' ? { server: trimmed(sent.server), host: trimmed(sent.host), folder: trimmed(sent.folder) } : undefined;
}

const textOrNone = (text: string): string | undefined => (text === '' ? undefined : text);

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const keepsClaudeInForm = (data: Record<string, unknown>, kind: string): boolean => postedOf(data, kind) !== undefined;

/** What the entry keeps of it: a chosen SSH entry, or the typed host, never both. */
export function claudeTmuxDetails(data: Record<string, unknown>, kind: unknown): Pick<EntityMetadata, 'claudeTmux' | 'sshEntityId'> | undefined {
  const posted = postedOf(data, kind);
  return posted === undefined ? undefined : serverDetails(posted);
}

function serverDetails({ server, host, folder }: Posted): Pick<EntityMetadata, 'claudeTmux' | 'sshEntityId'> {
  const place = { folder: textOrNone(folder) };
  return server === TYPED ? { claudeTmux: { host: textOrNone(host), ...place } } : { claudeTmux: place, sshEntityId: textOrNone(server) };
}

/** Another entry of this account with the same session on the same server but another folder, by its name for the person, or `undefined`. */
export type ClaudeTwin = (entry: ClaudeEntry) => string | undefined;

/** Why the form does not save, or `undefined`. The same rules as `claudeTmux.claudeProblem`, in the words of the form. */
export function claudeTmuxRefusal(data: Record<string, unknown>, { lockedKind, claudeTwin, sshCandidates }: Pick<EntityFormOptions, 'lockedKind' | 'claudeTwin' | 'sshCandidates'>): string | undefined {
  const details = claudeTmuxDetails(data, lockedKind ?? data.entityType);
  if (details === undefined) {
    return undefined;
  }
  const entry = { name: trimmed(data.name), ...details };
  const rules = [nameRefusal, folderRefusal, (one: ClaudeEntry) => serverRefusal(one, sshCandidates), (one: ClaudeEntry) => twinRefusal(one, claudeTwin)];
  return rules.map((rule) => rule(entry)).find((said) => said !== undefined);
}

const nameRefusal = ({ name }: ClaudeEntry): string | undefined => (isSessionName(name) ? undefined : NAME_RULE);

function folderRefusal({ claudeTmux }: ClaudeEntry): string | undefined {
  const folder = claudeTmux?.folder;
  return folder === undefined || isSessionFolder(folder) ? undefined : FOLDER_RULE;
}

function serverRefusal({ claudeTmux, sshEntityId }: ClaudeEntry, servers: readonly KeyCandidate[] | undefined): string | undefined {
  return sshEntityId === undefined ? typedRefusal(claudeTmux?.host) : goneRefusal(sshEntityId, servers);
}

/** An SSH entry that is not offered any more is no server. */
function goneRefusal(chosen: string, servers: readonly KeyCandidate[] = []): string | undefined {
  return servers.some(({ id }) => id === chosen) ? undefined : SERVER_RULE;
}

function typedRefusal(host: string | undefined): string | undefined {
  return host === undefined ? SERVER_RULE : hostRefusal(host);
}

const hostRefusal = (host: string): string | undefined => (typedHost(host) === undefined ? HOST_RULE : undefined);

function twinRefusal(entry: ClaudeEntry, twin: ClaudeTwin | undefined): string | undefined {
  const other = twin?.(entry);
  return other === undefined ? undefined : `Another entry ${other} already has the tmux session "${entry.name}" on this server, in another folder. tmux knows a session by its name only, so give this entry another name or the same folder.`;
}
