import * as vscode from 'vscode';
import { SshAgentManager } from './sshAgentManager';
import type { StorageManager } from './storageManager';
import type { CredTreeDataProvider } from './treeDataProvider';
import { signWindowLabel } from './treeRowText';
import type { VaultKeys } from './vaultKeys';
import { autoLockMinutesSetting } from './autoLockSetting';
import { autoLockIsOn } from './agentConsent';
import { KEYS_SERVED_NOTICE, lockSignalUnreadableWarning } from './sshAgentTexts';
import { LockSignal, lockSignalIn } from './lockSignal';
import { markWindowInTerminals } from './windowVariable';
import { resumeAgentPrompts } from './sshPromptsCommand';
import { type AgentTree, wireAgentView } from './agentBoardWiring';
import type { AgentView } from './agentView';

/**
 * The SSH agent's wiring, out of `extension.ts` (#197, E2.1): the manager, the notice about the keys it
 * serves, and the link from every vault lock to every signing window.
 *
 * <p>Its own module for two reasons. `extension.ts` is frozen at its size by the ratchet, so every line the
 * agent grows there is a line something else has to give back; and a test can drive `wireSshAgent(deps)`
 * itself — the wiring, not only the helpers it calls — which is the only way a deleted subscription shows up
 * as a red test instead of an open window after a lock.</p>
 */

/** What `wireSshAgent` needs from the extension. Narrow on purpose: a test passes plain stubs. */
export interface SshAgentWiringDeps {
  readonly context: Pick<vscode.ExtensionContext, 'subscriptions'>;
  readonly storage: StorageManager;
  readonly storageDir: string;
  readonly envCollection: Pick<vscode.GlobalEnvironmentVariableCollection, 'replace' | 'delete' | 'description'>;
  readonly vaultKeys: Pick<VaultKeys, 'noteUserActivity' | 'onDidLock' | 'isLocked' | 'dueForAutoLock'>;
  /** The tree: told to repaint when a window opens or ends, and given the text a key's row shows (E2.2). */
  readonly provider: Pick<CredTreeDataProvider, 'refresh' | 'signWindowLabel' | 'promptsPaused'> & AgentTree;
  /**
   * Called on both edges of the agent's life with its address, or `undefined` once it stops.
   *
   * <p>The caller's lambda reads `wslRelay`, a `const` declared LATER in `activate`. That is safe only
   * because no address is published during construction: `load()` awaits the vault read before
   * `ensureStarted` (`sshAgentManager.ts`), and `wireSshAgent` returns before any key has loaded.</p>
   */
  readonly onAddress: (socketPath: string | undefined) => void;
}

/**
 * Every lock of the vaults ends every SSH signing window — in this VS Code window, and in every other window of the
 * profile (#270).
 *
 * <p>Hooked to the event, not to a caller: `VaultKeys.lock()` fires `onDidLock` as its last statement, so
 * the idle timer, *Lock Vaults* and a corporate deactivation (which calls `lock()` directly and skips the
 * command's own steps) all arrive here. A key stays loaded — the next signature simply asks again.</p>
 *
 * <p><b>The lock itself tells the other windows</b> (#464, `sharedLock.ts`): it changes the stamp before this event fires, and says so
 * to the person when it could not. The agent keeps a reader of its own (`connectAgentToOtherWindows`), asked before every signature.</p>
 */
export function connectAgentToLock(
  vaultKeys: Pick<VaultKeys, 'onDidLock'>,
  sshAgent: Pick<SshAgentManager, 'endAllWindows'>,
  signal: Pick<LockSignal, 'look'>,
): vscode.Disposable {
  return vaultKeys.onDidLock(({ by }) => {
    if (by === 'here') {
      signal.look(); // this window's own stamp, taken note of before the holder looks: it must not read as a lock made elsewhere
    }
    sshAgent.endAllWindows(by === 'here' ? 'the vaults were locked' : 'the vaults were locked in another VS Code window');
  });
}

/**
 * The agent hears the other VS Code windows of the profile (#270): the holder of its signing windows asks the lock
 * signal before every read of its book. A signal that cannot be read is said once per episode; the holder keeps no
 * window meanwhile. A deleted assignment is a window that outlives a lock made elsewhere — `sshAgentLockElsewhere.test.ts`.
 * A draft a failed publish could not take away, and a lock that was told only by a later step of the publish, are
 * lines in the agent log: the first beside the error `connectAgentToLock` gives, the second with nothing to act on.
 */
export function connectAgentToOtherWindows(storageDir: string, sshAgent: Pick<SshAgentManager, 'lockedElsewhere' | 'warn'>): LockSignal {
  const unreadable = (reason: string): void =>
    sshAgent.warn(`whether the vault was locked in another VS Code window cannot be read: ${reason}`, lockSignalUnreadableWarning(reason));
  const signal = lockSignalIn(storageDir, unreadable, (problem) => sshAgent.warn(`the lock signal: ${problem}`));
  sshAgent.lockedElsewhere = () => signal.look();
  return signal;
}

/**
 * Every local write of a profile, and a keychain write by another window, reaches the agent (#257): a key whose entry
 * was deleted, trashed or given another key stops signing at once, and its replacement is read again as a new
 * generation (`sshAgentReconcile.ts`). Hooked to the storage's one event, not to a command, so a road nobody listed
 * is still covered; a deleted subscription is a key that outlives its entry, which `wireSshAgent`'s test shows.
 */
export function connectAgentToStorage(
  storage: Pick<StorageManager, 'onDidChangeProfile' | 'catchUpWithOtherWindows'>,
  sshAgent: Pick<SshAgentManager, 'reconciler' | 'lookElsewhere' | 'loadedOf'>,
): vscode.Disposable {
  const { reconciler } = sshAgent;
  // #439: before a key is listed or used, another window's write is looked for — and the removal of an account a served key belongs to
  sshAgent.lookElsewhere = () => storage.catchUpWithOtherWindows(sshAgent.loadedOf(undefined).map((key) => key.accountId));
  // A failure the reconciler did not catch itself is a decision nobody made: no key stays served on its account.
  return { dispose: storage.onDidChangeProfile((change) => reconciler.onChange(change), (error) => reconciler.onFault(error)) };
}

/**
 * The key's row and the agent's windows (#197, E2.2): the row shows an open window as `signs without asking until
 * 12:10`, and is told to repaint whenever the book of windows changes — a grant, an expiry, a lock, *Ask for Every
 * Use Again*, an unload, a key's prompts pausing or resuming (#260). Three assignments, under test through `wireSshAgent` and W1: a deleted one is a tree that
 * keeps claiming a window after it ended, or never claims one at all.
 */
export function connectAgentToTree(
  provider: Pick<CredTreeDataProvider, 'refresh' | 'signWindowLabel' | 'promptsPaused'>,
  sshAgent: Pick<SshAgentManager, 'windowsFor' | 'onWindowsChanged' | 'promptsPaused'>,
  /** Told after the repaint: the other windows hear of it soon (#468). */
  andThen: () => void,
): void {
  sshAgent.onWindowsChanged = () => {
    provider.refresh();
    andThen();
  };
  provider.signWindowLabel = (accountId, nodeId) =>
    signWindowLabel(sshAgent.windowsFor(accountId, nodeId), Date.now(), -new Date().getTimezoneOffset());
  provider.promptsPaused = (accountId, nodeId) => sshAgent.promptsPaused(accountId, nodeId); // #260: `:promptspaused`, *prompts paused*
}

/**
 * What a long login window is bounded by (#197, E3.3): the lock state, how overdue the idle auto-lock is and what it
 * is set to. Three assignments the manager asks at EVERY check — it fails closed without them, so a deleted one is a
 * prompt that never offers *Allow longer…*, never a window that outlives its lock. Returns the subscription to the
 * setting: turning idle auto-lock off (`!autoLockIsOn`: 0, a negative value or anything that is not a number) ends
 * every login window that is open — the same reading `scopesFor` and the offer use.
 */
export function connectAgentToSettings(
  vaultKeys: Pick<VaultKeys, 'isLocked' | 'dueForAutoLock'>,
  sshAgent: Pick<SshAgentManager, 'lockedNow' | 'autoLockOverdue' | 'autoLockMinutes' | 'endLoginWindows'>,
): vscode.Disposable {
  sshAgent.lockedNow = () => vaultKeys.isLocked();
  sshAgent.autoLockOverdue = () => vaultKeys.dueForAutoLock(Date.now(), autoLockMinutesSetting());
  sshAgent.autoLockMinutes = autoLockMinutesSetting;
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('credSshManager.autoLockMinutes') && !autoLockIsOn(autoLockMinutesSetting())) {
      sshAgent.endLoginWindows('idle auto-lock was turned off');
    }
  });
}

/**
 * The SSH agent: keys served from memory, asked before signing, `SSH_AUTH_SOCK` injected into new
 * terminals. Nothing starts until a key is actually loaded.
 */
export function wireSshAgent(deps: SshAgentWiringDeps): SshAgentManager {
  const { context, storage, storageDir, envCollection, vaultKeys, provider, onAddress } = deps;
  // The same collection that carries `SSH_AUTH_SOCK`: this window's number, for the agent that starts in one of its terminals.
  markWindowInTerminals(envCollection, process.pid);
  let view: AgentView | undefined; // no address is published before the manager and the view are both built: see `onAddress`
  const sshAgent = new SshAgentManager(storage, storageDir, envCollection, () => vaultKeys.noteUserActivity(), (address) => {
    onAddress(address);
    view?.addressChanged(address);
  });
  const agents = wireAgentView({ storage, storageDir, vaultKeys, provider, sshAgent });
  view = agents.view;
  connectAgentToTree(provider, sshAgent, () => agents.view.publisher.request());
  // The storage link stays LAST and the lock link second: tests dispose them by position.
  const resume = vscode.commands.registerCommand('credSshManager.resumeAgentPrompts', (target: unknown) => resumeAgentPrompts(sshAgent, target)); // #260
  const lockLink = connectAgentToLock(vaultKeys, sshAgent, connectAgentToOtherWindows(storageDir, sshAgent)); // #270: heard first, then told
  context.subscriptions.push(sshAgent, lockLink, connectAgentToSettings(vaultKeys, sshAgent), resume, ...agents.disposables, connectAgentToStorage(storage, sshAgent));
  void sshAgent.loadMarked().then(tellKeysServed);
  return sshAgent;
}

/** One line at startup when keys are already served — silent when there are none. */
function tellKeysServed(count: number): void {
  if (count > 0) {
    void vscode.window.showInformationMessage(
      KEYS_SERVED_NOTICE(count),
    );
  }
}
