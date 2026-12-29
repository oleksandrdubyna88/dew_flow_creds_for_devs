import { DepColorKey } from './depColors';
import { folderColorKeyOf } from './folderColors';
import { parentFolderOf } from './moveGate';
import { escapeControl } from './transitSecretReport';
import { TreeNode } from './types';

/**
 * Every title of a terminal this extension opens is built here, and only here (no `vscode` import: a test loads it
 * as it is). A terminal's title is both its creation name and the key it is found by, matched exactly, so the find
 * and the create must build the same title from the same key.
 */

/** What names an entry's terminal: the entry's `details.name` and the name of the tree folder that holds it. */
export interface EntryTerminalKey {
  readonly entryName: string;
  /** The direct parent folder's name as stored; `undefined` at the root and for a dangling parent. */
  readonly folderName: string | undefined;
  /** The folder's colour; present only when the folder has one this build knows (`folderColorKeyOf`). */
  readonly folderColor?: DepColorKey;
}

/** The shape of storage this module reads: what `parentFolderOf` takes (one node by id). */
export type NodeSource = Parameters<typeof parentFolderOf>[0];

/**
 * The ONE constructor: the entry's `details.name` and its direct parent folder node (`undefined` at the root). The
 * folder's colour is carried when it has one this build knows, and the property is left OUT otherwise.
 */
export function entryTerminalKey(entryName: string, folder: TreeNode | undefined): EntryTerminalKey {
  const folderColor = folderColorKeyOf(folder);
  return folderColor === undefined ? { entryName, folderName: folder?.name } : { entryName, folderName: folder?.name, folderColor };
}

/**
 * The key of the entry as storage holds it NOW. It takes an id, never a tree element: an element is drawn before a
 * later move and keeps the old `parentId`. An entry that storage no longer has gives no folder.
 */
export function entryTerminalKeyOf(
  source: NodeSource,
  accountId: string,
  entryId: string,
  entryName: string,
): EntryTerminalKey {
  const node = source.getNode(accountId, entryId);
  return entryTerminalKey(entryName, node === undefined ? undefined : parentFolderOf(source, accountId, node));
}

/**
 * `Creds: <folder> / <entry>`, or `Creds: <entry>` with no folder. The folder name goes through `escapeControl`, so a
 * tab or a newline in it never reaches a title; the entry half is written as it is.
 */
export function entryTerminalTitle(key: EntryTerminalKey): string {
  return titleUnder('Creds', key);
}

/**
 * The terminal of SSH Connect: `Creds SSH: <folder> / <entry>`, or `Creds SSH: <entry>` with no folder (the owner,
 * 2026-11-10 — the tab said `SSH: <user>@<host>`). Its own prefix keeps it a different key from the entry's own
 * terminal: a linked Terminal entry's arrow finds `Creds: …` and must never find an SSH session. A session call's tab
 * is `Creds SSH: <entry> [<session>]`, never with the folder (the owner, 2026-12-28): the session name is what tells two
 * tabs of one entry apart, and the folder still gives the tab its colour.
 */
export function sshTerminalTitle(key: EntryTerminalKey, session?: string): string {
  return session === undefined ? titleUnder('Creds SSH', key) : `Creds SSH: ${sshSessionLabel(key.entryName, session)}`;
}

/**
 * The last part of a session terminal's tab: `<entry> [<session>]`. The answer of a session call names this and no more
 * (PLAN_open_terminal_attaches_a_session.md §6.3): the folder is never in it. The tab is `Creds SSH: ` and this text.
 */
export function sshSessionLabel(entryName: string, session: string): string {
  return `${entryName} [${session}]`;
}

/** `<prefix>: <folder> / <entry>`, the folder through `escapeControl`; `<prefix>: <entry>` with no folder. */
function titleUnder(prefix: string, key: EntryTerminalKey): string {
  return key.folderName === undefined
    ? `${prefix}: ${key.entryName}`
    : `${prefix}: ${escapeControl(key.folderName)} / ${key.entryName}`;
}

/** The terminal that runs an entry's dependencies before the owner's line. */
export function chainTerminalTitle(ownerName: string): string {
  return `Creds: before ${ownerName}`;
}

/** The terminal of a masked run. */
export function maskedRunTitle(name: string): string {
  return `Creds run: ${name}`;
}

/** The terminal of the built-in VPN. */
export function vpnTerminalTitle(name: string): string {
  return `Creds VPN: ${name}`;
}
