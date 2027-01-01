import * as vscode from 'vscode';
import type { AgentKeyFacts } from './agentBoard';
import { AgentView } from './agentView';
import type { AgentSource } from './agentsSection';
import { NO_PAUSED_PROMPTS, askedAgainMessage, keyChangedNotice, promptsResumedNotice, unloadedHereNotice, windowLabel } from './sshAgentTexts';
import type { SshAgentManager } from './sshAgentManager';
import { markedButUnloaded } from './sshAgentReconcile';
import type { StorageManager } from './storageManager';
import type { TreeElement } from './types';
import type { VaultKeys } from './vaultKeys';

/**
 * The wiring of the SSH Agents section into a window (#468): the board, what the tree asks of it, and the three actions on a key of THIS
 * window. No action reaches another window: a lock of the vaults is what ends every signing window everywhere.
 */

/** What the tree takes from the agents. */
export interface AgentTree {
  agentSource?: AgentSource;
  refresh(): void;
}

export interface AgentViewDeps {
  readonly storage: Pick<StorageManager, 'getAccounts' | 'getAccount' | 'getNodes' | 'getNode'>;
  readonly storageDir: string;
  readonly vaultKeys: Pick<VaultKeys, 'noteUserActivity'>;
  readonly provider: AgentTree;
  readonly sshAgent: SshAgentManager;
}

/** Call it after `connectAgentToTree`: every change of the signing windows then also reaches the board. */
export function wireAgentView(deps: AgentViewDeps): { readonly view: AgentView; readonly disposables: readonly vscode.Disposable[] } {
  const { storage, storageDir, provider, sshAgent } = deps;
  const view = new AgentView({
    agent: sshAgent,
    storageDir,
    pid: process.pid,
    label: () => windowLabel(vscode.workspace.name),
    repaint: () => provider.refresh(),
    log: (line) => sshAgent.warn(line),
  });
  provider.agentSource = {
    windows: () => view.windows(),
    marked: () => markedButUnloaded(storage, () => false).map(({ accountId, details }) => ({ accountId, entityId: details.id })),
    nameOf: (accountId, entityId) => storage.getNode(accountId, entityId)?.name,
    now: () => Date.now(),
  };
  const repaint = sshAgent.onWindowsChanged;
  sshAgent.onWindowsChanged = () => {
    repaint();
    view.publisher.request();
  };
  view.watch.start();
  return { view, disposables: [{ dispose: () => view.close() }, ...agentKeyCommands(deps, view)] };
}

/** One action: does it, and answers what the person is told. */
type KeyAction = (key: AgentKeyFacts, name: string) => string;

function agentKeyCommands(deps: AgentViewDeps, view: AgentView): vscode.Disposable[] {
  const { storage, sshAgent } = deps;
  const actions: Readonly<Record<string, KeyAction>> = {
    'credSshManager.agentKeyAskAgain': (key, name) => askedAgainMessage(name, sshAgent.endWindows(key.entityId)),
    'credSshManager.agentKeyResume': (key, name) => (sshAgent.resumePrompts(key.entityId) ? promptsResumedNotice(name) : NO_PAUSED_PROMPTS),
    'credSshManager.agentKeyUnload': (key, name) => {
      sshAgent.unload(key.entityId);
      return unloadedHereNotice(name, storage.getNode(key.accountId, key.entityId)?.details?.sshAgent === true);
    },
  };
  return Object.entries(actions).map(([id, action]) => vscode.commands.registerCommand(id, (target: unknown) => actOn(deps, view, target, action)));
}

/** The row names a key by its account, its entry and its fingerprint: the action runs only when the agent still serves that very key. */
function actOn(deps: AgentViewDeps, view: AgentView, target: unknown, action: KeyAction): void {
  deps.vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
  const key = keyOfThisWindow(target);
  if (key === undefined) {
    return;
  }
  const name = nameIn(deps.storage, key);
  const message = serves(deps.sshAgent, key) ? action(key, name) : keyChangedNotice(name);
  deps.provider.refresh();
  view.publisher.request();
  void vscode.window.showInformationMessage(message);
}

function nameIn(storage: AgentViewDeps['storage'], key: AgentKeyFacts): string {
  return storage.getNode(key.accountId, key.entityId)?.name ?? key.fingerprint;
}

function keyOfThisWindow(target: unknown): AgentKeyFacts | undefined {
  const element = target as TreeElement | undefined;
  return element?.kind === 'agentKey' && element.window.here ? element.key : undefined;
}

function serves(sshAgent: Pick<SshAgentManager, 'loadedKeys'>, key: AgentKeyFacts): boolean {
  return sshAgent.loadedKeys().some((one) => one.accountId === key.accountId && one.entityId === key.entityId && one.fingerprint === key.fingerprint);
}
