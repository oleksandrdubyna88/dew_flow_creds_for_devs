import { CLAUDE_DOES, ClaudeFact } from './claudeTmux';
import { commandRefusal, describeCommand, shownCommandLine } from './commandLine';
import type { CopiedLine } from './remoteLaunch';
import { EntityMetadata } from './types';
import { escapeHtml } from './webviewHtml';

/**
 * What the viewer, its copy and Copy All show for a Terminal entry (E2.S1 of `PLAN_terminal_command_over_ssh.md`): one
 * reading, `copiedLineOf`, so the rows and the block cannot disagree. Pure.
 */
export type { CopiedLine } from './remoteLaunch';

/** The viewer's command rows. `copy` is REQUIRED: what the caller read with storage (`copiedLineOf`); there is no fallback reading. */
export function commandRowsOf(d: EntityMetadata, copy: CopiedLine): { full?: string; refusal?: string; note?: string } {
  switch (copy.kind) {
    case 'local':
      return { full: shownCommandLine(d), refusal: commandRefusal(d) };
    case 'linked':
      return { full: copy.line, note: copy.note };
    case 'refused':
      return { refusal: copy.reason };
  }
}

/**
 * The viewer's rows of an entry that keeps Claude Code in tmux (#593), in place of *Full command*: the facts that are approved, and a button
 * for the long line, which nobody reads. Empty for every other entry.
 */
export function claudeRowsHtml(d: EntityMetadata, copy: CopiedLine): string {
  if (d.claudeTmux === undefined || copy.kind !== 'linked' || copy.facts === undefined) {
    return '';
  }
  const rows = copy.facts.map(({ label, value }) => `<div class="row"><label>${escapeHtml(label)}</label><div class="line"><input readonly value="${escapeHtml(value)}"></div></div>`);
  return `<div class="row"><label>Claude Code in tmux</label><p class="hint">${CLAUDE_DOES}</p></div>
    ${rows.join('\n    ')}
    <div class="row"><div class="line"><button data-field="fullCommand" data-action="copy">Copy Command</button></div><p class="hint">${escapeHtml(copy.note)}</p></div>`;
}

/** The note as a row of its own; the rows of an entry that keeps Claude Code in tmux say it themselves. */
export function noteRowOf(copy: CopiedLine): string | undefined {
  return copy.kind === 'linked' && copy.facts === undefined ? copy.note : undefined;
}

const factLines = (facts: readonly ClaudeFact[] = []): readonly string[] => facts.map(({ label, value }) => `${label}: ${value}`);

/** Copy All's block for a Terminal entry: the local description, or the trust line and its note, or the reason. */
export function commandBlockOf(d: EntityMetadata, copy: CopiedLine): string {
  switch (copy.kind) {
    case 'local':
      return describeCommand(d);
    case 'linked':
      return [...factLines(copy.facts), copy.line, copy.note].join('\n');
    case 'refused':
      return copy.reason;
  }
}
