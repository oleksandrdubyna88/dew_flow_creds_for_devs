import * as vscode from 'vscode';
import { type AgentKeyFacts, type AgentWindow, type LiveAgentWindow, keyIdOf } from './agentBoard';
import { type AgentElement, type AgentSource, keyDescription, labelOf, rootDescription, sourceOf, windowDescription } from './agentRows';

/**
 * The items of the SSH Agents section (#468), a root below Bridges; which rows there are and what they say is `agentRows.ts`. Only the keys
 * of THIS window have actions (`agentBoardWiring.ts`).
 */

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
  item.id = `agentKey:${window.pid}:${keyIdOf(key)}`;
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
