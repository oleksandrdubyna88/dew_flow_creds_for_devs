/**
 * The index of the help: articles under headings, in the order a person meets them. Data rather than an accident of file layout, so a
 * language file can be rewritten without moving the index. It was one flat list until there were sixty articles; the headings are
 * named in `helpWords.ts`.
 */
export type HelpGroupId = 'start' | 'entries' | 'terminals' | 'servers' | 'agents' | 'cli' | 'safety' | 'people' | 'company' | 'answers';

export interface HelpGroup {
  readonly id: HelpGroupId;
  readonly articles: readonly string[];
}

export const HELP_GROUPS: readonly HelpGroup[] = [
  { id: 'answers', articles: ['messages-for-ai'] },
  { id: 'start', articles: ['getting-started', 'sign-in', 'sync-now', 'basics', 'organise', 'project-folders', 'filters', 'commands-and-keys', 'settings-list'] },
  { id: 'entries', articles: ['databases', 'vpn', 'config-entities', 'payment-instruments', 'totp', 'files-and-notes', 'generator', 'ephemeral', 'versions', 'trash', 'import-existing', 'external-export'] },
  { id: 'servers', articles: ['ssh-connect', 'host-key', 'ssh-agent', 'git-signing', 'connect-in-a-remote-window'] },
  { id: 'terminals', articles: ['terminal-commands', 'folder-run', 'terminals-restart', 'claude-tmux', 'scripts', 'secret-references', 'env-variables'] },
  { id: 'agents', articles: ['share-with-agent', 'agents-mcp', 'agent-questions', 'agent-surface', 'agent-databases', 'agent-cloud-storage', 'mcp-logs', 'remote-bridge', 'mcp-in-wsl'] },
  { id: 'cli', articles: ['install-menu', 'cli', 'cli-reference', 'cli-in-wsl', 'wsl-relay'] },
  { id: 'safety', articles: ['protection', 'several-windows', 'recovery-code', 'entity-pin', 'woven-password', 'clipboard', 'health', 'secret-scan', 'backup', 'restore', 'sync-vs-snapshots', 'git-storage'] },
  { id: 'people', articles: ['sharing'] },
  { id: 'company', articles: ['corporate-roles', 'corporate-recovery', 'corporate-event-log', 'server-section', 'corporate-server-backup', 'run-a-server', 'server-operations'] },
];

export const HELP_ARTICLE_IDS: readonly string[] = HELP_GROUPS.flatMap((group) => group.articles);
