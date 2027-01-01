/* eslint-disable max-lines, max-lines-per-function, complexity --
   The 3,000-line activate() is audit item A1's subject: this file is being dismantled into
   modules, each of which lints clean; a marker per violation here would be deleted within
   days. Remove this header as the LAST step of A1, when the file is a thin composition. */
import { registerEntityCommands } from './commands/entityCommands';
import { registerTreeMutationCommands } from './commands/treeMutationCommands';
import { AlwaysRun, CHOICE_NOT_SAVED } from './alwaysRun';
import { describeError } from './describeError';
import { registerExportCommand } from './commands/exportCommand';
import { registerRunCommands } from './commands/runCommands';
import { registerRecoveryCommands } from './commands/recoveryCommands';
import { registerKeyCommands } from './commands/keyCommands';
import { registerAgentCommands } from './commands/agentCommands';
import { registerWslRelayCommands } from './commands/wslRelayCommands';
import { registerAccountCommands } from './commands/accountCommands';
import { registerShareCommands } from './commands/shareCommands';
import { registerViewCommands } from './commands/viewCommands';
import { registerOrgCommands } from './commands/orgProjectCommands';
import * as vscode from 'vscode';
import { setSecretClipboardTtl } from './secretClipboard';
import { backupToNas, restoreFromBackup } from './backupManager';
import { describeInstall } from './installWords';
import { GoogleAuthProvider } from './googleAuthProvider';
import { nasPathFor } from './nasPaths';
import { diagnoseTeamFailure, teamFailureIsActionable } from './teamDiagnosis';
import { SyncReadiness } from './syncReadiness';
import { refreshReadinessOf } from './readinessRefresh';
import { BackupScheduler } from './backupScheduler';
import { purgeMaterializedKeys } from './keyInstaller';
import { StorageManager } from './storageManager';
import { SyncManager } from './syncManager';
import { CredsAgentServer } from './credsAgentServer';
import { UseActionRegistry } from './useActions';
import { sshPutImageAction } from './sshPutImageAction';
import { sshDepsFor, sshEndSessionAction, sshExecAction, sshRoadOf, sshTerminalAction } from './sshUseActions';
import { ShareInbox } from './shareInbox';
import { SharingManager } from './sharingManager';
import { TransportFactory } from './transportFactory';
import { VaultKeys } from './vaultKeys';
import { KeyAddHost, offerKeyMigration } from './securityKeyAdd';
import { snapshotForRevision } from './revisionSnapshot';
import { judgeOrgRecovery } from './orgRecoveryPinning';
import { readOrgAccessInto } from './orgRecoveryAccess';
import { CorpPolicyState, policyHeartbeatKey } from './corpPolicy';
import { refreshOrgPolicy } from './orgPolicyRefresh';
import { checkBackups } from './backupWatch';
import { corpPolicyWiring, policiedAccounts, vscodeBackupWatch } from './corpPolicyWiring';
import { LoginKeySession } from './devLoginKeySession';
import { bridgeStanding, evictAndLock, wireCorpEscrow, wireDevBinding } from './corpBindingWiring';
import { RecoverySessionKeys } from './breakGlass';
import { CredTreeDataProvider, VIEW_ID } from './treeDataProvider';
import { ARRIVAL_WINDOW_MS, ArrivalHighlights } from './arrivalHighlight';
import { ViewerClicks } from './viewerClicks';
import { warnIfKeyringMissing } from './keyringWarningHost';
import { AgentDoors, DoorSources, doorsOf } from './agentDoors';
import { DepDecorationProvider } from './depDecorations';
import { ExpansionMemory, expansionKey } from './treeExpansion';
import { formPanels } from './formPanels';
import { BlockedAccounts } from './blockedAccounts';
import { exceptLockShare } from './profileChanges';
import { lockPlace, wireIdleLock, wireSharedLock } from './vaultLockWiring';
import { closeFormsOnLock, forgetPinsOnLockOrSignOut, makeLockNow } from './lockNow';
import { ConfigRouteSources } from './brokerConfigRoute';
import { EntityFlagsRefresher, entityFlagSource, entityKey } from './entityFlags';
import { createDiagnosticLog } from './diagnosticLog';
import { resolveKind } from './entityKind';
import { burnOneUseIn } from './burnOnUse';
import { SshBridgeManager } from './sshBridgeManager';
import { Machine } from './installCommand';
import { PhaseTimer, timed } from './startupTiming';
import { followMovedBinary, relayStarter } from './relayStarter';
import { credsForWsl } from './binaryInstaller';
import { DEFAULT_DISTRO, WslRelayManager, spawnWslRelay } from './wslRelayManager';
import { AliasMap, aliasEntry, aliasFor, listAliases } from './cliAliases';
import { EphemeralSweeper } from './ephemeralSweeper';
import { oneUseIn } from './entityExpiry';
import { maskEntriesFor, maskEntriesWithLink } from './maskEntries';
import { visibleConfigDetails, visibleMcpEntries } from './mcpEntries';
import { McpEntriesCache } from './mcpEntriesCache';
import { RotateDeps, rotateAction } from './rotateAction';
import { rotationCurrent, storeRotated } from './rotationStore';
import { announceReleasesWith, releaseBeforeAutomaticUse, waitingKeys } from './rotationQuarantine';
import { releaseAndSay, sayReleasedValues } from './rotationWaiting';
import { generateSecret } from './secretKinds';
import { CredsProduct } from './credsInstall';
import { installMenu } from './binaryInstaller';
import { MaskEntry, buildMaskTable } from './secretMasker';
import { describeScan, scanForSecrets } from './secretScan';
import { bridgeSpawner, describeBridgeError } from './bridgeSpawner';
import { applyEnvBindings } from './envApply';
import { registerPinCommands } from './pinCommands';
import { pushLogOver, syncReminderDue } from './syncReminder';
export { maskingBanner } from './outputMask';
import { wireSshAgent } from './sshAgentWiring';
import { LockStatusBar } from './statusBar';
import { asElement } from './commandTargets';
import {
  credentialExportEnvAction,
  dbQueryAction,
  scriptRunAction,
  terminalRunAction,
  vpnAction,
} from './agentUseActions';
import { StoredAccount, EntityMetadata, TreeNode } from './types';
import { mcpCreateHooks, mcpUseHooks, moveEntryToTrash } from './mcpHooks';
import { standingConsentFor } from './mcpAccess';
import { agentVpnOpener } from './vpnRun';
import { nodeAt, openRevisionViewer } from './entityViewerCommands';
import { applyInstallChoice } from './installFlow';
import { collectConfigHolders, configBodyReading } from './configCommands';
import { onPath } from './installFlow';
import { setEnvCollection, sweepAgainstStoredBindings } from './envCollectionRef';
import { DoorsFor } from './entityEditCommands';
import { envCollection } from './envCollectionRef';
import { dbRoadOf } from './dbRoadWiring';
import { aliasListingTrace, bridgeScopesOf, bridgeWallOf, dbContainerAtActivation } from './bridgeWiring';
import { onBridgeCheckbox, reportCloseFailure, tellCloseOutcome, windowBridges } from './bridgeBoardWiring';
import { registerDbContainerCommand } from './commands/dbContainerCommand';
import { BRIDGE_FLOW_CONTEXT, BRIDGE_FLOW_ENABLED } from './bridgeFlowSwitch';
import { vaultRefSource } from './vaultRefSource';

/** Set in activate(); the module-level slot keeps editNode's signature unchanged. */

/**
 * How long the keychain must be quiet before a foreign write triggers a flag refresh.
 * One edit writes several secret kinds in a row; this coalesces them into one walk.
 */
const SECRETS_SETTLE_MS = 400;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // Started before anything else happens, so the first phase is honest. What it is for is in
  // startupTiming.ts: five candidates for the slow start were read and eliminated, and a guess at
  // the sixth would be a change nobody could confirm.
  const timing = new PhaseTimer();
  setEnvCollection(context.environmentVariableCollection, vscode.env.remoteName);

  // One place decides how long a copied secret lingers; see secretClipboard.ts for why
  // it is a settable default rather than an argument at every copy site.
  const applyClipboardTtl = (): void =>
    setSecretClipboardTtl(
      vscode.workspace.getConfiguration('credSshManager').get<number>('secretClipboardTtlSeconds', 45) * 1000,
    );
  applyClipboardTtl();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('credSshManager.secretClipboardTtlSeconds')) {
        applyClipboardTtl();
      }
    }),
  );
  const storage = new StorageManager(context.globalState, context.secrets, context.globalStorageUri.fsPath);
  context.subscriptions.push(storage); // it listens to SecretStorage changes
  announceReleasesWith(storage, sayReleasedValues); // an agent's use that stores a waiting rotated value is said (rotationWaiting.ts)
  // Seal-at-rest for the local metadata cache (audit B8): load or mint the device key and
  // seal any plaintext node slots BEFORE anything renders a tree. globalState is a plain
  // SQLite file in the profile; the topology it held (hosts, users, CLI args, env-var names)
  // is exactly what a stolen profile folder should not contain in the clear.
  await storage.init(); sweepAgainstStoredBindings(storage); // the sweep reads sealed bindings: before init the tree reads empty and the fault is cached
  timing.mark('storage.init');
  if (storage.metadataFault !== undefined) {
    void vscode.window.showWarningMessage(`CredsForDevs: ${storage.metadataFault}`);
  }
  const provider = new CredTreeDataProvider(storage, context.extensionUri);

  // CLI aliases: name → which entry, and nothing else. Kept in globalState rather than in the
  // vault because a name is machine-local by nature — the terminal that types it is on this
  // machine — and because putting it in the synced record would make every colleague's copy
  // carry names only this machine can act on.
  const ALIAS_KEY = 'credSshManager.cliAliases';
  const aliasMap = (): AliasMap => context.globalState.get<AliasMap>(ALIAS_KEY, {});
  /** Every alias NAME pointing at one entry — the viewer's CLI row and has:cli share it (T23). */
  const cliAliasesFor = (accountId: string, entityId: string): string[] =>
    Object.entries(aliasMap())
      .filter(([, alias]) => alias.accountId === accountId && alias.entityId === entityId)
      .map(([name]) => name)
      .sort();
  const setAliasMap = (next: AliasMap): Thenable<void> =>
    context.globalState.update(ALIAS_KEY, next);
  const storageDir = context.globalStorageUri.fsPath;

  // One diagnostic channel for everything that is not the agent broker, plus a file per run
  // (audit A6). A toast is right for interrupting a person and wrong for a bug report: it is
  // gone by the time anyone asks what it said. Nothing here can read a vault — see
  // diagnosticLog.ts on why "no secret reaches the log" is a property and not a filter.
  const log = createDiagnosticLog({ storageDir });
  context.subscriptions.push(log);
  timing.mark('services');
  log.info('extension', `activated; diagnostics for this run are in ${log.file}`);

  // Live `ssh -R` bridges. Every one is killed with the window: a forwarded socket is an
  // opening into this machine's broker, and one that outlived the window authorizing it would
  // let a remote host reach a broker nobody is watching.
  //
  // Constructed here rather than beside the tree provider because it logs, and `log` does not
  // exist until above. A bridge ending by itself — a dropped network, a refused forward — is
  // exactly the kind of thing nobody sees happen and everybody needs afterwards.
  const bridges = new SshBridgeManager(
    bridgeSpawner({ report: (error) => log.warn('bridge', describeBridgeError(error)) }),
    (key, code) => {
      log.warn('bridge', `${key} ended (${String(code)})`);
      // A bridge that dies by itself — a dropped network, a killed ssh — must take its row
      // back to "Open Remote Bridge…". Without this the menu keeps offering *Close* for a
      // bridge that no longer exists, which is the stuck-in-flight state rule 8 forbids.
      provider.refresh();
    },
  );
  // S2 and F-M7-8: this window's bridge sessions, and the board of the bridges every window holds (`bridgeBoardWiring.ts`).
  const { sessions: bridgeSessions, board: bridgeBoard, closing: bridgesClosing } = windowBridges({ storageDir, unlocked: () => !vaultKeys.isLocked(), log: (line) => log.info('bridge', line), legacyOpen: (key) => bridges.isOpen(key), flowOn: BRIDGE_FLOW_ENABLED, tree: provider });
  // T24b: the doors the MCP switches do not show, read here where the sources live.
  const doorSources: DoorSources = {
    aliasesFor: cliAliasesFor,
    bridgeOpen: (accountId, id) => bridgeSessions.has(entityKey(accountId, id)) || bridges.isOpen(entityKey(accountId, id)),
    wslRelayOn: () => vscode.workspace.getConfiguration('credSshManager').get<boolean>('wslAgentRelay', false),
    isKeyEntity: (details) => resolveKind(details as never) === 'sshkey',
  };
  const doorsAt = (accountId: string, node: TreeNode): AgentDoors => doorsOf(doorSources, accountId, node.id, node.details, standingConsentFor(node, (id) => storage.getNode(accountId, id)));
  const doorsFor: DoorsFor = (accountId, node) => ({ agentDoors: doorsAt(accountId, node), entityTarget: { kind: 'node', accountId, node } });
  // T23: the has:cli filter and the viewer's CLI row ask the SAME reverse lookup.
  provider.hasCliAlias = (accountId, nodeId) =>
    aliasFor(aliasMap(), accountId, nodeId) !== undefined;
  context.subscriptions.push({ dispose: () => bridges.dispose() }, { dispose: () => bridgeSessions.dispose() }, { dispose: () => bridgeBoard?.watch.dispose() });

  // Never let decrypted SSH key material outlive a session: clear any that a
  // crash left behind, and clear again on shutdown (see deactivate()).
  purgeMaterializedKeys(storageDir);
  context.subscriptions.push({ dispose: () => purgeMaterializedKeys(storageDir) });

  // VS Code ships no built-in "google" auth provider — register our own so
  // getSession('google', …) opens the browser instead of timing out.
  const googleAuth = new GoogleAuthProvider(context.secrets);
  context.subscriptions.push(googleAuth);

  const treeView = vscode.window.createTreeView(VIEW_ID, {
    treeDataProvider: provider,
    dragAndDropController: provider,
    showCollapseAll: true,
    // Ctrl/Shift selection. Only Delete, Export and Share read the selection; every
    // other command still acts on the row that was clicked, which is what makes turning
    // this on safe for the other forty-odd of them.
    canSelectMany: true,
    // The Bridges section's checkboxes are each their own bridge: checking the root must not check its rows.
    manageCheckboxStateManually: true,
  });

  // Which rows were open, kept in globalState so they survive a reload and a reboot.
  //
  // Recorded from the view's own events rather than guessed from anything the provider does:
  // VS Code is the only thing that knows a twisty was clicked. While a filter is active the term
  // decides what is open, so those events are ignored — otherwise clearing the filter would leave
  // behind a tree shaped by a search nobody is running any more.
  const expansion = new ExpansionMemory(context.globalState);
  provider.expansion = expansion;
  context.subscriptions.push(
    treeView.onDidExpandElement((e) => {
      if (provider.searchQuery.length === 0) {
        void expansion.set(expansionKey(e.element), true);
      }
    }),
    treeView.onDidCollapseElement((e) => {
      if (provider.searchQuery.length === 0) {
        void expansion.set(expansionKey(e.element), false);
      }
    }),
  );

  // The label colour and badge for entities in a dependency relationship. It reads the tree
  // provider's OWN index rather than building a second one, so the colour a row is painted in
  // and the sub-tree hanging under it can never disagree about who depends on what.
  // T13: rows that just arrived glow for a few seconds through the SAME provider the
  // dependency colours use — a second provider racing it is how the tint would flicker.
  const arrivals = new ArrivalHighlights();
  const depDecorations = new DepDecorationProvider(provider.dependencies, arrivals);
  context.subscriptions.push(
    depDecorations,
    vscode.window.registerFileDecorationProvider(depDecorations),
  );

  // Unlock coordinator (PIN / security keys / cached master keys). Every lock closes the open forms (#258) and forgets the entry PINs, as a sign-out does (#446), before any command can grant one.
  const vaultKeys = new VaultKeys(context.secrets, lockPlace(storageDir, log));
  const blocked = new BlockedAccounts(context.secrets, (message) => log.warn('corp', message));
  context.subscriptions.push(vaultKeys); // disposes the lock event with the extension
  context.subscriptions.push(vaultKeys.onDidLock(() => bridgeSessions.lockAll()), vaultKeys.onDidUnlock(() => bridgeSessions.unlockAll()), closeFormsOnLock(vaultKeys, formPanels), forgetPinsOnLockOrSignOut(vaultKeys, storage, log));

  // Transport per account (NAS folder or vault server) + sharing on top.
  const transports = new TransportFactory(storage, googleAuth);
  const sharing = new SharingManager(storage, transports, () => provider.refresh());
  provider.sharing = sharing;
  void sharing.reload();

  // NAS auto-sync (two-way merge); after pulling it re-renders the tree, stores a rotated value whose entry the pull
  // unprotected and says so (`rotationWaiting.releaseAndSay`), and re-reads the per-entity flags — a pulled merge can add or remove a password.
  const sync = new SyncManager(
    storage,
    vaultKeys,
    transports,
    () => {
      provider.refresh();
      void releaseAndSay(storage).finally(() => void refreshEntityFlags());
    },
    () => void sharing.reload(),
    (accountId) => void context.globalState.update(`syncReminder.lastOk.${accountId}`, Date.now()),
    log, pushLogOver(context.globalState), // where a manual Sync Now finds the last push to name (#160)
  );
  context.subscriptions.push(sync);

  // The developer binding: the login key this window holds, the unlock path that needs it, and the
  // sync cycle that decides what a write should bind. A blocked answer evicts the cached key and
  // locks, so a session already open stops being one. See corpBindingWiring.ts.
  const loginKeys = new LoginKeySession((a) => transports.orgLoginKeyFor(a), evictAndLock(vaultKeys, blocked), (m) => log.info('corp', m));
  const corpPolicyOf = (accountId: string): CorpPolicyState | undefined => provider.orgPolicy.get(accountId);
  wireDevBinding({ session: loginKeys, keys: vaultKeys, sync, blocked, transports, policyOf: corpPolicyOf, storedPin: (a) => vaultKeys.storedPin(a), heartbeatOf: (id) => context.globalState.get<number>(policyHeartbeatKey(id)) });

  // Corporate escrow and the developer binding, both attached to the sync cycle after the transports
  // exist. See corpBindingWiring.ts for what each answer means and why "could not ask" changes nothing.
  wireCorpEscrow(sync, (a) => transports.orgRecoveryFor(a), (accountId, facts) =>
    judgeOrgRecovery(pinStore(context), accountId, facts));

  // Dated snapshots, separately from sync. Constructed AFTER the sync manager because a
  // snapshot is a copy of what sync maintains — with no sync location there is nothing to
  // copy, and the scheduler says so rather than inventing an export of its own.
  const backups = new BackupScheduler(storage, transports, context.globalState, (message) =>
    log.info('backup', message), corpPolicyOf);
  context.subscriptions.push(backups);

  // Short-lived entries: delete what has run out of clock, renew the lease on what this window holds open, and store a
  // rotated value whose entry is no longer protected (said to the person). Started here rather than lazily: a window OPENING is when what a
  // crashed window left behind is found — that first pass is the whole crash-safety story, and a lazy start skips it.
  const ephemeral = new EphemeralSweeper(
    storage,
    context.globalState,
    (message) => log.info('ephemeral', message),
    () => provider.refresh(),
    () => releaseAndSay(storage),
  );
  ephemeral.start();
  context.subscriptions.push(ephemeral);

  // Stale-sync reminder: an account with a sync location that has not synced for three
  // days gets a warning, repeated every four hours until a sync succeeds. The point is
  // the quiet failure — a lock left on, a cleared PIN, an unmounted NAS — where the
  // off-machine copy stops moving and nothing else says so.
  const syncReminderTick = async (): Promise<void> => {
    for (const account of storage.getAccounts()) {
      if (nasPathFor(account) === undefined) {
        continue; // nothing was ever supposed to sync
      }
      const keyOf = (kind: string) => `syncReminder.${kind}.${account.accountId}`;
      if (context.globalState.get<number>(keyOf('firstSeen')) === undefined) {
        await context.globalState.update(keyOf('firstSeen'), Date.now());
      }
      const verdict = syncReminderDue({
        lastSyncMs: context.globalState.get<number>(keyOf('lastOk')),
        firstSeenMs: context.globalState.get<number>(keyOf('firstSeen')),
        lastRemindedMs: context.globalState.get<number>(keyOf('lastReminded')),
        nowMs: Date.now(),
      });
      if (!verdict.due) {
        continue;
      }
      await context.globalState.update(keyOf('lastReminded'), Date.now());
      const reason = provider.readiness.get(account.accountId)?.reason;
      const picked = await vscode.window.showWarningMessage(
        `${account.email} has not synced for ${verdict.staleDays} days.` +
          (reason !== undefined ? ` ${reason}` : ''),
        'Sync Now',
      );
      if (picked === 'Sync Now') {
        await vscode.commands.executeCommand('credSshManager.syncNow');
      }
    }
  };
  const reminderTimer = setInterval(() => void syncReminderTick(), 15 * 60_000);
  context.subscriptions.push({ dispose: () => clearInterval(reminderTimer) });
  void syncReminderTick();

  // Lock the vaults and everything that must follow (`lockNow.ts`): the idle timer and Lock Vaults go through it.
  const lockNow = makeLockNow({
    vaultKeys,
    openForms: () => formPanels.count(),
    say: (message) => void vscode.window.showInformationMessage(message),
  });

  // One lock for every VS Code window of this computer (#464): this window opens when another one has the vaults open. Last, when all that follows a lock listens.
  const lockLink = wireSharedLock({ secrets: context.secrets, vaultKeys, blocked, storage, log });
  sync.lockKnown = lockLink.started;
  context.subscriptions.push(lockLink, wireIdleLock(vaultKeys, lockNow));

  /**
   * Recompute what each account can and cannot do, and repaint.
   *
   * Answering needs SecretStorage, so it cannot happen while a tree item is being built —
   * the result is cached on the provider instead and refreshed at the moments it can
   * actually change: startup, a sync cycle, a PIN being set, a lock.
   */
  /**
   * Which entries keep previous versions, and which have a stored password. Both answers live
   * in SecretStorage, which `getTreeItem` cannot await — so they are cached on the provider and
   * refreshed at the moments they can change: startup, an edit, an accepted update, a restore,
   * a pulled sync. One walk for both, because it is the same walk over the same entities; the
   * caches are swapped at the end rather than cleared at the start, so a repaint that lands
   * mid-walk never shows a tree with every flag briefly off.
   */
  const entityFlags = new EntityFlagsRefresher(entityFlagSource(storage), provider, () => waitingKeys(storage));
  const refreshEntityFlags = (): Promise<void> => entityFlags.refresh();
  void refreshEntityFlags();

  /**
   * Another window of this profile wrote a secret.
   *
   * <p>Both flag caches mirror the keychain, and a second window's write reaches this one only
   * as this event — before it, the row kept the menu it had when this window last walked, which
   * is how a password saved next door left "Copy Password" missing here until an unrelated
   * mutation. Debounced because a single edit writes several kinds in a row, and the refresher
   * itself coalesces anything that still overlaps.</p>
   */
  let secretsSettle: ReturnType<typeof setTimeout> | undefined;
  context.subscriptions.push(
    context.secrets.onDidChange(exceptLockShare(() => {
      if (secretsSettle !== undefined) {
        clearTimeout(secretsSettle);
      }
      secretsSettle = setTimeout(() => {
        secretsSettle = undefined;
        void refreshEntityFlags();
      }, SECRETS_SETTLE_MS);
    })),
    { dispose: () => clearTimeout(secretsSettle) },
  );

  /**
   * What this account may see of corporate recovery, cached on the provider so the tree can
   * choose a menu synchronously.
   *
   * <p>A failure answers `none` rather than throwing: an unreachable server must hide four
   * commands for a cycle, never break the repaint that draws every other row.</p>
   */
  const refreshOrgAccess = (account: StoredAccount): Promise<void> =>
    readOrgAccessInto(provider.orgAccess, transports.orgRecoveryFor(account), account);

  // The corporate loop's seams, and their rules, live in corpPolicyWiring.ts and backupWatch.ts.
  const orgPolicyHost = corpPolicyWiring(context, provider, storage, sync, transports);
  const backupWatch = vscodeBackupWatch(context, transports, provider.server);

  const refreshReadiness = async (): Promise<Map<string, SyncReadiness>> => {
    await refreshReadinessOf<StoredAccount>({
      accounts: () => storage.getAccounts(),
      isLocked: () => vaultKeys.isLocked(),
      localFacts: async (account) => ({
        hasLocation: nasPathFor(account) !== undefined,
        hasStoredPin: Boolean(await vaultKeys.storedPin(account)),
        // Registered keys live inside the vault envelope, which is a network read; the
        // sync cycle records what it saw. Absent means "not seen yet", never "none".
        hasSecurityKey: sync.hasSecurityKey(account.accountId),
      }),
      row: (account, readiness) => void provider.readiness.set(account.accountId, readiness),
      dropLocked: ({ accountId }) => void (provider.readiness.get(accountId)?.state === 'locked' && provider.readiness.delete(accountId)),
      repaintRows: () => provider.refresh(),
      bar: (locked) => statusBar.render(locked, storage.getAccounts().length, false),
      askServers: async () => {
        for (const account of storage.getAccounts()) {
          await refreshOrgAccess(account);
          await refreshOrgPolicy(orgPolicyHost, account);
        }
        // After the loop: one interruption for all deployments (backupWatch.ts). A failed policy read leaves an account out of the pairing.
        await checkBackups(backupWatch, policiedAccounts(storage.getAccounts(), provider.orgPolicy));
      },
    });
    return provider.readiness;
  };

  // Whether the vault is locked decides whether background sync runs at all; until this it
  // could only be discovered by trying something.
  const statusBar = new LockStatusBar();
  context.subscriptions.push(statusBar);
  void refreshReadiness();

  provider.onMutate = () => sync.notifyChange();
  /**
   * What an agent may see, held between calls.
   *
   * <p>Declared before `mutated` because that is what forgets it: building this answer costs five
   * keychain reads per visible entry, and the route it serves raises no prompt and is therefore
   * not throttled. Measured at 1000 reads for a vault with 200 entries opened to agents.</p>
   */
  const mcpEntries = new McpEntriesCache(() => visibleMcpEntries(storage));

  const mutated = () => {
    provider.refresh();
    // The one moment the agent-visible answer stops being true. An event rather than a timer:
    // a TTL would be a guess about how stale is acceptable, and this is the fact.
    mcpEntries.forget();
    // `refresh()` threw the dependency index away; this makes VS Code come back and ask for
    // the decorations again. Both are needed: the tree repaints its rows, the decorations
    // repaint their labels, and they are two different notification channels.
    depDecorations.refresh();
    sync.notifyChange();
    // An edit or an accepted update may have created the first revision of something, or
    // stored its first password — one refresher here rather than a call at every mutation
    // site that could forget.
    void refreshEntityFlags();
  };

  // The agent broker: a loopback surface through which a coding agent can USE
  // a credential (run a command, open the terminal) without ever receiving it.
  // Constructed cheaply here; it opens no socket until the first share.
  const useActions = new UseActionRegistry();
  // What the reference resolver reads, and a Remote Bridge's wall over this machine's scope store (change 11.1, S1).
  const refSource = vaultRefSource(storage);
  const bridgeWall = { ...bridgeWallOf(storage, bridgeScopesOf(storageDir), refSource), traceAliases: aliasListingTrace(BRIDGE_FLOW_ENABLED, aliasMap, (line) => log.info('bridge', line)) };
  // Named rather than positional, and every one of them answered on the vault's side of the wall:
  // this class holds grants, not stored records, so it should no more read `burnPolicy` than it
  // reads a password. `brokerHooks.ts` carries the record of what the positional list cost.
  const agentServer = new CredsAgentServer(useActions, () => vaultKeys.noteUserActivity(), {
    storageDir,
    // What makes masking live: the broker asks for the grant entity's own secret values and
    // redacts them out of whatever the agent is about to read.
    maskEntriesFor: (accountId, entityId) => maskEntriesWithLink(storage, accountId, entityId),
    releaseWaiting: (accountId, entityId) => releaseBeforeAutomaticUse(storage, accountId, entityId), // before the table: brokerHooks.ts
    // What makes "until an agent uses it once" real: a successful call destroys the entry through
    // the one deletion path, tombstone and revision history included.
    burnAfterUse: burnOneUseIn(storage, () => provider.refresh()),
    // And what makes it true for two calls that arrive together: the broker queues such an entry
    // and refuses the second. Answered where the burn is decided, so there is one answer.
    isOneUse: oneUseIn(storage),
    // Lets `creds ssh prod-db` name an entry instead of pasting a token. The registry holds only
    // which entry a name points at — never a token and never a secret — so an alias says WHICH,
    // and the consent modal still says WHETHER.
    resolveAlias: (name) => aliasEntry(storage, aliasMap(), name),
    // `creds ls`. Names and kinds only — the same registry the resolver reads, but a different
    // disclosure: being handed every name is not the same as resolving one you already know,
    // which is why the broker takes them as two hooks.
    listAliases: () => listAliases(storage, aliasMap()),
    // The MCP server's one read route: the non-secret half of the entries somebody opened to
    // agents. Nothing appears until a switch is on, which is what stands in for a token there.
    listMcpEntries: () => mcpEntries.entries(),
    // The snippet route's supplier (T10): the same visibility wall as the listing, answered for
    // ONE id. A config an agent cannot list is a config this cannot name.
    visibleConfig: (entityId) => visibleConfigDetails(storage, entityId),
    // The same question one rung up: may an agent USE this entry — and, since #95, how often to
    // ask before it does. Both halves from ONE factory over this window's own globalState: the
    // side that reads a consent and the side that writes one must mean the same store.
    ...mcpUseHooks(storage, context.globalState),
    // An agent deleting. To the Trash, always — `deleteNodeRecursive` is the one real deletion
    // path and an agent never reaches it, which is what made this permission grantable.
    moveToTrash: async (accountId, entityId) => {
      const moved = await moveEntryToTrash(storage, accountId, entityId);
      if (moved) {
        mutated();
      }
      return moved;
    },
    // Where an agent may create, and how. The gate is a FOLDER's switch, because there is no entry
    // yet — and the set of open folders is the person's decision, which is the whole of what stops
    // an agent choosing where to put things.
    mcpCreate: mcpCreateHooks(storage, () => mutated()),
    // The config read route. A key rather than a grant, no consent modal, and every attempt
    // audited — the reasons are in `brokerProtocol.isConfigReadRoute`.
    configRoute: configRouteSources(storage),
    bridgeWall,
  });
  // The SSH agent (`sshAgentWiring.ts`). Its address is published in the endpoint file so a relay inside WSL
  // can find it without a pid, and — when the setting is on — raises and lowers the relay with the agent.
  const sshAgent = wireSshAgent({
    context, storage, storageDir, envCollection: envCollection(), vaultKeys, provider,
    // `wslRelay` (via followAgentWithRelay) is a `const` declared below: safe only because no address is published during construction.
    onAddress: (socketPath) => { agentServer.setAgentAddress(socketPath); followAgentWithRelay(socketPath); },
  });

  // The relay that carries this agent into WSL, where a Linux kernel cannot open a named pipe.
  // Off unless asked for: it widens the agent's reach from one Windows user to every process in
  // the distribution running as that user.
  const wslRelay = new WslRelayManager(
    (args) => spawnWslRelay(args, (text) => log.info('wsl-relay', text)),
    (message) => log.info('wsl-relay', message),
  );
  context.subscriptions.push(wslRelay);

  /**
   * Where the Windows half lives, as a Windows path (each distribution translates it: `relayStarter`) — or nothing. A relay
   * looks for `creds.exe` on the PATH otherwise, and it may be on nobody's. The answer comes from the installer's own record,
   * so the two cannot drift apart.
   */
  const windowsCredsForWsl = (): string => credsForWsl({ storage: context.globalStorageUri, state: context.globalState });

  const relayStart = relayStarter(wslRelay, windowsCredsForWsl);
  context.subscriptions.push(followMovedBinary(windowsCredsForWsl, () => wslRelay.running, () => relayStart.follow(relaySettings().command, relaySettings().distros, (reason) => log.warn('wsl-relay', reason))));
  function relaySettings(): { enabled: boolean; command: string; distros: string[] } {
    const config = vscode.workspace.getConfiguration('credSshManager');
    const chosen = config.get<string[]>('wslRelayDistros', []);
    return {
      enabled: config.get<boolean>('wslAgentRelay', false),
      command: config.get<string>('wslRelayCommand', 'creds'),
      // An empty list means the distribution WSL calls default — which is what someone who never
      // opened the picker gets, and the only sane answer when they have exactly one.
      distros: chosen.length > 0 ? chosen : [DEFAULT_DISTRO],
    };
  }

  function followAgentWithRelay(socketPath: string | undefined): void {
    const { enabled, command, distros } = relaySettings();
    if (socketPath === undefined || !enabled || process.platform !== 'win32') {
      relayStart.stop();
      return;
    }
    relayStart.follow(command, distros, (reason) => {
      log.warn('wsl-relay', reason);
      void vscode.window.showWarningMessage(`CredsForDevs: ${reason}`);
    });
  }

  const sshDeps = sshDepsFor({ storage, storageDir, agentServer, sshAgent, relays: wslRelay, log, onMutated: mutated });
  [sshExecAction, sshTerminalAction, sshEndSessionAction, sshPutImageAction].forEach((of) => useActions.register(of(sshDeps)));
  // The other kinds ride the same registry — the broker's dispatch never learned about
  // any of them, which is what the (kind, action) seam was for.
  const agentDeps = {
    ...sshDeps,
    trustStore: context.globalState,
    applyEnv: (details: EntityMetadata, accountId: string) =>
      applyEnvBindings(envCollection(), storage, accountId, details),
    onPath,
    bridgeRefs: { refSource, wall: bridgeWall }, // a bridged run on this computer reads its creds:// values through the bridge's scope (S4)
    // The human Start button's own function, plus the request's start gate (E4.S3).
    open: agentVpnOpener(storage, storageDir, vaultKeys, context.globalState, log, mutated),
  };
  useActions.register(scriptRunAction(agentDeps));
  useActions.register(terminalRunAction(agentDeps));
  useActions.register(credentialExportEnvAction({ ...agentDeps, remoteName: vscode.env.remoteName }));
  const db = dbRoadOf(sshDeps, dbContainerAtActivation(process.platform, process.env, context.extensionPath, storageDir));
  useActions.register(dbQueryAction({ ...agentDeps, ...db }));
  useActions.register(vpnAction(agentDeps, 'up'));
  useActions.register(vpnAction(agentDeps, 'down'));

  // Level 3. Each rotation WRAPS the action that already knows how to reach the far side, so
  // there is one implementation of "run a query against this database" and not two — the
  // rotating one adds the generate before it and the store after it, and nothing else.
  const rotateDeps: RotateDeps = {
    generate: (kind, options) => generateSecret(kind, options),
    entity: (ctx) => storage.getNode(ctx.accountId, ctx.entityId)?.details,
    current: (ctx, slot) => rotationCurrent(storage, ctx, slot), // after a waiting value went in (rotationStore.ts)
    snapshot: (ctx, details) =>
      snapshotForRevision(storage, ctx.accountId, { id: ctx.entityId, name: ctx.entityName, details }),
    record: (ctx, revision) => storage.recordRevision(ctx.accountId, ctx.entityId, revision),
    // Unattended first; refused (protected since `prepare` checked), held beside the entry until its PIN — never dropped (`rotationStore.ts`).
    store: (ctx, slot, value, was) => storeRotated(storage, ctx, slot, value, was),
    onRotated: () => mutated(),
  };
  useActions.register(rotateAction(dbQueryAction({ ...agentDeps, ...db }), 'query', rotateDeps));
  useActions.register(rotateAction(sshExecAction(sshDeps), 'command', rotateDeps));
  context.subscriptions.push(agentServer);

  warnIfKeyringMissing(context);

  // Every command is timed through here, which is the whole reason this helper is worth having:
  // one wrap instruments ninety call sites. A command under the threshold logs nothing — see
  // startupTiming.ts. The handler's answer and its failures pass through untouched.
  const register = (command: string, handler: (...args: unknown[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(command, timed(command, handler, log)));

  /**
   * The list of machines, in the order a person scans it.
   *
   * <p>Detection first and recommended: the script runs ON the machine it installs to, so
   * `uname -m` knows more than whoever copied it. The pinned four are for when the target is
   * known — and for a script you can read at a glance before running it on a server.</p>
   */
  const MACHINES: { label: string; description: string; machine: Machine }[] = [
    {
      label: 'Windows',
      description: 'PowerShell, architecture detected there',
      machine: { os: 'windows' },
    },
    {
      label: 'Linux, WSL or a container',
      description: 'bash, architecture detected there',
      machine: { os: 'linux' },
    },
    { label: 'Windows x64', description: 'PowerShell', machine: { os: 'windows', rid: 'win-x64' } },
    { label: 'Windows arm64', description: 'PowerShell', machine: { os: 'windows', rid: 'win-arm64' } },
    { label: 'Linux x64', description: 'bash', machine: { os: 'linux', rid: 'linux-x64' } },
    { label: 'Linux arm64', description: 'bash', machine: { os: 'linux', rid: 'linux-arm64' } },
  ];

  /**
   * Is a vault secret in this text?
   *
   * <p>Asked, never watched. VS Code exposes no clipboard-change event, and on Windows the
   * clipboard is captured by Clipboard History at the moment of the copy — before any
   * extension could react — which `secretClipboard.ts` already documents for its own TTL
   * clearing. A background watcher would be a promise the platform cannot keep, so the answer
   * is exact and on demand instead.</p>
   */
  const scanText = async (text: string, what: string): Promise<void> => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const entries: MaskEntry[] = [];
    for (const account of storage.getAccounts()) {
      for (const node of storage.getNodes(account.accountId)) {
        if (node.type === 'entity') {
          entries.push(...(await maskEntriesFor(storage, account.accountId, node.id)));
        }
      }
    }
    const report = scanForSecrets(text, buildMaskTable(entries));
    const message = describeScan(report, what);
    // A hit is a warning, a miss is information — the two must not look alike at a glance.
    if (report.total > 0) {
      void vscode.window.showWarningMessage(message);
    } else {
      void vscode.window.showInformationMessage(message);
    }
  };

  /**
   * Say a refusal out loud after a sync somebody asked for.
   *
   * <p>Only on the manual command, and only for a refusal: the tree carries the
   * rest. The background timer stays silent — a modal every five minutes is how
   * people learn to dismiss modals, and this is the modal that matters.</p>
   */
  const reportTeamRefusals = (): void => {
    for (const [accountId, failure] of sharing.teamFailures) {
      if (!teamFailureIsActionable(failure)) {
        continue;
      }
      const email = storage.getAccount(accountId)?.email ?? accountId;
      void vscode.window.showWarningMessage(`${email}: ${diagnoseTeamFailure(failure)}`);
    }
  };

  // ---------- account profiles ----------

  // Per-account vault location: a folder (NAS/SMB) or a vault server URL.
  // ---------- terminal commands ----------

  // ---------- clone ----------

  // ---------- folder / entity CRUD ----------

  /**
   * "It worked" and "here it is" as one event (T13): reveal the row and tint it for a few
   * seconds. Every path that puts a NEW row into the tree calls this — an accepted share, an
   * import, a fresh entity or folder, and the filter's parting reveal (T15). Not edit: a
   * highlight that fires on everything highlights nothing.
   *
   * <p>The reveal must run AFTER any active filter is cleared and the tree refreshed — a
   * filtered-out row cannot be revealed, and the failure is silent (see goToOriginalFolder's
   * own note). Callers that clear the filter do so before calling this.</p>
   */
  const announceArrival = async (accountId: string, entityId: string): Promise<void> => {
    arrivals.announce(accountId, entityId, Date.now());
    arrivals.sweep(Date.now());
    depDecorations.refresh();
    // Repaint once more when the window lapses, so the tint actually goes away — the provider
    // answers from the clock, but nothing else would ask it again.
    setTimeout(() => depDecorations.refresh(), ARRIVAL_WINDOW_MS + 100);
    const node = storage.getNode(accountId, entityId);
    if (node !== undefined) {
      try {
        await treeView.reveal(
          { kind: 'node', accountId, node },
          { select: true, focus: true, expand: true },
        );
      } catch {
        // Reveal is best-effort: a row inside a collapsed remote state must not fail the add.
      }
    }
  };

  // Manual folder ordering among siblings.
  const moveFolder = async (target: unknown, direction: -1 | 1) => {
    const element = asElement(target);
    if (element?.kind !== 'node' || element.node.type !== 'folder') {
      return;
    }
    const { accountId, node } = element;
    const siblings = storage
      .getChildren(accountId, node.parentId ?? null)
      .filter((n) => n.type === 'folder');
    const index = siblings.findIndex((n) => n.id === node.id);
    const swapWith = index + direction;
    if (index < 0 || swapWith < 0 || swapWith >= siblings.length) {
      return; // already at the edge
    }
    // Normalize orders to the current visual positions, then swap.
    const reordered = [...siblings];
    [reordered[index], reordered[swapWith]] = [reordered[swapWith], reordered[index]];
    for (const [i, folder] of reordered.entries()) {
      if (folder.sortOrder !== i) {
        await storage.updateNodeFields(accountId, folder.id, { sortOrder: i });
      }
    }
    mutated();
  };

  // ---------- entity actions ----------

  // One click selects and previews in the shared tab; a double click pins it (viewerClicks.ts).
  const clicks = new ViewerClicks();

  register('credSshManager.revisionClicked', async (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const element = await nodeAt(asElement(target), storage);
    if (element?.revision === undefined || element.node.details === undefined) {
      return;
    }
    await openRevisionViewer(element.accountId, element.node, element.revision, storage);
  });


  const alwaysRun = new AlwaysRun(context.globalState, (error) => {
    log.warn('terminals', `the entries that always run were not saved: ${describeError(error)}`);
    void vscode.window.showWarningMessage(CHOICE_NOT_SAVED);
  });
  registerRunCommands({ alwaysRun, context, log, onMutated: mutated, refSource, register, storage, storageDir, vaultKeys, sshRoad: sshRoadOf(sshDeps), shownTree: { query: () => provider.searchQuery, childrenOf: (accountId, parent) => provider.shownChildrenOf(accountId, parent) } });

  registerPinCommands({ register, storage, refresh: () => mutated() });

  // ---------- security keys (YubiKey / FIDO2) ----------

  // The add / re-register flow lives in securityKeyAdd.ts; the host is this scope, by interface.
  const keyHost: KeyAddHost = { transportFor: (a) => transports.forAccount(a), vaultKeys, notifyChange: () => sync.notifyChange(), refreshReadiness: () => refreshReadiness() };
  // Security-tail item 1: a key that opened the vault under the bare `localhost` RP ID is
  // offered a re-registration — once per window and account, as a notification.
  const migrationOffered = new Set<string>();
  vaultKeys.onLegacyKeyUsed = (account, wrap) => {
    if (!migrationOffered.has(account.accountId)) {
      migrationOffered.add(account.accountId);
      void offerKeyMigration(keyHost, account, wrap);
    }
  };

  // ---------- corporate recovery ----------

  /**
   * Session keypairs for recoveries THIS window started.
   *
   * <p>In memory only, and that is the design: the private half is what turns the collected
   * contributions back into shares, and writing it anywhere would put the means to decrypt a
   * quorum's worth of key material on disk beside them. Closing the window abandons the
   * recovery, which is the correct trade — starting another one costs a click.</p>
   */
  const breakGlassSessions = new Map<string, RecoverySessionKeys>();

  /** The `Memento` the TOFU pins live in — the same store shape share signing uses. */
  function pinStore(ctx: vscode.ExtensionContext): {
    get(key: string): Record<string, string> | undefined;
    update(key: string, value: Record<string, string>): Thenable<void>;
  } {
    return {
      get: (key) => ctx.globalState.get<Record<string, string>>(key),
      update: (key, value) => ctx.globalState.update(key, value),
    };
  }

  // ---------- the printed recovery code (roadmap D9) ----------

  registerRecoveryCommands({ breakGlassSessions, context, pinStore, register, storage, transports, vaultKeys });
  registerOrgCommands({ provider, refreshOrgPolicy: (a) => refreshOrgPolicy(orgPolicyHost, a), register, storage, transports });
  registerKeyCommands({ keyHost, lockNow, log, refreshReadiness, register, storage, sync, transports, vaultKeys });

  /**
   * Install one of the two published binaries — `creds` for a terminal, `creds-mcp` for an agent.
   *
   * <p>One command, two products, because the only differences are three strings and the
   * decisions are all in `credsInstall.ts`. What it does after the download differs: a terminal
   * binary is a path to copy, and an MCP server is a path plus the block that points a client
   * at it.</p>
   */
  const offerInstall = async (product: CredsProduct): Promise<void> => {
    const host = { storage: context.globalStorageUri, state: context.globalState };
    const { rid, action, choices } = await installMenu(host, product);
    const picked = await vscode.window.showInformationMessage(
      describeInstall(product, action),
      ...choices,
    );
    if (picked === undefined || rid === undefined) {
      return;
    }
    await applyInstallChoice(host, product, rid, action, picked);
  };

  registerViewCommands({ announceArrival, clicks, doorsAt, log, moveFolder, provider, register, scanText, sharing, storage, storageDir, treeView, vaultKeys });

  const agentApi = registerAgentCommands({ bridgeBoard, MACHINES, agentServer, aliasMap, bridgeScopes: bridgeWall.scopes, listBridgeable: (accountId) => bridgeWall.listEntriesOf(accountId), bridges, bridgeSessions, log, mutated, offerInstall, onDidUnlock: (listener) => void context.subscriptions.push(vaultKeys.onDidUnlock(listener)), standingOf: bridgeStanding(storage, loginKeys, vaultKeys), provider, register, setAliasMap, sshAgent, state: context.globalState, storage, storageDir, vaultKeys, wslRelay });
  bridgeSessions.whenClosedByRequest = agentApi.closedByRequest;
  context.subscriptions.push(onBridgeCheckbox({ treeView, closing: bridgesClosing, closeAnywhere: agentApi.closeAnywhere, tell: tellCloseOutcome, failed: reportCloseFailure((line) => log.warn('bridge', line)), nameOf: (accountId, nodeId) => storage.getNode(accountId, nodeId)?.name, refresh: () => provider.refresh() }));
  registerDbContainerCommand(register, db.container, context.extensionPath, (message) => log.info('db-container', message));
  // §4.5: the database container serves bridged queries only, so its Prepare command shows in the palette only where the new flow is on.
  void vscode.commands.executeCommand('setContext', BRIDGE_FLOW_CONTEXT, BRIDGE_FLOW_ENABLED);
  registerWslRelayCommands({ register, relaySettings, sshAgent, startRelay: (command, distros) => relayStart.start(command, distros), windowsCredsForWsl, wslRelay });

  // ---------- sharing ----------

  // The whole sharing conversation — sealing, delivery, sender checks, the accept
  // round-robin, the import — lives in ShareInbox (audit A1); the handlers below only
  // resolve what was clicked.
  const shareInbox = new ShareInbox({
    log, storage,
    sharing,
    state: context.globalState,
    extensionVersion: String((context.extension.packageJSON as { version?: string }).version ?? '0.0.0'),
    onMutated: mutated, policyOf: corpPolicyOf,
    // Fire-and-forget: the tint and reveal must never fail an accept.
    onArrived: (accountId, entityId) => void announceArrival(accountId, entityId),
  });

  registerEntityCommands({ doorsAt, log, mutated, register, storage, storageDir, vaultKeys, trust: context.globalState, sshRoad: sshRoadOf(sshDeps) });
  registerTreeMutationCommands({ alwaysRun, announceArrival, doorsFor, log, mutated, policyOf: corpPolicyOf, register, storage, transports, vaultKeys });
  registerExportCommand({ corpPolicyOf, log, register, storage, vaultKeys });

  registerShareCommands({ register, shareInbox, sharing, storage });

  // ---------- backup ----------

  const runBackup = () => backupToNas(storage, vaultKeys);
  const runRestore = () => restoreFromBackup(storage, vaultKeys, mutated);
  registerAccountCommands({ backups, corpPolicyOf, googleAuth, mutated, refreshReadiness, register, reportTeamRefusals, runBackup, runRestore, sharing, storage, sync, transports, vaultKeys });
  // Aliases kept for the original spec's command ids.
  register('extension.importSecrets', runRestore);

  // The provider as well as the view: disposing a TreeView does not dispose its provider, and
  // the provider owns a debounce timer and an emitter of its own.
  context.subscriptions.push(treeView, provider);

  timing.mark('commands');
  log.info('timing', `activation ${timing.summary()}`);
}

export function deactivate(): void {
  // Nothing to clean up — everything lives in context.subscriptions.
}

// ---------- command bodies ----------

/** Other entities of the account that can serve as an SSH key source. */

/**
 * What the config read route needs: which entries carry a key hash, and how to read one.
 *
 * <p>The walk stays here rather than in the route because it is a question about a VAULT — the
 * same reason the other five suppliers are outside `CredsAgentServer`. Folders are skipped and
 * so is anything in the Trash: an entry somebody deleted must stop answering, and the Trash is
 * where deleting puts it.</p>
 */
function configRouteSources(storage: StorageManager): ConfigRouteSources {
  return {
    holders: () => collectConfigHolders(storage),
    body: (holder) => configBodyReading(storage, holder),
    // No audit sink here: the server supplies its own, so every door writes through one channel.
  };
}

/**
 * Connect over SSH resolving the key source: a referenced key entity wins,
 * then this entity's stored private key (materialized to a 0600 file),
 * then its plain key path.
 */

// ---------- helpers ----------

