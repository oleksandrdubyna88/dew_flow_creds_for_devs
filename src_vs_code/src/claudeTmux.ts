import { SESSION_FOLDER_MAX, SESSION_NAME_MAX, isSessionFolder, isSessionName } from './sessionWords';
import { isSafeSshTarget } from './sshCommand';
import type { EntityMetadata } from './types';

/**
 * A Terminal entry that keeps Claude Code in a tmux session on a server (#593): what it holds, what is wrong with it, and the words a
 * person reads. The line itself is `claudeTmuxLine.ts`; `remoteLaunch.planLaunch` is the one road to it. Pure.
 *
 * <p>`claudeTmux` on an entry IS the checkbox. It decides over a command that stands beside it: such an entry never runs the command. The
 * session and the conversation have the entry's name. The server is the entry's SSH link, or the typed host.</p>
 *
 * <p>A share, an import and a sync do not pass the form, so every road asks `claudeProblem` again.</p>
 */
export type ClaudeEntry = Pick<EntityMetadata, 'name' | 'claudeTmux' | 'sshEntityId'>;

/** What a ticked entry runs, checked. */
export interface ClaudeSession {
  readonly name: string;
  readonly folder?: string;
}

/** Why no road but the arrow and the folder run has it, as the end of `"x" will not run: …`. */
export const CLAUDE_NEEDS_PERSON = 'it keeps Claude Code in tmux, which does not end and needs a person at a terminal. Run it with its own arrow.';
export const CLAUDE_DOES = 'Attaches the tmux session, or makes it and starts Claude Code in it.';

export const NAME_RULE = `With tmux the name can have 1 to ${SESSION_NAME_MAX} letters, digits, _ and -. It cannot start with -.`;
export const FOLDER_RULE = `Write the full path, such as /home/me/app. You cannot use ~ here. It can have up to ${SESSION_FOLDER_MAX} letters, digits, spaces and / . _ - + @.`;
export const HOST_RULE = 'Write a name from your ssh config, an address, or user@host.';
export const SERVER_RULE = 'Choose a server: one of your SSH entries, or a host you type.';

const NAME_WRONG = 'its name is also the name of the tmux session, so it can have 1 to 64 letters, digits, _ and -, and cannot start with -. Edit it and change the name.';
const FOLDER_WRONG = 'its folder is not a full path of letters, digits, spaces and / . _ - + @. Edit it and change the folder.';
const HOST_WRONG = 'its host is not a valid host or user@host. Edit it and choose an SSH entry or type a host.';
const NO_SERVER = 'it keeps Claude Code in tmux but has no server. Edit it and choose an SSH entry or type a host.';

/** No node of a vault has such an id, so a typed host never finds a key, a password or a pinned host key of an entry. */
const TYPED_HOST_ID = 'claude-tmux-host:';

/** `host` or `user@host` as the target of a launch, like an SSH entry that holds nothing else. `undefined`: not a valid one. */
export function typedHost(text: string): EntityMetadata | undefined {
  const at = text.lastIndexOf('@');
  const target: EntityMetadata = { id: TYPED_HOST_ID + text, name: text, isSshEnabled: true, host: text.slice(at + 1), ...(at === -1 ? {} : { user: text.slice(0, at) }) };
  return at !== 0 && isSafeSshTarget(target) ? target : undefined;
}

/** A target made of a typed host: the person's own ssh setup decides its key and its host key, and there is no entry to keep a pin in. */
export function isTypedHost(ssh: Pick<EntityMetadata, 'id'>): boolean {
  return ssh.id.startsWith(TYPED_HOST_ID);
}

const hasLink = (entry: ClaudeEntry): boolean => (entry.sshEntityId ?? '') !== '';

/** The typed host, when no SSH entry is chosen: a chosen one decides. Empty when there is none. */
export const hostOf = (entry: ClaudeEntry): string => (hasLink(entry) ? '' : (entry.claudeTmux?.host ?? ''));

export const folderOf = (entry: ClaudeEntry): string => entry.claudeTmux?.folder ?? '';

/** A ticked entry with neither an SSH entry nor a typed host: a share or an import took the link off. */
export function hasNoServer(entry: ClaudeEntry): boolean {
  return entry.claudeTmux !== undefined && !hasLink(entry) && hostOf(entry) === '';
}

function serverProblem(entry: ClaudeEntry): string | undefined {
  if (hasLink(entry)) {
    return undefined;
  }
  const host = hostOf(entry);
  return host === '' ? NO_SERVER : hostProblem(host);
}

const hostProblem = (host: string): string | undefined => (typedHost(host) === undefined ? HOST_WRONG : undefined);

const folderProblem = (folder: string): string | undefined => (folder === '' || isSessionFolder(folder) ? undefined : FOLDER_WRONG);

/** What stops a ticked entry from running anywhere, as the end of `"x" will not run: …`, or `undefined`. The SSH entry it points at is judged by `sshLinkOf`. */
export function claudeProblem(entry: ClaudeEntry): string | undefined {
  return isSessionName(entry.name) ? (folderProblem(folderOf(entry)) ?? serverProblem(entry)) : NAME_WRONG;
}

/** The target of a ticked entry with no SSH link: its typed host, or the sentence that refuses it. */
export function typedServer(entry: ClaudeEntry): EntityMetadata | string {
  return typedHost(hostOf(entry)) ?? `"${entry.name}" will not run: ${serverProblem(entry) ?? NO_SERVER}`;
}

/** The checked session of a ticked entry, or the sentence that refuses it. */
export function claudeSession(entry: ClaudeEntry): ClaudeSession | string {
  const problem = claudeProblem(entry);
  return problem === undefined ? { name: entry.name, folder: folderOf(entry) || undefined } : `"${entry.name}" will not run: ${problem}`;
}

/** One line for a tooltip and a copy: what the entry runs instead of a command. */
export function claudeShown(entry: ClaudeEntry): string {
  const part = (word: string, value: string): string => (value === '' ? '' : `${word}${value}`);
  return `Claude Code in tmux session "${entry.name}"${part(' on ', hostOf(entry))}${part(', in ', folderOf(entry))}`;
}

// ---- the approval ------------------------------------------------------------------------------------------------------

export interface ClaudeFact {
  readonly label: string;
  readonly value: string;
}

/** `trustSafe` keeps this marker out of every ordinary line, so no ordinary line can have the approval of a ticked entry. */
const MARKER = '--- creds: Claude Code in tmux\n';

/** What the person approves instead of the long line: one fact a line. A change of any of them asks again; a new text of the line does not. */
export function claudeTrustText(facts: readonly ClaudeFact[]): string {
  return `${MARKER}${facts.map(({ label, value }) => `${label}: ${value}`).join('\n')}\n${CLAUDE_DOES}`;
}

const isClaudeTrust = (text: string): boolean => text.startsWith(MARKER);

/** An approval text as one line of a list: the facts of a ticked entry side by side, any other text as it is. */
export function trustTextShown(text: string): string {
  return isClaudeTrust(text) ? `Claude Code in tmux · ${text.slice(MARKER.length).split('\n').slice(0, -1).join(' · ')}` : text;
}

/** The question before the first run of a ticked entry, or `undefined` for any other approval text. */
export function claudeQuestion(entityName: string, text: string): string | undefined {
  return isClaudeTrust(text)
    ? `Run "${entityName}" on this server?\n\n${CLAUDE_DOES}\n\n${text.slice(MARKER.length).split('\n').slice(0, -1).join('\n')}\n\nYou are asked again only if one of these facts changes.`
    : undefined;
}
