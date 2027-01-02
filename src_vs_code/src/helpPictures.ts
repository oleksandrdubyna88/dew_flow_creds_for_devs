/**
 * The pictures of the help: which article has which, and after which section it stands.
 *
 * <p>One set for all five languages, because the product's own words are English in every one of them; what a picture shows is said in
 * the reader's language, in `HelpBody.pictures`, one line for each picture here and in the same order.</p>
 *
 * <p><b>Made up, always.</b> They are taken by `scripts/help-shots` in an editor of its own with an invented vault, and that script reads
 * every word on the screen before it takes one. Never add a picture of a real vault, a real host or a real person by hand.</p>
 */
export type HelpSection = 'whatItIs' | 'why' | 'setup' | 'usage' | 'whatCanGoWrong';

export interface HelpPicture {
  /** The file under `media/help/`, without `.webp`. An animation has a still beside it, `<file>-still.webp`. */
  readonly file: string;
  readonly after: HelpSection;
  readonly moves?: true;
}

const still = (file: string, after: HelpSection): HelpPicture => ({ file, after });
const moving = (file: string, after: HelpSection): HelpPicture => ({ file, after, moves: true });

export const HELP_PICTURES: Readonly<Record<string, readonly HelpPicture[]>> = {
  'messages-for-ai': [still('messages-for-ai-search', 'usage')],
  'getting-started': [still('getting-started-empty-view', 'setup'), still('getting-started-first-entry', 'usage')],
  'sign-in': [still('sign-in-provider', 'usage'), still('sign-in-remove-question', 'whatCanGoWrong')],
  'sync-now': [still('sync-now-location', 'setup'), still('sync-now-already-in-sync', 'usage')],
  'basics': [still('basics-view-entry', 'usage')],
  'organise': [still('organise-folder-type', 'usage'), still('organise-folder-colour', 'usage')],
  'project-folders': [still('project-folders-tree', 'usage')],
  'filters': [moving('filters-tree', 'usage')],
  'commands-and-keys': [still('commands-and-keys-palette', 'usage')],
  'settings-list': [still('settings-list-page', 'setup')],
  'databases': [still('databases-form', 'setup'), still('databases-menu', 'usage')],
  'vpn': [still('vpn-row', 'usage')],
  'config-entities': [still('config-entities-fields', 'usage'), still('config-entities-code', 'usage')],
  'payment-instruments': [still('payment-instruments-form', 'setup'), still('payment-instruments-viewer', 'usage')],
  'totp': [still('totp-viewer', 'usage')],
  'files-and-notes': [still('files-and-notes-viewer', 'usage')],
  'generator': [still('generator-form', 'usage')],
  'ephemeral': [still('ephemeral-row', 'usage')],
  'versions': [still('versions-rows', 'usage')],
  'trash': [still('trash-delete-question', 'usage'), still('trash-row-menu', 'setup')],
  'import-existing': [still('import-existing-preview', 'usage')],
  'external-export': [still('external-export-form', 'usage')],
  'ssh-connect': [still('ssh-connect-session', 'usage'), still('ssh-connect-advanced', 'setup')],
  'host-key': [still('host-key-first', 'usage'), still('host-key-changed', 'usage')],
  'ssh-agent': [still('ssh-agent-question', 'usage'), still('ssh-agent-section', 'usage')],
  'git-signing': [still('git-signing-terminal', 'setup')],
  'connect-in-a-remote-window': [still('connect-in-a-remote-window-message', 'usage')],
  'terminal-commands': [moving('terminal-commands-split', 'setup'), still('terminal-commands-first-run', 'usage')],
  'folder-run': [still('folder-run-page', 'usage'), still('folder-run-depends-on', 'setup')],
  'terminals-restart': [still('terminals-restart-notice', 'usage'), still('terminals-restart-box', 'setup')],
  'claude-tmux': [still('claude-tmux-form', 'setup'), still('claude-tmux-question', 'usage')],
  'scripts': [still('scripts-form', 'setup'), still('scripts-print-warning', 'usage')],
  'secret-references': [still('secret-references-command', 'setup'), still('secret-references-masked', 'usage')],
  'env-variables': [still('env-variables-box', 'setup'), still('env-variables-check', 'usage')],
  'share-with-agent': [still('share-with-agent-menu', 'usage')],
  'agents-mcp': [still('agents-mcp-switches', 'usage'), still('agents-mcp-pentagon', 'usage')],
  'agent-questions': [still('agent-questions-dialog', 'usage'), still('agent-questions-setting', 'setup')],
  'agent-surface': [still('agent-surface-create', 'usage')],
  'agent-databases': [still('agent-databases-settings', 'usage'), still('agent-databases-container', 'setup')],
  'agent-cloud-storage': [still('agent-cloud-storage-form', 'setup')],
  'mcp-logs': [still('mcp-logs-page', 'usage')],
  'remote-bridge': [still('remote-bridge-pick', 'usage'), still('remote-bridge-section', 'usage')],
  'mcp-in-wsl': [still('mcp-in-wsl-choice', 'setup')],
  'install-menu': [still('install-menu-open', 'usage'), still('install-menu-machines', 'usage')],
  'cli': [still('cli-run', 'usage'), still('cli-name', 'setup')],
  'cli-reference': [still('cli-reference-help', 'usage')],
  'cli-in-wsl': [still('cli-in-wsl-terminal', 'usage')],
  'wsl-relay': [still('wsl-relay-setup', 'setup'), still('wsl-relay-settings', 'setup')],
  'protection': [still('protection-status-bar', 'usage'), still('protection-auto-lock', 'setup')],
  'several-windows': [moving('several-windows-one-lock', 'usage')],
  'recovery-code': [still('recovery-code-page', 'setup')],
  'entity-pin': [still('entity-pin-question', 'usage'), still('entity-pin-folder', 'usage')],
  'woven-password': [still('woven-password-form', 'setup')],
  'clipboard': [still('clipboard-notice', 'usage')],
  'health': [still('health-report', 'usage')],
  'secret-scan': [still('secret-scan-found', 'usage')],
  'backup': [still('backup-schedule', 'setup')],
  'restore': [still('restore-replace-question', 'usage')],
  'sync-vs-snapshots': [still('sync-vs-snapshots-folders', 'usage')],
  'git-storage': [still('git-storage-settings', 'setup')],
  'sharing': [still('sharing-pin', 'usage'), still('sharing-received', 'usage')],
  'corporate-roles': [still('corporate-roles-set-role', 'usage')],
  'corporate-recovery': [still('corporate-recovery-page', 'setup')],
  'corporate-event-log': [still('corporate-event-log-tab', 'usage')],
  'server-section': [still('server-section-open', 'usage')],
  'corporate-server-backup': [still('corporate-server-backup-page', 'setup')],
  'run-a-server': [still('run-a-server-env', 'setup')],
  'server-operations': [still('server-operations-restore-list', 'usage')],
};

/** The files one picture needs in the package. */
export function filesOf(picture: HelpPicture): readonly string[] {
  return picture.moves === true ? [`${picture.file}.webp`, `${picture.file}-still.webp`] : [`${picture.file}.webp`];
}
