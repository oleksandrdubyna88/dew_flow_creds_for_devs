import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encryptJsonWrapped, readVaultWraps } from '../cryptoUtils';
import { KeyWrap, isKeyWrap, unwrapWithPin, unwrapWithPrf, wrapWithPin, wrapWithPrf } from '../keyWrap';
import type { KeyCommandsHost } from '../commands/keyCommands';
import { ACCOUNT, PIN, keysHolding } from './vaultKeysWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * Security keys and the recovery code on a vault that is sealed to an organisation server (#611), through the commands a person runs.
 * The crypto and `VaultKeys` are the real ones; the touch of the key is a fixed secret.
 */

const SEAL = { key: Buffer.alloc(32, 9), fingerprint: 'aaaabbbbccccdddd' };
const SECRET = Buffer.alloc(32, 5);
const master = Buffer.alloc(32, 7);
const pinWrap = wrapWithPin(master, ACCOUNT.accountId, PIN, 1, SEAL);
const oldKey = wrapWithPrf(master, 'old-key', Buffer.alloc(32, 3).toString('base64'), SECRET, 'Old', 1, undefined, SEAL);

interface Ran {
  readonly errors: string[];
  /** Every question, and every touch of the key that was asked for. */
  readonly asked: string[];
  /** The wraps of the vault that was written, or nothing. */
  readonly written: KeyWrap[] | undefined;
}

async function run(command: string, wraps: KeyWrap[], served: typeof SEAL | undefined): Promise<Ran> {
  const errors: string[] = [];
  const asked: string[] = [];
  let written: KeyWrap[] | undefined;
  const answer = <T>(what: string, value: T): Promise<T> => {
    asked.push(what);
    return Promise.resolve(value);
  };
  const vscode = {
    window: {
      showErrorMessage: (text: string): void => void errors.push(text),
      showInformationMessage: (): void => undefined,
      showWarningMessage: (text: string, _options: unknown, button: string) => answer(text, button),
      showInputBox: () => answer('name', 'New'),
      showQuickPick: (items: unknown[]) => answer('which key', items[0]),
    },
    commands: { executeCommand: () => Promise.resolve() },
  };
  const { registerKeyCommands } = loadWithVscode<typeof import('../commands/keyCommands')>('../commands/keyCommands', vscode, {
    './webauthnPrf': { registerSecurityKey: () => answer('touch', { credentialId: 'new-key', secret: SECRET }) },
    '../accountPick': { accountFromTargetOrPick: () => Promise.resolve(ACCOUNT) },
  });
  const { keys } = await keysHolding(PIN);
  keys.loginKeys = { resolve: () => Promise.resolve(served) };
  const raw = encryptJsonWrapped({ nodes: [] }, master.toString('base64'), wraps, ACCOUNT);
  await opened(keys, raw);
  const transport = {
    embedsShares: false,
    readVault: () => Promise.resolve(raw),
    writeVault: (_account: unknown, content: string): Promise<void> => {
      written = readVaultWraps(content).filter(isKeyWrap);
      return Promise.resolve();
    },
  };
  const handlers = new Map<string, (target?: unknown) => unknown>();
  const transports = { forAccount: () => transport };
  const refreshReadiness = (): Promise<unknown> => Promise.resolve(new Map());
  registerKeyCommands({
    keyHost: { transportFor: () => transport, vaultKeys: keys, notifyChange: () => undefined, refreshReadiness },
    log: { warn: () => undefined },
    refreshReadiness,
    register: (name: string, handler: (target?: unknown) => unknown) => void handlers.set(name, handler),
    storage: {},
    sync: { notifyChange: () => undefined },
    transports,
    vaultKeys: keys,
  } as unknown as KeyCommandsHost);
  await handlers.get(`credSshManager.${command}`)?.();
  return { errors, asked, written };
}

/** The vault is open in this window, as it is when the server answered earlier and does not answer now. */
async function opened(keys: Awaited<ReturnType<typeof keysHolding>>['keys'], raw: string): Promise<void> {
  const now = keys.loginKeys;
  keys.loginKeys = { resolve: () => Promise.resolve(SEAL) };
  assert.notEqual(await keys.unlock(ACCOUNT, raw, { interactive: false, ownVault: true }), undefined);
  keys.loginKeys = now;
}

test('a security key is added to a sealed vault, sealed like the rest of it', async () => {
  const { errors, written } = await run('addSecurityKey', [pinWrap], SEAL);

  assert.deepEqual(errors, []);
  const added = written?.find((w) => w.id === 'new-key');
  assert.ok(added !== undefined);
  assert.deepEqual(unwrapWithPrf(added, SECRET, SEAL), master);
  assert.throws(() => unwrapWithPrf(added, SECRET), /server/i);
});

test('without the key of the server, or with another one than the vault is sealed with, nobody is asked for a name or a touch, and nothing is written', async () => {
  for (const served of [undefined, { ...SEAL, fingerprint: 'another-key' }]) {
    const { errors, asked, written } = await run('addSecurityKey', [pinWrap], served);

    assert.deepEqual([asked, written], [[], undefined]);
    assert.match(errors.join(), /sealed to your organisation server, and the key of the server could not be read, or it has changed/);
  }
});

test('the last security key of a sealed vault can be removed, and the vault stays sealed', async () => {
  const { errors, written } = await run('removeSecurityKey', [pinWrap, oldKey], SEAL);

  assert.deepEqual(errors, []);
  assert.deepEqual(written?.map((w) => w.kind), ['pin']);
  const fresh = unwrapWithPin(written![0], ACCOUNT.accountId, PIN, SEAL);
  assert.notDeepEqual(fresh, master, 'the removed key opens no later version');
  assert.throws(() => unwrapWithPin(written![0], ACCOUNT.accountId, PIN), /server/i);

  const offline = await run('removeSecurityKey', [pinWrap, oldKey], undefined);
  assert.equal(offline.written, undefined);
  assert.match(offline.errors.join(), /could not be read, or it has changed.*Nothing was removed/);
});

test('a recovery code is refused on a sealed vault before any question, with the reason', async () => {
  const { errors, asked, written } = await run('setupRecoveryCode', [pinWrap], SEAL);

  assert.deepEqual([asked, written], [[], undefined]);
  assert.match(errors.join(), /sealed to your organisation server, so it cannot have a printed recovery code/);
});
