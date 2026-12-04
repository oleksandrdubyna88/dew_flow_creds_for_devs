/* eslint-disable complexity, max-lines-per-function -- command registrations moved verbatim out of extension.ts
   (roadmap A1 stage 2, 2026-08-28): one function that registers a family of closures, each the size it
   was. The ceilings are a boundary for NEW code here; a handler meets them when it is next touched. */
import { Machine, installScript, InstallTarget } from '../installCommand';
import { anyAgentAccess } from '../mcpAccess';
import { ConsentStampStore, consentStampsFor } from '../mcpConsentPolicy';
import { folderHooks } from '../mcpFolderHooks';
import { CredsAgentServer } from '../credsAgentServer';
import { AliasMap, aliasFor, withoutAlias, describeAliasProblem, withAlias } from '../cliAliases';
import { SshBridgeManager } from '../sshBridgeManager';
import type { BridgeSessions } from '../bridgeSessions';
import { createDiagnosticLog } from '../diagnosticLog';
import { CredsProduct, CREDS_MCP, CREDS_CLI } from '../credsInstall';
import { CredTreeDataProvider } from '../treeDataProvider';
import { SshAgentManager } from '../sshAgentManager';
import { AGENT_SERVED_NOTE } from '../sshAgentTexts';
import { StorageManager } from '../storageManager';
import { VaultKeys } from '../vaultKeys';
import * as vscode from 'vscode';
import { EntityMetadata } from '../types';
import { SshExecAuth, buildSshExecArgv } from '../sshExecCommand';
import { sweepCommand, modeCheckCommand, interpretSocketProbe, describeMissingSocket, isOwnerOnlyMode, describeWideSocket } from '../sshBridge';
import { runSshExec } from '../sshExecRunner';
import { describeError } from '../describeError';
import { resolveExecAuth } from '../sshExecAuth';
import { ReadyCall, withWrittenKey } from '../writtenKey';
import { personPinWriter } from '../personPin';
import { hostKeyTold } from '../hostKeyPin';
import { probeCommand, blockerFor, interpretProbe, confirmationFor, installCommand, interpretInstall } from '../remoteCliInstall';
import { entityKey } from '../entityFlags';
import { describeSshTarget } from '../sshCommand';
import { resolveKind } from '../entityKind';
import { cliAliasNote, cliCommandFor } from '../cliCommandText';
import { KeyRow, asElement, detailedNode, loadFailureWarnings } from '../commandTargets';
import { connectEntity } from '../sshConnect';
import * as path from 'node:path';
import type { BridgeScopes } from '../bridgeScopeStore';
import type { McpEntry } from '../mcpEntries';
import { openScopedBridge, restoreScopedBridges, type ScopedBridgeHost } from '../scopedBridgeOpen';
import { BridgeOptIns } from '../bridgeOptIns';
import { writeBridgeNote } from '../bridgeNoteWriter';
import { BRIDGE_FLOW_ENABLED } from '../bridgeFlowSwitch';
import { openLegacyBridge } from '../legacyBridgeOpen';
import type { BoardFs, BoardWatch } from '../bridgeBoard';
import { type CloseOutcome, closeAnywhereOf, closedByRequestOf } from '../bridgeCloseAnywhere';
import { tellCloseOutcome } from '../bridgeBoardWiring';
import { buildAgentSnippet, buildKindSnippet } from '../agentShareSnippet';
import { copySecret, copiedMessage } from '../secretClipboard';
import { signingPublicLine } from '../gitSigningKey';
import { clickOpener } from '../pinClick';
import { gitSigningConfig, gitSigningClipboardText } from '../gitSigningConfig';
import { showMcpLog } from '../mcpLogPanel';
import { registerWslMcpCheck } from '../mcpInstallTarget';
import { WslRelayManager } from '../wslRelayManager';
import { remedyRunner, remoteWindowDeps } from '../remoteConnectHost';
export interface AgentCommandsHost {
  readonly MACHINES: ReadonlyArray<{ label: string; description: string; machine: Machine }>;
  readonly agentServer: CredsAgentServer;
  readonly aliasMap: () => AliasMap;
  readonly bridges: SshBridgeManager;
  /** The sessions that keep each bridge (change 11.1, S2): reconnect, Lock, Close, one owning window. */
  readonly bridgeSessions: BridgeSessions;
  readonly log: ReturnType<typeof createDiagnosticLog>;
  readonly mutated: () => void;
  readonly offerInstall: (product: CredsProduct) => Promise<void>;
  readonly provider: CredTreeDataProvider;
  readonly register: (command: string, handler: (...args: unknown[]) => unknown) => void;
  readonly setAliasMap: (next: AliasMap) => Thenable<void>;
  readonly sshAgent: SshAgentManager;
  readonly state: ConsentStampStore;
  /** The WSL relays this window runs, so Connect can tell which machine its terminal is on. */
  readonly wslRelay: WslRelayManager;
  readonly storage: StorageManager;
  readonly storageDir: string;
  readonly vaultKeys: VaultKeys;
  /** Calls `listener` at every unlock (D8: the bridges opened and not Closed come back then). Absent where no vault opens. */
  readonly onDidUnlock?: (listener: () => void) => void;
  /** The scope of each Remote Bridge's server (change 11.1, S1). */
  readonly bridgeScopes: BridgeScopes;
  /** The entries of one account that are opened to agents: what a bridge's scope may hold. */
  readonly listBridgeable: (accountId: string) => Promise<readonly McpEntry[]>;
  /** The switch of the new flow (§4.5). Production leaves it out, so the constant of `bridgeFlowSwitch.ts` decides; a test world turns it on here. */
  readonly bridgeFlow?: boolean;
  readonly bridgeHolds?: { readonly verdict: NonNullable<ScopedBridgeHost['held']>; remove(key: string): void }; // the locks' holds (`bridgeHolds.ts`); absent with the flow off
  /** The board of the bridges every window holds (F-M7-8): a Close reaches a bridge another window holds. Absent: this window's only. */
  readonly bridgeBoard?: { readonly io: BoardFs; readonly watch: BoardWatch };
}

/** What the commands give back to the extension: the one Close the Bridges section's checkbox runs too. */
export interface AgentCommandsApi {
  readonly closeAnywhere: (accountId: string, nodeId: string) => Promise<CloseOutcome>;
  /** What the holder does when another window's request closed one of its bridges: its restore record goes. */
  readonly closedByRequest: (key: string) => void;
}

export function registerAgentCommands(host: AgentCommandsHost): AgentCommandsApi {
  const { MACHINES, agentServer, aliasMap, bridgeScopes, bridgeSessions, bridges, listBridgeable, log, mutated, offerInstall, provider, register, setAliasMap, sshAgent, state, storage, storageDir, vaultKeys, wslRelay } = host;

  // The scoped Remote Bridge (change 11.1, S1 and S2): one host for the person's open and the restore; the bridges opened and not Closed.
  const scopedHost: ScopedBridgeHost = { agentServer, bridges, sessions: bridgeSessions, scopes: bridgeScopes, listBridgeable, storage, storageDir, refresh: () => provider.refresh(), resolve: resolveExecAuth, writeNote: writeBridgeNote, log: (message) => log.info('bridge', message), held: host.bridgeHolds?.verdict, armIdleClock: () => vaultKeys.armIdleClock() };
  const optIns = new BridgeOptIns(storageDir, (message) => log.warn('bridge', message));
  // §4.5: off in every build that ships. Off, Open Remote Bridge is the released road (`legacyBridgeOpen.ts`) and nothing is restored.
  const flowOn = host.bridgeFlow ?? BRIDGE_FLOW_ENABLED;
  const isOpen = (key: string): boolean => (flowOn ? bridgeSessions.has(key) : bridges.isOpen(key));
  /** The person's Close, or a check that found the bridge not up: no reconnect, and no restore after a reboot. With the switch off, the old road's stop. */
  const closeScoped = (accountId: string, serverId: string): Promise<boolean> => {
    if (!flowOn) {
      return Promise.resolve(bridges.stop(entityKey(accountId, serverId)));
    }
    removeOptIn(accountId, serverId);
    return bridgeSessions.close(entityKey(accountId, serverId));
  };
  // F-M7-8: the person's Close from any window (`bridgeCloseAnywhere.ts`). A Close takes the bridge's holds with its record (§4.7).
  const removeOptIn = (accountId: string, serverId: string): void => void [optIns.remove({ accountId, serverId }), host.bridgeHolds?.remove(entityKey(accountId, serverId))];
  const closeAnywhere = closeAnywhereOf({ flowOn, holdsHere: (key) => bridgeSessions.has(key), closeHere: closeScoped, removeOptIn, board: host.bridgeBoard });

  /**
   * Point a WSL shell at the relay, once, and turn the relay on.
   *
   * <p>The one part the extension cannot do for you. VS Code's environment collection is a single
   * namespace for every terminal of a window, and a Windows terminal needs the agent's named pipe
   * where a WSL one needs this relay's unix path; there is no per-shell scope. A Windows variable
   * does not even reach the distribution unless it is named in `WSLENV`. So the export belongs in
   * the shell's own rc, and this offers to put it there rather than shipping a mechanism that
   * half-works.</p>
   */
  /**
   * The install command for a machine this extension is NOT running on.
   *
   * <p>The two buttons above it install here. This is for a colleague's laptop, a jump box, a
   * fresh container — anywhere a person has a terminal and no VS Code. The script resolves the
   * newest release itself and verifies the checksum, so what gets pasted stays correct after this
   * extension has moved on: see `installCommand.ts`.</p>
   */
  // A window with entries open to agents must be FINDABLE by one. The listener used to open on
  // the first `share()`, which is a door nobody uses when the agent arrives over MCP: it starts
  // `creds-mcp` itself and looks for the announcement this listener writes. So a reload left the
  // switches on, the vault unlocked, and every agent told no window answered.
  // The folder verbs, which the server has no way to build for itself: they reach storage, and
  // it deliberately knows nothing about a vault.
  agentServer.setFolderHooks(folderHooks(storage, mutated));

  void openAgentDoorIfAsked(agentServer, storage);

  register('credSshManager.copyInstallCommand', () => copyInstallScript());

  async function copyInstallScript(): Promise<void> {
    const target = await vscode.window.showQuickPick(
      [
        { label: 'creds', description: 'the terminal CLI' },
        { label: 'creds-mcp', description: 'the MCP server' },
      ],
      { placeHolder: 'Which binary should the command install?' },
    );
    if (target === undefined) {
      return;
    }
    const machine = await vscode.window.showQuickPick(MACHINES, {
      placeHolder: 'Which machine will run it?',
    });
    if (machine === undefined) {
      return;
    }
    await vscode.env.clipboard.writeText(
      installScript(target.label as InstallTarget, machine.machine),
    );
    void vscode.window.showInformationMessage(
      `Copied a ${machine.description.startsWith('bash') ? 'bash' : 'PowerShell'} command for ` +
        `${target.label} on ${machine.label}. It finds the newest release itself and checks the ` +
        'download before installing.',
    );
  }

  /**
   * Give an entry a name a terminal can use — or take it away again.
   *
   * <p>The name is all that is stored. It is not a credential and confers nothing: the first
   * `creds` call under it still raises the same consent modal as a pasted token would, and the
   * grant it mints still dies with this window.</p>
   */
  /**
   * Hold an `ssh -R` open to this host so `creds` works there.
   *
   * <p>The direction is the whole feature: VS Code's own forwarding shows a LOCAL client a
   * REMOTE service, and this needs the opposite — the remote host reaching the broker on THIS
   * machine. Nothing is copied over: no key, no password, no vault. The remote gets a socket
   * that speaks to a broker here, the consent modal appears here, and only the output of an
   * action travels back.</p>
   *
   * <p>The grant is minted first because it is what starts the broker and names its port, and
   * because the person needs a token on the far side anyway — so one action produces both
   * halves of what makes the remote useful.</p>
   */
  /**
   * Look at what the forwarded socket's permissions actually are.
   *
   * <p>They are the boundary on that host and this end cannot set them: for a `-R` forward the
   * socket is created by sshd, so the SERVER's `StreamLocalBindMask` decides. Measured on a real
   * host — a client asking for mode 0000 still got `srw-------`, because the client's copy of
   * that option is ignored for a remote forward. So the honest thing is to observe and say when
   * it is wrong, rather than ship a flag that reads like a guarantee.</p>
   *
   * <p>Best-effort and never fatal: a host without `stat`, or one that has not finished binding
   * yet, simply produces no claim either way. Silence here means "not observed", never "safe".</p>
   */
  /**
   * Remove this user's dead bridge sockets on the remote host.
   *
   * <p>Best-effort and quiet: litter is a tidiness problem, and a host where the sweep cannot
   * run is a host with some extra inert files, not a broken bridge. The command itself refuses
   * to do anything when `ss` is missing — without it the liveness test would answer "nobody
   * listening" for every socket and the sweep would delete every live bridge on the machine.</p>
   */
  async function sweepDeadSockets(
    entity: EntityMetadata,
    keyPath: string | undefined,
    knownHostsFile: ReadyCall['knownHostsFile'],
    user: string,
    auth: SshExecAuth = 'key',
    sweepEnv: NodeJS.ProcessEnv = process.env,
  ): Promise<void> {
    const argv = buildSshExecArgv(entity, keyPath, sweepCommand(user), auth, { knownHostsFile });
    if (argv === undefined) {
      return;
    }
    try {
      await runSshExec(argv, { env: sweepEnv, timeoutMs: 15_000, signal: agentServer.signal });
    } catch (error) {
      log.info('bridge', `socket sweep did not run: ${describeError(error)}`);
    }
  }

  async function verifyBridgeSocket(
    accountId: string,
    entity: EntityMetadata,
    remote: { path: string },
    /** Closes the bridge: a check that finds it not up ends it, so it does not reconnect into the same refusal (S2). */
    closeIt: () => Promise<unknown>,
  ): Promise<void> {
    try {
      if (storageDir === undefined) {
        return;
      }
      await withWrittenKey(await resolveExecAuth(storage, accountId, entity, storageDir), personPinWriter(storageDir, entity), async (credential) => {
        if (!credential.ok) {
          log.info('bridge', `socket check did not run: ${credential.message}`);
          return;
        }
        const keyPath = credential.keyPath;
        const argv = buildSshExecArgv(entity, keyPath, modeCheckCommand(remote), credential.auth, { knownHostsFile: credential.knownHostsFile });
        if (argv === undefined) {
          return;
        }
        // sshd does not unlink a `-R` socket when its session ends — measured on a real host —
        // and nothing else does, so every dropped bridge leaves one behind. Swept here, AFTER the
        // new one is up: it is then live, and the sweep keeps anything still being listened on,
        // which is what stops it removing another window's working bridge.
        await sweepDeadSockets(entity, keyPath, credential.knownHostsFile, entity.user ?? '', credential.auth, credential.env);
        // A moment for sshd to bind before asking about the file.
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const outcome = await runSshExec(argv, {
          env: credential.env,
          timeoutMs: 15_000,
          signal: agentServer.signal,
        });
        const told = hostKeyTold(credential.knownHostsFile, outcome.stderr, entity.name, outcome.exitCode);
        if (told !== undefined) {
          // The ssh of the bridge has no stdio, so this check is the one place that can say what the host key check of the bridge came to (G1, P3).
          log.info('bridge', told.bridge);
          void vscode.window.showErrorMessage(told.bridge);
          if (told.refused) {
            await closeIt(); // this host refused the saved key: reconnecting would meet the same refusal (S2)
          }
          return;
        }
        const probe = interpretSocketProbe(outcome.stdout ?? '');
        if (probe.kind === 'missing') {
          // The bridge is NOT up. This used to share a branch with "no stat on this host" and go
          // to an info log, so a dead bridge was announced as open and the only record of the
          // failure was a line in a file nobody had a reason to open.
          const text = describeMissingSocket(remote, entity.name ?? 'this entry');
          log.info('bridge', text);
          void vscode.window.showErrorMessage(text);
          await closeIt();
          return;
        }
        if (probe.kind === 'unreadable') {
          log.info('bridge', `${remote.path} is there, but its mode could not be read on that host`);
          return;
        }
        const mode = probe.mode;
        if (!isOwnerOnlyMode(mode)) {
          log.warn('bridge', `${remote.path} is mode ${mode}, not 600`);
          void vscode.window.showWarningMessage(describeWideSocket(mode, remote));
        }
      });
    } catch (error) {
      log.info('bridge', `socket check did not complete: ${describeError(error)}`);
    }
  }

  /**
   * Install `creds` on the host this entity points at.
   *
   * <p>The bridge asks a person to run `creds` on a machine that may never have had it, and the
   * honest answer to "how does it get there" used to be: build it and copy it yourself. This is
   * the same SSH connection the entity already describes, used twice — once to ask what the host
   * is, once to run the published installer on it.</p>
   *
   * <p>It goes through `resolveExecAuth` like every other non-interactive `ssh` here, so it works
   * for a password entity and not only a key one — the distinction that made the bridge silently
   * unusable for exactly the hosts it was for.</p>
   */
  register('credSshManager.installRemoteCli', async (...args: unknown[]) => {
    const element = args[0] as { accountId?: string; node?: { id: string; name: string } };
    const accountId = element?.accountId;
    const node = element?.node;
    if (accountId === undefined || node === undefined || storageDir === undefined) {
      return;
    }
    const details = storage.getNode(accountId, node.id)?.details;
    if (details === undefined || (details.host ?? '') === '') {
      void vscode.window.showWarningMessage(`"${node.name}" has no host configured.`);
      return;
    }

    await withWrittenKey(await resolveExecAuth(storage, accountId, details, storageDir, clickOpener(storage, accountId, 'connect')), personPinWriter(storageDir, details), async (credential) => {
      if (credential.warning !== undefined) {
        void vscode.window.showWarningMessage(credential.warning);
      }
      if (!credential.ok) {
        void vscode.window.showErrorMessage(`Cannot reach "${node.name}": ${credential.message}`);
        return;
      }

      const facts = await runRemote(details, credential, probeCommand(), 20_000);
      const told = hostKeyTold(credential.knownHostsFile, facts.stderr, node.name, facts.exitCode);
      if (told !== undefined) {
        return void vscode.window.showErrorMessage(told.install);
      }
      if (facts.timedOut) {
        void vscode.window.showWarningMessage(
          `"${node.name}" did not answer within 20 seconds — the host may be unreachable.`,
        );
        return;
      }
      const blocker = blockerFor(interpretProbe(facts.stdout));
      if (blocker.length > 0) {
        void vscode.window.showWarningMessage(`Cannot install on "${node.name}": ${blocker}`);
        return;
      }

      // Asked BEFORE anything runs, and showing the command itself rather than a description of
      // it: this downloads a binary onto a machine that is not this one.
      const ask = confirmationFor(interpretProbe(facts.stdout), node.name);
      const answer = await vscode.window.showInformationMessage(
        ask.message,
        { modal: true, detail: ask.detail },
        ask.action,
      );
      if (answer !== ask.action) {
        return;
      }

      const outcome = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `CredsForDevs: installing creds on "${node.name}"…`,
          cancellable: false,
        },
        async () => {
          const run = await runRemote(details, credential, installCommand(), 180_000);
          return run.timedOut
            ? ({ kind: 'failed', reason: 'the install did not finish within three minutes.' } as const)
            : interpretInstall(run.stdout, run.stderr, run.exitCode);
        },
      );

      if (outcome.kind === 'installed') {
        void vscode.window.showInformationMessage(
          `\`creds\` is installed on "${node.name}" at ${outcome.path}.`,
        );
        return;
      }
      void vscode.window.showErrorMessage(`Could not install on "${node.name}": ${outcome.reason}`);
    });
  });

  /** One non-interactive `ssh` with a resolved credential — the shape every caller here needs. */
  async function runRemote(
    entity: EntityMetadata,
    credential: ReadyCall,
    command: string,
    timeoutMs: number,
  ): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
    const argv = buildSshExecArgv(entity, credential.keyPath, command, credential.auth, { knownHostsFile: credential.knownHostsFile });
    if (argv === undefined) {
      return { stdout: '', stderr: 'its host is not a shape ssh can be given safely.', exitCode: -1, timedOut: false };
    }
    try {
      const run = await runSshExec(argv, { env: credential.env, timeoutMs, signal: agentServer.signal });
      // A timeout stays its OWN fact rather than folding into a non-zero exit: "the host did
      // not answer in time" and "the command failed" need different words to a person.
      return { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode ?? -1, timedOut: run.timedOut };
    } catch (error) {
      return { stdout: '', stderr: describeError(error), exitCode: -1, timedOut: false };
    }
  }

  /**
   * Close the bridge this entry has open.
   *
   * <p>Its own command rather than a second meaning for *Open Remote Bridge…*, because a menu
   * item that toggles silently is one a person cannot read: the title stayed "Open" while a
   * bridge ran, so somebody looking for "close" found nothing and had to click "open" on an
   * open bridge to reach the choice hidden behind it. The row now carries `:bridged` or
   * `:nobridge` and exactly one of the two items is offered.</p>
   *
   * <p>No confirmation: the title says what it does, and a bridge costs one click to reopen.</p>
   */
  register('credSshManager.closeRemoteBridge', async (...args: unknown[]) => {
    const element = args[0] as { accountId?: string; node?: { id: string; name: string } };
    const accountId = element?.accountId;
    const node = element?.node;
    if (accountId === undefined || node === undefined) {
      return;
    }
    const outcome = await closeAnywhere(accountId, node.id);
    provider.refresh();
    tellCloseOutcome(node.name, outcome);
  });

  register('credSshManager.openRemoteBridge', async (...args: unknown[]) => {
    const element = args[0] as { accountId?: string; node?: { id: string; name: string } };
    const accountId = element?.accountId;
    const node = element?.node;
    if (accountId === undefined || node === undefined) {
      return;
    }
    const key = entityKey(accountId, node.id);

    if (isOpen(key)) {
      const answer = await vscode.window.showQuickPick(['Keep it open', 'Close the bridge'], {
        title: `"${node.name}" is bridged at ${(flowOn ? bridgeSessions.remotePathFor(key) : bridges.remotePathFor(key)) ?? 'a path it is reconnecting to'}`,
      });
      if (answer === 'Close the bridge') {
        await closeScoped(accountId, node.id);
        provider.refresh();
        void vscode.window.showInformationMessage(`The bridge to "${node.name}" is closed.`);
      }
      return;
    }

    const details = storage.getNode(accountId, node.id)?.details;
    if (details === undefined || (details.host ?? '') === '') {
      void vscode.window.showWarningMessage(
        `"${node.name}" has no host configured — there is nothing to bridge to.`,
      );
      return;
    }

    if (!flowOn) {
      // §4.5: the released road (it forwards to the main broker port; cause D5) until E4.1 turns the switch on. The check closes nothing, as before.
      await openLegacyBridge(scopedHost, accountId, node, details, (remote) => void verifyBridgeSocket(accountId, details, remote, () => Promise.resolve()));
      return;
    }
    // The scoped bridge (change 11.1, S1): a listener of this bridge's own behind E1's wall, the scope the person picks, and a note on
    // the server so `creds` and `creds-mcp` find it with nothing pasted. The old road forwarded to the main broker port with a pasted
    // token, which handed the server the whole broker (cause D5); it stays only behind the switch.
    vaultKeys.noteUserActivity(); // Open is a person's act here: a lock's hold no longer stands in this window, so its beat keeps it (§4.7)
    const opened = await openScopedBridge(scopedHost, accountId, node, details);
    if (opened !== undefined) {
      optIns.add({ accountId, serverId: node.id });
      // The socket's permissions are the boundary on that host and sshd sets them, not us: look instead of assuming.
      void verifyBridgeSocket(accountId, details, { path: opened.remotePath }, () => closeScoped(accountId, node.id));
    }
  });

  /**
   * Take back every twelve-hour consent window this machine has open (#95).
   *
   * <p>Changing an entry's policy takes effect on the next call — it is read fresh every time — but
   * it does not undo a window somebody already opened by clicking Allow. This is what does, and it
   * is machine-wide because the record is: the stamps never sync, so there is nothing per-entry to
   * revoke anywhere else.</p>
   *
   * <p>Asked first, because it is not recoverable and the cost is a dialog per entry afterwards.
   * AWAITED before anything is claimed: `forgetAll` writes a tombstone and then clears, and a
   * message shown before those land would tell somebody the windows are gone while they are still
   * in flight. A failed write says so instead — silence would be the worst of the three.</p>
   */
  register('credSshManager.forgetAgentConsents', async () => {
    const answer = await vscode.window.showWarningMessage(
      'Forget every agent consent remembered on this machine?',
      { modal: true, detail: 'Entries set to "ask once every 12 hours" will ask again on their next use. Entries set to "never ask" are unaffected — that is a setting, not a remembered answer.' },
      'Forget them',
    );
    if (answer !== 'Forget them') {
      return;
    }
    try {
      await consentStampsFor(state).forgetAll(Date.now());
      void vscode.window.showInformationMessage('Agent consents on this machine have been forgotten.');
    } catch (error) {
      void vscode.window.showErrorMessage(`Could not forget agent consents: ${describeError(error)}`);
    }
  });

  register('credSshManager.enableCliAccess', async (...args: unknown[]) => {
    const element = args[0] as { accountId?: string; node?: { id: string; name: string } };
    const accountId = element?.accountId;
    const node = element?.node;
    if (accountId === undefined || node === undefined) {
      return;
    }

    const existing = aliasFor(aliasMap(), accountId, node.id);
    if (existing !== undefined) {
      const answer = await vscode.window.showQuickPick(['Keep it', `Remove "${existing}"`], {
        title: `"${node.name}" is available to the CLI as "${existing}"`,
      });
      if (answer?.startsWith('Remove') === true) {
        await setAliasMap(withoutAlias(aliasMap(), existing));
        void vscode.window.showInformationMessage(`"${existing}" is no longer available to the CLI.`);
      }
      return;
    }

    // The verb is the CLI row's own rule (`cliCommandFor`), in the box AND in the message after it: a Terminal entry runs as `creds run`, not `creds ssh`.
    // A config entry's command carries no name (`creds config -`, the key on stdin), and `cliAliasNote` says what the name is for instead.
    const details = storage.getNode(accountId, node.id)?.details ?? { id: node.id, name: node.name, isSshEnabled: false };
    const name = await vscode.window.showInputBox({
      title: `Name for "${node.name}" in the terminal`,
      prompt: `Then: ${cliCommandFor(details, '<name>')}${cliAliasNote(details)}. The name is not a secret; every call still asks you to allow it.`,
      value: node.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40),
      validateInput: (value) => describeAliasProblem(value.trim()) ?? null,
    });
    if (name === undefined) {
      return;
    }

    await setAliasMap(withAlias(aliasMap(), name.trim(), { accountId, entityId: node.id, kind: resolveKind(details) }));
    void vscode.window.showInformationMessage(`"${node.name}" is now available in the terminal${cliAliasNote(details)} as: ${cliCommandFor(details, name.trim())}`);
  });

  register('credSshManager.connectSsh', async (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const element = asElement(target);
    if (element?.kind === 'node' && element.node.details) {
      await connectEntity(element.accountId, element.node.details, {
        storage,
        storageDir,
        agentServesKey: sshAgent.servesKeyFor(element.node),
        // Asked AGAIN for the retry: *Add Key to Agent* is one of the remedies a refusal offers, so
        // without this the second attempt reads the answer from before the remedy ran and refuses
        // for the very reason it has just fixed.
        refreshAgentServesKey: (): boolean => sshAgent.servesKeyFor(element.node),
        // Which window this was clicked in. In a WSL one the line would otherwise be composed for
        // Windows and posted into the distribution's shell — the defect this carries the fix for.
        // `target` rides along so *Add Key to Agent* acts on the row that was clicked.
        remote: remoteWindowDeps(wslRelay, remedyRunner(target)),
        // The one line a failed folder-colour write leaves; without it the failure would be silent (S3-D2).
        log, onMutated: mutated,
      });
    }
  });

  // Hand a coding agent the ABILITY to use this entity, never the credential.
  register('credSshManager.shareWithAgent', async (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const element = asElement(target);
    if (element?.kind !== 'node' || !element.node.details) {
      return;
    }
    const details = element.node.details;
    const kind = resolveKind(details);
    // Next to the RUNNING entry — out/ under tsc, dist/ in the packaged bundle — so the
    // snippet always names a CLI built the same way as the extension that minted the grant.
    const cliPath = path.join(__dirname, 'agentCli.js');

    // SSH keeps its own snippet: it is the only kind whose instructions name a target
    // (`user@host`), and the only one where the agent composes what runs.
    let snippet: string | undefined;
    if (kind === 'ssh') {
      const targetLabel = describeSshTarget(details);
      if (targetLabel === undefined) {
        void vscode.window.showWarningMessage(
          `"${element.node.name}" has no host configured — there is nothing an agent could connect to.`,
        );
        return;
      }
      snippet = buildAgentSnippet({
        entityName: element.node.name,
        target: targetLabel,
        token: await agentServer.share(element.accountId, details.id, element.node.name, 'ssh'),
        cliPath,
      });
    } else {
      const token = await agentServer.share(element.accountId, details.id, element.node.name, kind);
      snippet = buildKindSnippet(kind, { entityName: element.node.name, token, cliPath });
    }
    if (snippet === undefined) {
      void vscode.window.showWarningMessage(
        `"${element.node.name}" has nothing an agent could do with it. SSH keys are deliberately excluded — a key only means anything attached to a host.`,
      );
      return;
    }
    // The token is a bearer capability for as long as this window lives, so it
    // gets the same expiring clipboard every secret here does.
    await copySecret(vscode.env.clipboard, snippet);
    void vscode.window.showInformationMessage(
      copiedMessage(`Claude Code instructions for "${element.node.name}"`),
    );
  });

  /**
   * The row that actually HOLDS the key, which is not always the row that was clicked.
   *
   * <p>An SSH connection usually points at the key it uses rather than carrying one, through
   * `sshKeyEntityId` — the same reference `sshCredential.ts` follows. Shared by add and remove
   * because a pair of operations that disagree about which row they mean is worse than either being
   * wrong alone: remove was unloading the connection's id, which the agent never held, and clearing
   * the flag on the connection while the key row went on claiming to be served.</p>
   */
  const keyRowFor = (accountId: string, node: { id: string; details?: { sshKeyEntityId?: string } }):
    | ReturnType<typeof storage.getNode>
    | undefined => {
    const referenced = node.details?.sshKeyEntityId;
    return referenced === undefined
      ? (node as ReturnType<typeof storage.getNode>)
      : storage.getNode(accountId, referenced);
  };

  // The key row a click stands for — or nothing: the ONE prologue of Add, Remove and Ask for Every Use Again. A click
  // that is no node with details is ignored; a connection whose key entry is gone gets the same warning from all three.
  const keyRowOrWarn = (target: unknown): KeyRow | undefined => {
    const element = detailedNode(target);
    if (element === undefined) {
      return undefined;
    }
    const keyNode = keyRowFor(element.accountId, element.node);
    if (keyNode?.details === undefined) {
      void vscode.window.showWarningMessage(`"${element.node.name}" points at a key entry that is no longer in the vault.`);
      return undefined;
    }
    return { accountId: element.accountId, keyNode, details: keyNode.details };
  };

  // Serve this key through the extension's own SSH agent — the alternative to writing it out
  // as a file, and the only door to Git commit signing with a vault-held key.
  /**
   * Load a key into the agent — and ANSWER whether it worked.
   *
   * <p>Two things here were found by a person clicking the refusal button this extension now shows
   * when a WSL window has no key in the agent.</p>
   *
   * <p><b>It follows a reference.</b> The button hands over the row that was clicked, which is an
   * SSH CONNECTION — and a connection usually points at the key it uses rather than carrying one.
   * Loading the connection's own id then failed with <i>"proxy-toolbox" has no private key stored
   * in the vault</i>, which is true of the connection, false of the question, and doubly confusing
   * because the key was right there. It resolves `sshKeyEntityId` the same way `sshCredential.ts`
   * does, and the agent gets the KEY.</p>
   *
   * <p><b>It returns a boolean</b>, because a caller that retries after a remedy must know whether
   * the remedy happened. Reporting success regardless is what put a second identical dialog on the
   * screen the moment the first was dismissed.</p>
   */
  register('credSshManager.addKeyToAgent', async (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const row = keyRowOrWarn(target);
    if (row === undefined) {
      return false;
    }
    const { accountId, keyNode } = row;
    const result = await sshAgent.load(accountId, row.details, clickOpener(storage, accountId, 'load its key into the SSH agent'));
    if (!result.ok) {
      loadFailureWarnings(result.reason).forEach((text) => void vscode.window.showWarningMessage(text));
      return false;
    }
    await storage.updateDetailsFields(accountId, keyNode.id, { sshAgent: true });
    mutated();
    void vscode.window.showInformationMessage(
      `"${keyNode.name}" (${result.fingerprint}) is served by the agent. ${AGENT_SERVED_NOTE}` +
        (process.platform === 'win32'
          ? ' On Windows the built-in OpenSSH client reaches it; the ssh that ships with Git for Windows cannot.'
          : ''),
    );
    return true;
  });

  register('credSshManager.removeKeyFromAgent', async (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    // The SAME row `addKeyToAgent` acted on (`keyRowOrWarn`). A connection entry can borrow another entity's key
    // through `sshKeyEntityId`; unloading the connection's own id asked the agent for an id it never held and
    // cleared the flag on the connection while the key row kept claiming to be served.
    const row = keyRowOrWarn(target);
    if (row === undefined) {
      return;
    }
    const { accountId, keyNode } = row;
    sshAgent.unload(row.details.id);
    await storage.updateDetailsFields(accountId, keyNode.id, { sshAgent: undefined });
    mutated();
    void vscode.window.showInformationMessage(`"${keyNode.name}" is no longer served by the agent.`);
  });

  /**
   * *Ask for Every Use Again* (#197, E2.2): this key's SSH window ends; the key stays loaded and the next signature
   * asks — it never revokes (only *Remove from SSH Agent* does). The SAME row as add and remove (`keyRowOrWarn`): the
   * windows belong to the KEY a connection points at. No `mutated()`: the row repaints through `onWindowsChanged`.
   */
  register('credSshManager.askEveryUseAgain', (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const row = keyRowOrWarn(target);
    if (row === undefined) {
      return;
    }
    const had = sshAgent.endWindows(row.details.id);
    void vscode.window.showInformationMessage(askedAgainMessage(row.keyNode.name, had));
  });

  /**
   * The `git config` lines that make Git sign commits with this key.
   *
   * <p>Reads the public half out of the stored key rather than requiring the key to be loaded
   * first: a person asking how to configure signing has not necessarily loaded it yet, and
   * refusing at that point would be an obstacle with no reason behind it.</p>
   */
  register('credSshManager.copyGitSigningConfig', async (target) => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock
    const element = asElement(target);
    if (element?.kind !== 'node' || !element.node.details) {
      return;
    }
    const details = element.node.details;
    const publicLine = await signingPublicLine(storage, element.accountId, details, sshAgent.loadedKeys());
    if (publicLine === undefined) {
      return;
    }
    const config = gitSigningConfig(
      publicLine,
      process.platform,
      sshAgent.socketPath ?? '(add the key to the agent to start it)',
    );
    await copySecret(vscode.env.clipboard, gitSigningClipboardText(config));
    void vscode.window.showInformationMessage(
      copiedMessage(`Git signing config for "${element.node.name}"`),
    );
  });

  register('credSshManager.showMcpLog', () => showMcpLog(storageDir));

  register('credSshManager.installMcpServer', () => offerInstall(CREDS_MCP));

  // Plan §5.8 (E4.S2): the stale WSL MCP install check — the button beside this one, and a daily look at activation.
  registerWslMcpCheck(register, { storageDir, state }, (message) => log.warn('wsl-mcp', message));

  register('credSshManager.installCli', () => offerInstall(CREDS_CLI));

  // D8: the bridges opened and not Closed come back, now and at every unlock; with the switch off nothing comes back (§4.5).
  if (flowOn) {
    void restoreScopedBridges(scopedHost, optIns);
    host.onDidUnlock?.(() => void restoreScopedBridges(scopedHost, optIns));
  }
  return { closeAnywhere, closedByRequest: closedByRequestOf(removeOptIn) };
}

/** What *Ask for Every Use Again* tells the person: which of the two things is true of this key. */
function askedAgainMessage(name: string, hadWindow: boolean): string {
  return hadWindow
    ? `"${name}" asks for every use again — the key stays loaded.`
    : `"${name}" had no open window — every use already asks.`;
}

/**
 * Open the broker's listener when — and only when — something is open to agents.
 *
 * <p>Guarded rather than unconditional: this binds a loopback listener, and a person who has
 * opened nothing to an agent has not asked for one. `anyAgentAccess` asks about answers somebody
 * GAVE, so a folder deliberately set to nothing keeps the door shut.</p>
 *
 * <p>Never throws at the caller. A listener that could not bind is a degraded window, not a
 * broken one — everything except the agent surface still works, and the failure is already
 * written to the agent-access channel.</p>
 */
async function openAgentDoorIfAsked(
  agentServer: AgentCommandsHost['agentServer'],
  storage: AgentCommandsHost['storage'],
): Promise<void> {
  try {
    const opened = storage
      .getAccounts()
      .some((account) => anyAgentAccess(storage.getNodes(account.accountId)));
    if (opened) {
      await agentServer.ensureStarted();
    }
  } catch {
    // Reported by the server's own channel; a window must not fail to activate over this.
  }
}
