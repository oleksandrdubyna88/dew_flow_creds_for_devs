import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { restoreFromBackup } from '../../backupManager';
import { BlockedAccounts } from '../../blockedAccounts';
import { closeStorage, openStorage } from '../../sharedStateWiring';
import { stored } from '../../storedSecret';
import type { StoredAccount } from '../../types';
import { VaultKeys } from '../../vaultKeys';
import { lockPlace, wireSharedLock } from '../../vaultLockWiring';
import { fill, whole } from '../restoreValues';

/**
 * One window of `scripts/run-two-windows.cjs` (#464): a small extension that holds the REAL lock, its REAL wiring, the editor's REAL
 * `SecretStorage` and a REAL stamp file. The launcher starts several windows of one editor and tells each what to do through files. The
 * unit tests run the same classes over a storage that is as late as the measured one; what only an editor can answer is whether its own
 * storage and events carry a lock, an unlock and a key from one window to another, and through a restart.
 */
interface Order {
  readonly id: number;
  readonly op: 'unlock' | 'quiet' | 'lock' | 'state' | 'forgetPin' | 'hasPin' | 'quit' | 'saveEntry' | 'openRow' | 'names' | 'newPassword' | 'password' | 'fill' | 'copy' | 'restore' | 'whole';
}

const given = (name: string): string => process.env[name] ?? '';

/** The last copy of the shared state, as the product makes it when its window closes (#582). */
export const deactivate = closeStorage;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const orders = given('CREDS_TWO_WINDOWS');
  const window = path.basename(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '');
  const { account, pin, content } = JSON.parse(fs.readFileSync(path.join(orders, 'vault.json'), 'utf8')) as { account: StoredAccount; pin: string; content: string };
  const note = (line: string): void => fs.appendFileSync(path.join(orders, `${window}.log`), `${line}\n`);
  const log = { info: (_: string, line: string) => note(line), warn: (_: string, line: string) => note(line), error: (_: string, line: string) => note(line) };
  let asked = 0;
  // The person at the keyboard: `vscode` hands every extension an object of its own, so nobody else's box is answered.
  const errors: string[] = [];
  const carried = path.join(orders, 'carried.enc');
  Object.assign(vscode.window, {
    showInputBox: () => ((asked += 1), Promise.resolve(pin)),
    showOpenDialog: () => Promise.resolve([vscode.Uri.file(carried)]),
    showErrorMessage: (text: string) => Promise.resolve(void errors.push(text)),
  });
  // And the sign-in, which no runner can do: that a real one works after a reinstall is not shown here (#632).
  Object.assign(vscode.authentication, { getSession: () => Promise.resolve({ account: { id: account.accountId } }) });

  const storage = path.join(orders, 'storage');
  fs.mkdirSync(storage, { recursive: true });
  const keys = new VaultKeys(context.secrets, lockPlace(storage, log as never));
  const link = wireSharedLock({ secrets: context.secrets, vaultKeys: keys, blocked: new BlockedAccounts(context.secrets), storage: { getAccounts: () => [account], onDidChangeProfile: () => () => undefined }, log: log as never });
  context.subscriptions.push(link);

  const shared = await openStorage(context);
  const entry = (): Parameters<typeof shared.storage.addNode>[1] => ({ id: window, name: window, type: 'entity', parentId: null, details: { id: window, name: window, isSshEnabled: false } });

  const unlock = async (interactive: boolean): Promise<string> => {
    const key = await keys.unlock(account, content, { interactive, ownVault: true });
    return key?.version === 2 ? crypto.createHash('sha256').update(key.masterKey).digest('hex') : 'none';
  };
  const ops: Record<Order['op'], () => Promise<unknown>> = {
    unlock: () => unlock(true),
    quiet: () => unlock(false),
    lock: () => Promise.resolve(keys.lock()),
    state: () => Promise.resolve('told'),
    hasPin: async () => (await keys.storedPin(account)) !== undefined,
    forgetPin: () => Promise.resolve(context.secrets.delete(`credSshManager.syncPin.${account.accountId}`)),
    saveEntry: () => shared.storage.addNode(account.accountId, entry()),
    openRow: () => Promise.resolve(shared.context.globalState.update('credSshManager.expandedRows', { [window]: true })),
    newPassword: async () => {
      const value = crypto.randomUUID();
      await shared.storage.setPassword(account.accountId, 'A', stored(value));
      return value;
    },
    password: () => Promise.resolve(shared.storage.getPassword(account.accountId, 'A')),
    names: () => Promise.resolve(shared.storage.getNodes(account.accountId).map((node) => node.name).sort()),
    fill: () => fill(shared.storage, account.accountId),
    copy: async () => {
      const key = await keys.unlock(account, content, { interactive: true, ownVault: true });
      fs.writeFileSync(carried, await keys.encrypt(await shared.storage.exportBundle(account.accountId), key!, account, undefined));
    },
    restore: async () => (await restoreFromBackup(shared.storage, keys, () => undefined), errors),
    whole: () => whole(shared.storage, account.accountId),
    quit: () => Promise.resolve(void setTimeout(() => void vscode.commands.executeCommand('workbench.action.quit'), 50)),
  };
  const answer = (id: number, said: { value: unknown } | { error: string }): void => {
    const file = path.join(orders, `answer-${id}`);
    fs.writeFileSync(`${file}.part`, JSON.stringify({ ...said, locked: keys.isLocked(), asked }));
    fs.renameSync(`${file}.part`, file);
  };
  const take = (file: string): void => {
    const order = JSON.parse(fs.readFileSync(file, 'utf8')) as Order;
    fs.rmSync(file);
    void ops[order.op]().then((value) => answer(order.id, { value }), (error: unknown) => answer(order.id, { error: String(error) }));
  };
  const poll = setInterval(() => fs.readdirSync(orders).filter((name) => name.startsWith(`order-${window}-`) && !name.endsWith('.part')).forEach((name) => take(path.join(orders, name))), 20);
  context.subscriptions.push({ dispose: () => clearInterval(poll) });
  void link.started.then(() => fs.writeFileSync(path.join(orders, `started-${window}`), ''));
}
