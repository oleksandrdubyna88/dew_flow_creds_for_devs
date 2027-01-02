/* eslint-disable complexity, max-lines-per-function -- command registrations moved verbatim out of extension.ts
   (roadmap A1 stage 2, 2026-08-28): one function that registers a family of closures, each the size it
   was. The ceilings are a boundary for NEW code here; a handler meets them when it is next touched. */
import { CorpPolicyState } from '../corpPolicy';
import { type Exit, refuseExit } from '../corpExits';
import type { StoredAccount } from '../types';
import { BackupScheduler } from '../backupScheduler';
import { snapshotSaid } from '../snapshotSaid';
import { GoogleAuthProvider } from '../googleAuthProvider';
import { SyncReadiness } from '../syncReadiness';
import { SharingManager } from '../sharingManager';
import { StorageManager } from '../storageManager';
import { SyncManager } from '../syncManager';
import { TransportFactory } from '../transportFactory';
import { VaultKeys } from '../vaultKeys';
import * as vscode from 'vscode';
import { AuthProvider } from '../types';
import { signIn } from '../authManager';
import { probeRemote } from '../installFlow';
import { AuthError } from '../authManager';
import { asElement } from '../commandTargets';
import { backupPathFor } from '../backupPaths';
import { nasPathFor } from '../nasPaths';
import { isServerLocation } from '../vaultTransport';
import { setAccountBackupPath } from '../backupPaths';
import { backupIntervalHoursFor } from '../backupPaths';
import { INTERVAL_CHOICES } from '../backupSchedule';
import { describeInterval } from '../backupSchedule';
import { setAccountBackupInterval } from '../backupPaths';
import { setAccountNasPath } from '../nasPaths';
import { describeError } from '../describeError';
import { parseGitRemote } from '../gitRemote';
import { changeSyncLocation } from '../syncLocationChange';
import { probeVaultServer } from '../vaultServerProbe';
import { NAG_EVERY_MS, NAG_FIRST_MS, NAG_SET, nagText, unsyncedEmails } from '../syncLocationNag';
import { serverLink } from '../vaultServerFetch';
export interface AccountCommandsHost {
  readonly backups: BackupScheduler;
  /** This window's view of who each account is to its server; absent for a personal deployment. */
  readonly corpPolicyOf?: (accountId: string) => CorpPolicyState | undefined;
  readonly googleAuth: GoogleAuthProvider;
  readonly mutated: () => void;
  readonly refreshReadiness: () => Promise<Map<string, SyncReadiness>>;
  readonly register: (command: string, handler: (...args: unknown[]) => unknown) => void;
  readonly reportTeamRefusals: () => void;
  readonly runBackup: () => Promise<unknown>;
  readonly runRestore: () => Promise<unknown>;
  readonly sharing: SharingManager;
  readonly storage: StorageManager;
  readonly sync: SyncManager;
  readonly transports: TransportFactory;
  readonly vaultKeys: VaultKeys;
}

export function registerAccountCommands(host: AccountCommandsHost): void {
  const { backups, corpPolicyOf, googleAuth, mutated, refreshReadiness, register, reportTeamRefusals, runBackup, runRestore, sharing, storage, sync, transports, vaultKeys } = host;
  startSyncLocationNag(storage);
  /** Says why the policy of this account forbids the exit; true when it does. Asked before a dialog opens and again before the act: the role may change meanwhile. */
  const forbidden = (account: StoredAccount, exit: Exit): boolean => {
    const refusal = refuseExit(corpPolicyOf?.(account.accountId), exit);
    if (refusal !== '') {
      void vscode.window.showWarningMessage(refusal);
    }
    return refusal !== '';
  };

  register('credSshManager.syncNow', async () => {
    vaultKeys.noteUserActivity(); // the user is here: postpone auto-lock

    // Say what WILL happen before doing it. Pressing Sync and getting silence, because
    // two of three accounts were never set up, is the complaint this answers — the
    // per-account state was knowable all along and simply never shown.
    const readiness = await refreshReadiness();
    const accounts = storage.getAccounts();
    const blocked = accounts.filter((a) => readiness.get(a.accountId)?.ready !== true);

    if (accounts.length === 0) {
      void vscode.window.showInformationMessage('No accounts yet — add one first.');
      return;
    }

    if (blocked.length === accounts.length) {
      // Nothing can sync. Offer the fix for the FIRST one rather than a list nobody can
      // act on from a notification.
      const first = readiness.get(blocked[0].accountId);
      const choice = await vscode.window.showWarningMessage(
        `Nothing can sync yet. ${blocked[0].email}: ${first?.reason ?? ''}` +
          (blocked.length > 1 ? `  (and ${blocked.length - 1} more)` : ''),
        ...(first?.fixLabel !== undefined ? [first.fixLabel] : []),
      );
      if (choice !== undefined && first?.fixCommand !== undefined) {
        await vscode.commands.executeCommand(first.fixCommand, { kind: 'account', account: blocked[0] });
      }
      return;
    }

    await sync.syncNow();
    await refreshReadiness();
    // The team is rescanned as part of that; if the server refused, say so here
    // rather than leaving an empty list to be read as "nobody has joined yet".
    reportTeamRefusals();

    if (blocked.length > 0) {
      // Synced what it could, and named what it could not — rather than reporting
      // success and quietly leaving accounts behind.
      const detail = blocked
        .map((a) => `• ${a.email} — ${readiness.get(a.accountId)?.reason ?? 'not ready'}`)
        .join('\n');
      void vscode.window.showWarningMessage(
        `Synced ${accounts.length - blocked.length} of ${accounts.length} accounts.`,
        { modal: false, detail } as vscode.MessageOptions,
        'Show details',
      ).then(async (choice) => {
        if (choice === 'Show details') {
          const document = await vscode.workspace.openTextDocument({
            content: `Not synced:

${detail}
`,
          });
          await vscode.window.showTextDocument(document, { preview: true });
        }
      });
    }
  });

  register('credSshManager.setSyncPin', (target) => sync.setPin(accountOf(target)));

  register('credSshManager.addAccount', async () => {
    const picked = await vscode.window.showQuickPick(
      [
        { label: '$(azure) Microsoft', provider: 'microsoft' as AuthProvider },
        { label: '$(globe) Google', provider: 'google' as AuthProvider },
      ],
      { placeHolder: 'Sign in with…' },
    );
    if (picked === undefined) {
      return;
    }
    try {
      const account = await signIn(picked.provider);
      const isNewAccount = storage.getAccount(account.accountId) === undefined;
      await storage.upsertAccount(account);
      mutated();
      void vscode.window.showInformationMessage(`Added account profile ${account.email}.`);
      if (isNewAccount) {
        // Pull any existing remote vault first (quietly), so a returning user's
        // data lands before we decide whether to create the default folders.
        try {
          await sync.pullAccount(account.accountId);
        } catch {
          // Best-effort: a brand-new user usually has no sync location yet.
        }
        // Seed the default folder set only into a still-empty, never-seeded account
        // that we can SEE has nothing waiting for it remotely. The existence of a vault
        // file is enough to refuse — whether we can decrypt it yet is a different
        // question, and on a fresh machine the answer is usually "not until the PIN is
        // set". Seeding on that ignorance is what produced two of every folder.
        if (await storage.seedDefaultFolders(account.accountId, await probeRemote(account, transports))) {
          mutated();
        }
      }
    } catch (error) {
      const message = error instanceof AuthError ? error.message : String(error);
      void vscode.window.showErrorMessage(message);
    }
  });

  register('credSshManager.resetGoogleOAuth', async () => {
    const confirmed = await vscode.window.showWarningMessage(
      'Forget the stored Google client secret and all Google sign-in sessions?',
      { modal: true },
      'Reset',
    );
    if (confirmed !== 'Reset') {
      return;
    }
    await googleAuth.reset();
    void vscode.window.showInformationMessage('Google OAuth state cleared.');
  });

  register('credSshManager.setBackupLocation', async (target) => {
    const element = asElement(target);
    if (element?.kind !== 'account' || forbidden(element.account, 'backup')) {
      return;
    }
    const current = backupPathFor(element.account);
    const syncLocation = nasPathFor(element.account);
    const picked = await vscode.window.showOpenDialog({
      title: `Snapshot folder for ${element.account.email}`,
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: 'Keep snapshots here',
      defaultUri: current !== undefined ? vscode.Uri.file(current) : undefined,
    });
    const folder = picked?.[0]?.fsPath;
    if (folder === undefined) {
      return;
    }

    // Snapshots exist to survive the sync location. Putting both on one disk means one
    // ransomware run, one dying drive or one bad merge takes the vault and its history
    // together — which is the failure the snapshots were for.
    if (syncLocation !== undefined && !isServerLocation(syncLocation)) {
      const trim = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
      const child = trim(folder);
      const parent = trim(syncLocation);
      const sameDisk =
        child === parent ||
        child.startsWith(parent + '/') ||
        child.startsWith(parent + '\\');
      if (sameDisk) {
        const proceed = await vscode.window.showWarningMessage(
          'That is inside the sync location. A snapshot is meant to survive whatever happens to the live vault — on the same disk it will not.',
          { modal: true },
          'Use it anyway',
        );
        if (proceed !== 'Use it anyway') {
          return;
        }
      }
    }

    if (forbidden(element.account, 'backup')) {
      return;
    }
    await setAccountBackupPath(element.account.email, folder);
    void vscode.window.showInformationMessage(
      `${element.account.email}: snapshots will be written to ${folder}.`,
    );
    void backups.runDue(true);
  });

  register('credSshManager.setBackupSchedule', async (target) => {
    const element = asElement(target);
    if (element?.kind !== 'account' || forbidden(element.account, 'backup')) {
      return;
    }
    const current = backupIntervalHoursFor(element.account);
    const items: (vscode.QuickPickItem & { hours?: number; custom?: boolean })[] = [
      ...INTERVAL_CHOICES.map((c) => ({
        label: c.label,
        detail: c.detail,
        description: c.hours === current ? '$(check) current' : undefined,
        hours: c.hours,
      })),
      { label: 'Custom…', detail: 'Any number of hours', custom: true },
    ];
    const picked = await vscode.window.showQuickPick(items, {
      title: `How often to snapshot ${element.account.email}`,
      placeHolder: `Currently: ${describeInterval(current)}`,
      ignoreFocusOut: true,
    });
    if (picked === undefined) {
      return;
    }

    let hours = picked.hours;
    if (picked.custom === true) {
      const entered = await vscode.window.showInputBox({
        title: 'Snapshot interval',
        prompt: 'Hours between snapshots. 0 switches them off.',
        value: String(current),
        ignoreFocusOut: true,
        validateInput: (v) => {
          const n = Number(v);
          return Number.isFinite(n) && n >= 0 && Number.isInteger(n)
            ? undefined
            : 'A whole number of hours, 0 or more.';
        },
      });
      if (entered === undefined) {
        return;
      }
      hours = Number(entered);
    }
    if (hours === undefined) {
      return;
    }

    // No reschedule() call: the scheduler's own configuration listener restarts it.
    if (forbidden(element.account, 'backup')) {
      return;
    }
    await setAccountBackupInterval(element.account.email, hours);
    const where = backupPathFor(element.account);
    void vscode.window.showInformationMessage(
      hours <= 0
        ? `${element.account.email}: snapshots switched off. The sync location is unaffected.`
        : where === undefined
          ? `${element.account.email}: ${describeInterval(hours).toLowerCase()} — but no snapshot folder is set yet. Use "Set Backup Location…".`
          : `${element.account.email}: ${describeInterval(hours).toLowerCase()} snapshots into ${where}.`,
    );
  });

  register('credSshManager.backupNow', async () => {
    const { done, text } = snapshotSaid(
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Taking vault snapshots…' }, () => backups.takeNow()),
    );
    void (done ? vscode.window.showInformationMessage(text) : vscode.window.showWarningMessage(text));
  });

  register('credSshManager.setAccountNasPath', async (target) => {
    const element = asElement(target);
    if (element?.kind !== 'account' || forbidden(element.account, 'move')) {
      return;
    }
    const current = nasPathFor(element.account);
    const how = await vscode.window.showQuickPick(
      [
        { label: '$(folder-opened) Folder…', mode: 'folder' as const },
        { label: '$(cloud) Vault server URL…', mode: 'server' as const },
      ],
      {
        title: `Sync location for ${element.account.email}`,
        placeHolder: current !== undefined ? `Current: ${current}` : 'Not configured yet',
      },
    );
    if (how === undefined) {
      return;
    }
    let location: string | undefined;
    if (how.mode === 'folder') {
      const picked = await vscode.window.showOpenDialog({
        title: `Sync folder for ${element.account.email}`,
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: 'Use this folder',
        defaultUri:
          current !== undefined && !isServerLocation(current)
            ? vscode.Uri.file(current)
            : undefined,
      });
      location = picked?.[0]?.fsPath;
    } else {
      const entered = await vscode.window.showInputBox({
        title: `Vault server for ${element.account.email}`,
        prompt: 'Base URL of the Cred Vault Server (https recommended)',
        value: current !== undefined && isServerLocation(current) ? current : 'https://',
        ignoreFocusOut: true,
        validateInput: (v) =>
          isServerLocation(v) ? undefined : 'Must start with http:// or https://',
      });
      location = entered?.trim().replace(/\/+$/, '');
      if (
        location !== undefined &&
        /^http:\/\//i.test(location) &&
        !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(location)
      ) {
        const proceed = await vscode.window.showWarningMessage(
          'This is a plain-HTTP URL. Your sign-in token and the encrypted vault would travel unencrypted. Use https:// unless a trusted proxy terminates TLS.',
          { modal: true },
          'Use it anyway',
        );
        if (proceed !== 'Use it anyway') {
          return;
        }
      }
      if (location !== undefined && location.length > 0 && !(await serverAccepted(location))) {
        return;
      }
    }
    if (location === undefined || location.length === 0) {
      return;
    }
    if (forbidden(element.account, 'move')) {
      return;
    }
    // A new place is another vault: its cached key is forgotten, or the next sync calls it tampered (2026-12-01).
    await changeSyncLocation(element.account, location, {
      current: () => nasPathFor(element.account),
      accountIdsOf: (email) =>
        storage.getAccounts().filter((one) => one.email.toLowerCase() === email.toLowerCase()).map((one) => one.accountId),
      save: setAccountNasPath,
      forgetKey: (accountId) => vaultKeys.clearCache(accountId),
    });
    void vscode.window.showInformationMessage(
      `${element.account.email} now syncs to ${location}.`,
    );
    sync.notifyChange();
    void sharing.reload();
  });

  register('credSshManager.removeAccount', async (target) => {
    const element = asElement(target);
    if (element?.kind !== 'account') {
      return;
    }
    // Not to a role that may not take the vault away: that vault, and what the server knows of the person, stay for the company.
    const stays = refuseExit(corpPolicyOf?.(element.account.accountId), 'move') !== '';
    const confirmed = await vscode.window.showWarningMessage(
      `Remove profile ${element.account.email} and delete its stored tree and passwords? This cannot be undone.`
        + (stays ? ' Its vault stays on the server of your company, as it was at the last sync: what was not synced since is lost.' : ''),
      { modal: true },
      'Remove',
    );
    if (confirmed !== 'Remove') {
      return;
    }
    // Offer to also wipe the encrypted vault (and inbox) at the sync location,
    // not just the local copy.
    const transport = stays ? undefined : transports.forAccount(element.account);
    if (transport !== undefined) {
      const wipe = await vscode.window.showWarningMessage(
        `Also delete ${element.account.email}'s encrypted vault from ${transport.location}? A computer that still has this account writes its own copy there again at its next sync, so remove the account there too.`,
        { modal: true },
        'Delete remote too',
        'Keep remote',
      );
      if (wipe === undefined || (wipe === 'Delete remote too' && forbidden(element.account, 'move'))) {
        return; // Esc, or a role that changed while the question was open — abort the whole removal
      }
      if (wipe === 'Delete remote too') {
        try {
          await transport.deleteVault(element.account);
        } catch (error) {
          void vscode.window.showWarningMessage(
            `Local profile removed, but the remote vault could not be deleted: ${describeError(error)}`,
          );
        }
      }
    }
    await storage.removeAccount(element.account.accountId);
    if (element.account.provider === 'google') {
      await googleAuth.removeSessionsForAccount(element.account.accountId);
    }
    mutated();
    void vscode.window.showInformationMessage(
      (element.account.provider === 'microsoft'
        ? `Removed profile ${element.account.email}. To also sign out of the Microsoft session, use the Accounts menu in the Activity Bar.`
        : `Signed out and removed profile ${element.account.email}.`) + (stays ? ' Its vault stays on the server of your company.' : ''),
    );
  });

  /**
   * The same ban as the export, on the route that writes vaults to a folder.
   *
   * <p>A backup takes no target: it writes what this window holds, so ONE account that may not be
   * exported is enough to refuse the whole run — writing the others and silently omitting that one
   * would produce a backup whose name says more than its contents. Checked as late as it can be,
   * immediately before the run, because a file already written is an export that has happened and
   * deleting it afterwards destroys somebody's backup over a race.</p>
   */
  const refuseBackup = (): string => {
    // EVERY refused account is named, not just the first: a person told about one, who removes it
    // and presses again only to be told about the next, learns the rule one refusal at a time.
    const refused = storage
      .getAccounts()
      .filter((account) => refuseExit(corpPolicyOf?.(account.accountId), 'backup') !== '');
    if (refused.length === 0) {
      return '';
    }
    return `This backup would write ${refused.map((a) => a.email).join(', ')} to disk, which their role `
      + 'on this server does not allow. Remove those accounts from this window, or ask an administrator '
      + 'to change the role.';
  };

  const gatedBackup = async (): Promise<unknown> => {
    const refusal = refuseBackup();
    if (refusal !== '') {
      void vscode.window.showWarningMessage(refusal);
      return undefined;
    }
    return runBackup();
  };

  register('credSshManager.backupToNas', gatedBackup);
  // The legacy alias, registered HERE rather than beside the others in `extension.ts` — where it was
  // wired straight to the ungated `runBackup`, which the code round found: a corporate developer
  // forbidden to export could still write the whole vault to disk through a command id from an older
  // release. A gate one command forgets is not a gate.
  register('extension.exportSecrets', gatedBackup);

  register('credSshManager.restoreBackup', runRestore);
}

/**
 * A vault server URL is saved only when its `/api/health` says it is one (`vaultServerProbe.ts`). A name with no
 * DNS record, a site that is not a vault server, or no answer is said in an error, and nothing is saved; a vault
 * server that reports a problem is saved only on the person's word. A git remote is not a vault server: not asked.
 */
async function serverAccepted(location: string): Promise<boolean> {
  if (parseGitRemote(location) !== undefined) {
    return true;
  }
  const answer = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Checking ${location}…` },
    () => probeVaultServer(location, (url, init) => serverLink.fetch(url, init)),
  );
  if (answer.kind === 'refused') {
    void vscode.window.showErrorMessage(answer.text);
    return false;
  }
  if (answer.kind === 'unhealthy') {
    return (await vscode.window.showWarningMessage(answer.text, { modal: true }, 'Use it anyway')) === 'Use it anyway';
  }
  return true;
}

let nagTimer: ReturnType<typeof setTimeout> | undefined;

/** Every 60 minutes (the first after one), in red, while an account has no sync location (`syncLocationNag.ts`). */
function startSyncLocationNag(storage: StorageManager): void {
  if (nagTimer !== undefined) {
    clearTimeout(nagTimer);
  }
  const tick = (): void => {
    nagTimer = setTimeout(tick, NAG_EVERY_MS);
    nagTimer.unref?.();
    void nagOnce(storage);
  };
  nagTimer = setTimeout(tick, NAG_FIRST_MS);
  nagTimer.unref?.();
}

async function nagOnce(storage: StorageManager): Promise<void> {
  const missing = storage.getAccounts().filter((account) => nasPathFor(account) === undefined);
  if (missing.length === 0) {
    return;
  }
  if ((await vscode.window.showErrorMessage(nagText(unsyncedEmails(missing, nasPathFor)), NAG_SET)) !== NAG_SET) {
    return;
  }
  // The account itself is carried, and the provider shown: one email can be two accounts (coai, 2026-12-01).
  const picked =
    missing.length === 1
      ? missing[0]
      : (
          await vscode.window.showQuickPick(
            missing.map((account) => ({ label: account.email, description: account.provider, account })),
            { title: NAG_SET },
          )
        )?.account;
  if (picked !== undefined) {
    await vscode.commands.executeCommand('credSshManager.setAccountNasPath', { kind: 'account', account: picked });
  }
}

/** The account of the row that was clicked; none from the Command Palette. */
function accountOf(target: unknown): StoredAccount | undefined {
  const element = asElement(target);
  return element?.kind === 'account' ? element.account : undefined;
}
