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

function accountWorld(settings: { accountNasPaths: Record<string, string> }, mayExport = true): {
  run: (command: string, ...args: unknown[]) => Promise<unknown>;
  forgotten: string[];
  config: ReturnType<typeof configStub>;
  openDialog: { answer: () => string; press: (buttons: string[]) => string | undefined };
  /** Every warning and message shown, and what was done by the managers. */
  said: string[];
  done: string[];
  /** The role loses the right to export. */
  forbid: () => void;
  allow: () => void;
} {
  const forgotten: string[] = [];
  const config = configStub(settings);
  // The last button of each question: Remove, Keep remote.
  const openDialog = { answer: (): string => '', press: (buttons: string[]): string | undefined => buttons.at(-1) };
  const said: string[] = [];
  const done: string[] = [];
  const policy = { export: mayExport, share: 'project', moveOutOfProject: false };
  const { register, run } = registry();
  const mod = loadWithVscode<typeof import('../commands/accountCommands')>('../commands/accountCommands', {
    ...settingsVscode(config),
    window: {
      showQuickPick: (items: Array<{ mode?: string }>): Promise<unknown> =>
        Promise.resolve(items.find((item) => item.mode === 'folder')),
      showOpenDialog: (): Promise<Array<{ fsPath: string }>> => Promise.resolve([{ fsPath: openDialog.answer() }]),
      showInformationMessage: (text: string): Promise<undefined> => (said.push(text), Promise.resolve(undefined)),
      showWarningMessage: (text: string, _modal?: unknown, ...buttons: string[]): Promise<string | undefined> => (said.push(text), Promise.resolve(openDialog.press(buttons))),
      showErrorMessage: (): Promise<undefined> => Promise.resolve(undefined),
    },
  });
  mod.registerAccountCommands({
    backups: {} as never,
    corpPolicyOf: () => ({ corpMode: true, role: 'dev', policy }) as never,
    googleAuth: { removeSessionsForAccount: () => Promise.resolve() } as never,
    mutated: () => undefined,
    refreshReadiness: () => Promise.resolve(new Map()),
    register,
    reportTeamRefusals: () => undefined,
    runBackup: () => Promise.resolve(),
    runRestore: () => Promise.resolve(),
    sharing: { reload: () => Promise.resolve() } as never,
    storage: { getAccounts: () => [ME, ME_TOO], removeAccount: (id: string) => (done.push(`removed ${id}`), Promise.resolve()) } as never,
    sync: { notifyChange: () => undefined, setPin: (account?: StoredAccount) => void done.push(`pin of ${account?.accountId ?? 'whom?'}`) } as never,
    transports: { forAccount: () => ({ location: 'https://vault.example.com', deleteVault: () => void done.push('deleted remotely') }) } as never,
    vaultKeys: { clearCache: (accountId: string) => void forgotten.push(accountId) } as never,
  });
  return { run, forgotten, config, openDialog, said, done, forbid: () => void (policy.export = false), allow: () => void (policy.export = true) };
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

test('the row of a company account: a role that may not export gets no way out from its menu, another role does (#611)', async () => {
  const row = { kind: 'account', account: ME };
  const dev = accountWorld({ accountNasPaths: {} }, false);
  dev.openDialog.answer = (): string => '/elsewhere';
  for (const command of ['setAccountNasPath', 'setBackupLocation', 'setBackupSchedule']) {
    await dev.run(`credSshManager.${command}`, row);
    assert.match(dev.said.pop() ?? '', /not allowed for your role/, command);
  }
  assert.deepEqual(dev.config.values, { accountNasPaths: {} }, 'nothing is saved');
  await dev.run('credSshManager.removeAccount', row);
  assert.deepEqual([dev.done, dev.said.filter((text) => text.startsWith('Also delete'))], [['removed a1'], []], 'removed here, and the vault of the company is not offered for deletion');

  const member = accountWorld({ accountNasPaths: {} });
  member.openDialog.answer = (): string => '/elsewhere';
  await member.run('credSshManager.setAccountNasPath', row);
  assert.deepEqual(member.config.values.accountNasPaths, { 'me@example.com': '/elsewhere' });
  await member.run('credSshManager.removeAccount', row);
  assert.equal(member.said.filter((text) => text.startsWith('Also delete')).length, 1);
});

test('a role that loses the export while a question is open gets nothing saved and nothing deleted (#611)', async () => {
  const row = { kind: 'account', account: ME };
  const changed = accountWorld({ accountNasPaths: {} });
  changed.openDialog.answer = (): string => (changed.forbid(), '/elsewhere');
  for (const command of ['setAccountNasPath', 'setBackupLocation']) {
    changed.allow();
    await changed.run(`credSshManager.${command}`, row);
    assert.match(changed.said.pop() ?? '', /not allowed for your role/, command);
  }
  assert.deepEqual(changed.config.values, { accountNasPaths: {} }, 'the role that changed while the dialog was open counts');
  changed.allow();
  changed.openDialog.press = (buttons): string | undefined => (buttons.includes('Delete remote too') ? (changed.forbid(), 'Delete remote too') : buttons[0]);
  await changed.run('credSshManager.removeAccount', row);
  assert.deepEqual(changed.done, [], 'nothing is deleted, neither there nor here');
});

test('Set Sync PIN on a row is about that account; from the Command Palette it asks (#611)', async () => {
  const w = accountWorld({ accountNasPaths: {} });
  await w.run('credSshManager.setSyncPin', { kind: 'account', account: ME_TOO });
  await w.run('credSshManager.setSyncPin');
  assert.deepEqual(w.done, ['pin of a2', 'pin of whom?']);
});
