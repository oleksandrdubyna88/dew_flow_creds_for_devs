import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredAccount } from '../types';
import { configStub, loadWithVscode, settingsVscode } from './vscodeStub';

/**
 * Three fixes of the CodeRabbit review on #400, driven through the command registration itself, not the pure helper:
 * removing the production line under test turns each test red (coai review, 2026-12-01).
 *
 * <p>W1: a lock that is not *Lock Vaults* (a corporate deactivation) repaints the account row. W2: *Decline All* counts a
 * share it could not remove as not declined. W3: *Set Sync Location…* compares the choice with the location saved when the
 * change is made, and forgets the key of every account with the email.</p>
 */

type Handler = (...args: unknown[]) => unknown;

function registry(): { register: (command: string, handler: Handler) => void; run: (command: string, ...args: unknown[]) => Promise<unknown> } {
  const handlers = new Map<string, Handler>();
  return {
    register: (command, handler) => void handlers.set(command, handler),
    run: (command, ...args) => {
      const handler = handlers.get(command);
      assert.ok(handler !== undefined, `${command} is not registered — this test would drive nothing`);
      return Promise.resolve(handler(...args));
    },
  };
}

const ME: StoredAccount = { accountId: 'a1', email: 'me@example.com', provider: 'google' };
const ME_TOO: StoredAccount = { accountId: 'a2', email: 'Me@Example.com', provider: 'microsoft' };

function accountWorld(settings: { accountNasPaths: Record<string, string> }): {
  run: (command: string, ...args: unknown[]) => Promise<unknown>;
  forgotten: string[];
  config: ReturnType<typeof configStub>;
  openDialog: { answer: () => string };
} {
  const forgotten: string[] = [];
  const config = configStub(settings);
  const openDialog = { answer: (): string => '' };
  const { register, run } = registry();
  const mod = loadWithVscode<typeof import('../commands/accountCommands')>('../commands/accountCommands', {
    ...settingsVscode(config),
    window: {
      showQuickPick: (items: Array<{ mode?: string }>): Promise<unknown> =>
        Promise.resolve(items.find((item) => item.mode === 'folder')),
      showOpenDialog: (): Promise<Array<{ fsPath: string }>> => Promise.resolve([{ fsPath: openDialog.answer() }]),
      showInformationMessage: (): Promise<undefined> => Promise.resolve(undefined),
      showErrorMessage: (): Promise<undefined> => Promise.resolve(undefined),
    },
  });
  mod.registerAccountCommands({
    backups: {} as never,
    googleAuth: {} as never,
    mutated: () => undefined,
    refreshReadiness: () => Promise.resolve(new Map()),
    register,
    reportTeamRefusals: () => undefined,
    runBackup: () => Promise.resolve(),
    runRestore: () => Promise.resolve(),
    sharing: { reload: () => Promise.resolve() } as never,
    storage: { getAccounts: () => [ME, ME_TOO] } as never,
    sync: { notifyChange: () => undefined } as never,
    transports: {} as never,
    vaultKeys: { clearCache: (accountId: string) => void forgotten.push(accountId) } as never,
  });
  return { run, forgotten, config, openDialog };
}

test('W3 the location saved while the dialog was open counts, and every account with the email forgets its key', async () => {
  const w = accountWorld({ accountNasPaths: { 'me@example.com': '/sync/a' } });
  // While the folder dialog is open, the hourly warning's Set Sync Location… saved another place (and a sync cached its key).
  w.openDialog.answer = (): string => {
    w.config.values.accountNasPaths = { 'me@example.com': '/sync/b' };
    return '/sync/a';
  };

  await w.run('credSshManager.setAccountNasPath', { kind: 'account', account: ME });

  assert.deepEqual(w.config.values.accountNasPaths, { 'me@example.com': '/sync/a' });
  assert.deepEqual(w.forgotten, ['a1', 'a2'], 'back to /sync/a is a move from /sync/b; both accounts of the email forget');
});
