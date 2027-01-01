import * as vscode from 'vscode';
import type { AgentKeyFacts, AgentWindow, LiveAgentWindow } from './agentBoard';
import { clockAt, wallTime } from './requestTime';
import { MAX_DISPLAY, withoutControlChars } from './sshAgentProtocol';
import { PROMPTS_PAUSED_ROW } from './sshAgentTexts';
import { signWindowLabel } from './treeRowText';
import type { TreeElement } from './types';

/**
 * The SSH Agents section (#468, the owner's choice "Windows first, keys inside"): a root below Bridges with one row for each VS Code window
 * whose agent has started. The line of a window already says how many keys it has and whether one signs without asking; its keys are
 * inside. Only the keys of THIS window have actions (`agentBoardWiring.ts`); what another window says is shown as its report, and a window
 * whose state is not known says that, never "0 keys".
 */

/** What the tree asks of the agents (set by `agentBoardWiring.ts`). */
export interface AgentSource {
  /** Every window whose agent has started, this one included. */
  windows(): readonly AgentWindow[];
  /** The entries of this window's vault marked *load into agent*, whether any window serves them or not. */
  marked(): readonly { readonly accountId: string; readonly entityId: string }[];
  /** An entry's name in this window's vault; `undefined` when it does not know the entry. */
  nameOf(accountId: string, entityId: string): string | undefined;
  now(): number;
}

/** Of a tree that nobody wired: no section is drawn. */
export const NO_AGENTS: AgentSource = { windows: () => [], marked: () => [], nameOf: () => undefined, now: () => Date.now() };

export type AgentElement = Extract<TreeElement, { kind: 'agentsRoot' | 'agentWindow' | 'agentKey' | 'agentNote' }>;

const KINDS: ReadonlySet<string> = new Set(['agentsRoot', 'agentWindow', 'agentKey', 'agentNote']);

export function isAgentElement(element: TreeElement): element is AgentElement {
  return KINDS.has(element.kind);
}

const OPEN_MARK = '🔓';
/** An address is longer than a name; a pipe or a socket path is well under this. */
const MAX_ADDRESS = 200;

const joined = (parts: readonly string[]): string => parts.filter((part) => part !== '').join('  ·  ');
const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;
const zoneAt = (now: number): number => -new Date(now).getTimezoneOffset();

/** Text of another window's file: no control character, no line break, no more than `max`. Not `displayText`, which doubles the backslashes of a pipe's name. */
function shown(text: string, max: number): string {
  const characters = [...withoutControlChars(text)];
  return characters.length <= max ? characters.join('') : `${characters.slice(0, max - 1).join('')}…`;
}

// ---------- the rows ----------

/** The children of a row of the section; none for a key, a note and a window whose keys are not known. */
export function agentSectionChildren(element: AgentElement, source: AgentSource): TreeElement[] {
  if (element.kind === 'agentsRoot') {
    return windowRows(source);
  }
  return element.kind === 'agentWindow' && element.window.kind === 'live' ? keyRows(element.window, source) : [];
}

function windowRows(source: AgentSource): TreeElement[] {
  const windows = [...source.windows()].sort(byPlace);
  return windows.length === 0
    ? [{ kind: 'agentNote', id: 'agentNote:none', label: 'No VS Code window serves an SSH agent' }]
    : windows.map((window) => ({ kind: 'agentWindow', window }));
}

/** This window, then the others by label, then those of which nothing is known. */
function byPlace(a: AgentWindow, b: AgentWindow): number {
  return placeOf(a) - placeOf(b) || labelOf(a).localeCompare(labelOf(b)) || a.pid - b.pid;
}

function placeOf(window: AgentWindow): number {
  if (window.kind !== 'live') {
    return 2;
  }
  return window.here ? 0 : 1;
}

function keyRows(window: LiveAgentWindow, source: AgentSource): TreeElement[] {
  const keys = window.keys.map((key): TreeElement => ({ kind: 'agentKey', window, key }));
  return [...keys, ...(window.more > 0 ? [unlisted(window)] : missing(window, source))];
}

function unlisted(window: LiveAgentWindow): TreeElement {
  return { kind: 'agentNote', id: `agentNote:${window.pid}:more`, label: `and ${counted(window.more, 'more key')}, not listed` };
}

/** The marked entries this window does not serve. Asked only where every key of the window is listed. */
function missing(window: LiveAgentWindow, source: AgentSource): TreeElement[] {
  const served = new Set(window.keys.map((key) => key.entityId));
  return source
    .marked()
    .filter(({ entityId }) => !served.has(entityId))
    .map(({ accountId, entityId }) => ({
      kind: 'agentNote',
      id: `agentNote:${window.pid}:missing:${JSON.stringify([accountId, entityId])}`,
      label: source.nameOf(accountId, entityId) ?? entityId,
      description: `marked, not loaded ${window.here ? 'here' : 'there'}`,
    }));
}

// ---------- what they say ----------

/** The end of an open window that has not passed at `now`. */
function ahead(until: number | undefined, now: number): number | undefined {
  return until !== undefined && until > now ? until : undefined;
}

function signsOpenly(key: AgentKeyFacts, now: number): boolean {
  return [key.all, key.login].some((until) => ahead(until, now) !== undefined);
}

/** `1 signs without asking until 12:10`, `2 log in without asking`: how many keys have a window of one kind open. */
function openKeys(window: LiveAgentWindow, scope: 'all' | 'login', now: number): string {
  const ends = window.keys.flatMap((key) => ahead(key[scope], now) ?? []);
  const [one, many] = scope === 'all' ? ['signs', 'sign'] : ['logs in', 'log in'];
  if (ends.length === 1) {
    return `1 ${one} ${until(ends[0], now)}`;
  }
  return ends.length === 0 ? '' : `${ends.length} ${many} without asking`;
}

/** `without asking until 12:10`, in the words and the rounding of the key's own row. */
function until(end: number, now: number): string {
  return scopeLabel({ all: end }, now).replace(/^signs /, '');
}

function scopeLabel(key: Pick<AgentKeyFacts, 'all' | 'login'>, now: number): string {
  const windowTo = (end: number | undefined) => (ahead(end, now) === undefined ? undefined : { until: end as number });
  return signWindowLabel({ all: windowTo(key.all), login: windowTo(key.login) }, now, zoneAt(now));
}

const pausedIn = (window: LiveAgentWindow): number => window.keys.filter((key) => key.paused).length;

/** The grey text of a live window. */
function liveDescription(window: LiveAgentWindow, now: number): string {
  const count = window.keys.length + window.more;
  if (count === 0) {
    return joined([window.socket === undefined ? 'agent stopped' : '', 'no keys']);
  }
  const open = joined([openKeys(window, 'all', now), openKeys(window, 'login', now)]);
  const text = joined([counted(count, 'key'), ...askingOf(open, pausedIn(window), count)]);
  return open === '' ? text : `${OPEN_MARK} ${text}`;
}

/** Whether the keys ask: what is open, then what is paused. */
function askingOf(open: string, paused: number, count: number): string[] {
  if (paused === 0) {
    return [open || 'every use asks'];
  }
  // Of one key, "paused" says it all.
  return count === 1 ? [open, PROMPTS_PAUSED_ROW] : someAsk(open, paused);
}

function someAsk(open: string, paused: number): string[] {
  return [open || 'none signs without asking', `${PROMPTS_PAUSED_ROW} for ${paused}`];
}

function windowDescription(window: AgentWindow, now: number): string {
  switch (window.kind) {
    case 'live':
      return liveDescription(window, now);
    case 'quiet':
      return `stopped reporting at ${clockAt(window.at, now, zoneAt(now))}, state unknown`;
    case 'unreadable':
      return 'reports, but its details cannot be read';
    default:
      return 'announces an agent, does not report; reload that window';
  }
}

function labelOf(window: AgentWindow): string {
  if (window.kind === 'live') {
    return window.here ? 'This window' : reportedLabel(window);
  }
  return `VS Code window ${window.pid}`;
}

function reportedLabel(window: LiveAgentWindow): string {
  const label = shown(window.window, MAX_DISPLAY);
  return label.trim() === '' ? `VS Code window ${window.pid}` : label;
}

/** The root's grey text: how many windows, of how many nothing is known, and whether one signs without asking now. */
function rootDescription(windows: readonly AgentWindow[], now: number): string {
  const live = windows.filter((window): window is LiveAgentWindow => window.kind === 'live');
  const unknown = windows.length - live.length;
  if (windows.length === 0) {
    return 'none';
  }
  return joined([`${counted(windows.length, 'window')}${unknown === 0 ? '' : `, ${unknown} unknown`}`, ...(live.length === 0 ? [] : stateOfAll(live, now))]);
}

function stateOfAll(live: readonly LiveAgentWindow[], now: number): string[] {
  const open = live.filter((window) => window.keys.some((key) => signsOpenly(key, now))).length;
  const paused = live.reduce((sum, window) => sum + pausedIn(window), 0);
  return [openWindowsText(open), paused === 0 ? '' : `${PROMPTS_PAUSED_ROW} for ${counted(paused, 'key')}`];
}

function openWindowsText(open: number): string {
  return open < 2 ? `${open === 0 ? 'none' : 'one'} signs without asking` : `${open} sign without asking`;
}

function forwardedText(at: number | undefined, now: number): string {
  return at === undefined ? '' : `forwarded request seen ${clockAt(at, now, zoneAt(now))}`;
}

/** What a key's row says: what is open, paused and seen, then the start of its fingerprint unless that is the row's name. */
function keyDescription(key: AgentKeyFacts, named: boolean, now: number): string {
  const text = joined([
    scopeLabel(key, now),
    key.paused ? PROMPTS_PAUSED_ROW : '',
    forwardedText(key.forwardedAt, now),
    named ? `${key.fingerprint.slice(0, 'SHA256:'.length + 4)}…` : '',
  ]);
  return signsOpenly(key, now) ? `${OPEN_MARK} ${text}` : text;
}

/** Where a row's facts come from, and where to act on them. */
function sourceOf(window: LiveAgentWindow): string {
  const agent = window.socket === undefined ? 'Its agent is stopped.' : `Agent: ${shown(window.socket, MAX_ADDRESS)}.`;
  if (window.here) {
    return `this window ("${shown(window.window, MAX_DISPLAY)}", process ${window.pid}). ${agent}`;
  }
  const at = wallTime(window.at, zoneAt(window.at)).slice(11, 19);
  return `the window "${reportedLabel(window)}", process ${window.pid}, as it reported at ${at}. ${agent} To change it, use that window. Lock Vaults ends every signing window in all windows.`;
}

// ---------- the items ----------

/** The item of a row of the section. `collapsible` is asked only for a row that opens. */
export function agentSectionItem(element: AgentElement, source: AgentSource, collapsible: vscode.TreeItemCollapsibleState): vscode.TreeItem {
  switch (element.kind) {
    case 'agentsRoot':
      return rootItem(source, collapsible);
    case 'agentWindow':
      return windowItem(element.window, source.now(), collapsible);
    case 'agentKey':
      return keyItem(element.window, element.key, source);
    default:
      return noteItem(element);
  }
}

function rootItem(source: AgentSource, collapsible: vscode.TreeItemCollapsibleState): vscode.TreeItem {
  const item = new vscode.TreeItem('SSH Agents', collapsible);
  item.id = 'agentsRoot';
  item.contextValue = 'sshAgentsRoot';
  item.iconPath = new vscode.ThemeIcon('key');
  item.description = rootDescription(source.windows(), source.now());
  item.tooltip = 'The SSH agent of every VS Code window of this profile on this computer, and the keys in it. What another window holds is shown as it reported it, up to about 8 seconds late.';
  return item;
}

function windowItem(window: AgentWindow, now: number, collapsible: vscode.TreeItemCollapsibleState): vscode.TreeItem {
  const item = new vscode.TreeItem(labelOf(window), window.kind === 'live' ? collapsible : vscode.TreeItemCollapsibleState.None);
  item.id = `agentWindow:${window.pid}`;
  item.contextValue = 'sshAgentWindow';
  item.iconPath = new vscode.ThemeIcon('window');
  item.description = windowDescription(window, now);
  item.tooltip = window.kind === 'live' ? `The SSH agent of ${sourceOf(window)}` : `VS Code window, process ${window.pid}: ${windowDescription(window, now)}.`;
  return item;
}

/** `:here` and `:paused` are what the menu of the three actions reads; no token is one of an entry's row, whose commands take another element. */
function keyItem(window: LiveAgentWindow, key: AgentKeyFacts, source: AgentSource): vscode.TreeItem {
  const name = source.nameOf(key.accountId, key.entityId);
  const item = new vscode.TreeItem(name ?? key.fingerprint, vscode.TreeItemCollapsibleState.None);
  item.id = `agentKey:${window.pid}:${JSON.stringify([key.accountId, key.entityId])}`;
  item.contextValue = `sshAgentKey${window.here ? ':here' : ''}${key.paused ? ':paused' : ''}`;
  item.iconPath = new vscode.ThemeIcon('key');
  item.description = keyDescription(key, name !== undefined, source.now());
  item.tooltip = `${key.fingerprint}\nLoaded in ${sourceOf(window)}`;
  return item;
}

function noteItem(element: Extract<AgentElement, { kind: 'agentNote' }>): vscode.TreeItem {
  const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
  item.id = element.id;
  item.contextValue = 'sshAgentNote';
  item.description = element.description;
  return item;
}
