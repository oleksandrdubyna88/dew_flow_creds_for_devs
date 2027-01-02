import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigStub, configStub, loadWithVscode } from './vscodeStub';
import { EntityMetadata, StoredAccount } from '../types';
import { clickVscode, locked, memoryStorage, seedEntry, sinks } from './pinWorld';
import { serverLink } from '../vaultServerFetch';

/**
 * Which backend an account's vault is written through (audit A3).
 *
 * <p>Three transports now share one setting — a folder path, a Cred Vault Server URL, and a
 * git remote — so this class decides, from a string a person typed, where every secret goes.
 * Guessing wrong does not throw: it points an account at the wrong backend and syncs it
 * nowhere, quietly. It had no test.</p>
 *
 * <p>The routing rule is deliberately asymmetric and that is what is pinned here: git is asked
 * FIRST but only about shapes that can be nothing else, so `https://host/path` stays a server
 * URL rather than being guessed into a git remote.</p>
 */

type Factory = typeof import('../transportFactory');

const ACCOUNT: StoredAccount = { accountId: 'a1', email: 'me@corp.com', provider: 'google' };

function vscodeStub(config: ConfigStub): Record<string, unknown> {
  return {
    workspace: {
      getConfiguration: config.workspace.getConfiguration,
      // The factory subscribes so it can drop its cache when a location changes.
      onDidChangeConfiguration: (listener: (e: unknown) => void): unknown => {
        listeners.push(listener);
        return { dispose: (): void => undefined };
      },
    },
    ConfigurationTarget: { Global: 1 },
    Uri: { file: (p: string): { fsPath: string } => ({ fsPath: p }) },
    EventEmitter: class {
      event = (): void => undefined;
      fire(): void {}
    },
    window: { showWarningMessage: (): Promise<undefined> => Promise.resolve(undefined) },
  };
}

let listeners: ((e: unknown) => void)[] = [];

function build(settings: Record<string, unknown>, storageDir?: string): {
  factory: InstanceType<Factory['TransportFactory']>;
  fireConfigChange: () => void;
} {
  listeners = [];
  const config = configStub(settings);
  const mod = loadWithVscode<Factory>('../transportFactory', vscodeStub(config), { './vaultServerFetch': { serverLink } });
  const storage = { getAccounts: () => [ACCOUNT], getPrivateKey: () => Promise.resolve(undefined) };
  const factory = new mod.TransportFactory(storage as never, {} as never, storageDir);
  return {
    factory,
    fireConfigChange: () => {
      for (const l of listeners) {
        l({ affectsConfiguration: () => true });
      }
    },
  };
}

/** The transport's class name — what it IS, without reaching into its internals. */
const kindOf = (t: unknown): string => (t as object).constructor.name;

test('a Windows folder path is a folder, not a URL', () => {
  const { factory } = build({ nasBackupPath: 'Z:\\Backups\\vault' }, '/storage');

  assert.equal(kindOf(factory.forAccount(ACCOUNT)), 'FolderTransport');
});

test('an https URL is the SERVER, never guessed into a git remote', () => {
  // The asymmetry that matters: plenty of git remotes are https, so a greedy git rule would
  // take every server URL with it and sync the account nowhere without saying so.
  const { factory } = build({ nasBackupPath: 'https://vault.corp.com' }, '/storage');

  assert.equal(kindOf(factory.forAccount(ACCOUNT)), 'ServerTransport');
});

test('only shapes that can be nothing else are read as git', () => {
  for (const location of [
    'git@github.com:me/vault.git',
    'ssh://git@github.com/me/vault',
    'https://github.com/me/vault.git',
    'git+https://github.com/me/vault',
  ]) {
    const { factory } = build({ nasBackupPath: location }, '/storage');
    assert.equal(kindOf(factory.forAccount(ACCOUNT)), 'GitTransport', location);
  }
});

test('a per-account location beats the global one, so two accounts can use two backends', () => {
  const other: StoredAccount = { accountId: 'a2', email: 'work@corp.com', provider: 'microsoft' };
  const { factory } = build(
    {
      nasBackupPath: '/mnt/home-nas',
      accountNasPaths: { 'work@corp.com': 'https://vault.corp.com' },
    },
    '/storage',
  );

  assert.equal(kindOf(factory.forAccount(ACCOUNT)), 'FolderTransport');
  assert.equal(kindOf(factory.forAccount(other)), 'ServerTransport');
});

test('only the server an account syncs to says whether that account is active', async () => {
  const other: StoredAccount = { accountId: 'a2', email: 'work@corp.com', provider: 'google' };
  const { factory } = build({ nasBackupPath: 'https://vault.corp.com', accountNasPaths: { 'work@corp.com': 'https://other.corp.com' } }, '/storage');
  (factory as unknown as { tokenFor: () => Promise<string> }).tokenFor = () => Promise.resolve('token');
  const heard: string[] = [];
  factory.onStanding = (account) => void heard.push(account.accountId);
  const realFetch = serverLink.fetch;
  serverLink.fetch = () => Promise.resolve(new Response('no', { status: 200 })); // no list, so every account is tried
  try {
    await factory.forAccount(ACCOUNT)?.listTeam([other, ACCOUNT]).catch(() => undefined);
    await factory.forAccount(ACCOUNT)?.listTeam([ACCOUNT]).catch(() => undefined);
  } finally {
    serverLink.fetch = realFetch;
  }
  assert.deepEqual(heard.filter((id) => id === 'a2'), []);
  assert.ok(heard.includes('a1'));
});

// ---------------------------------------------------------------------------------------------
// Entry-PIN plan, D7: a git deploy key held by a PIN-protected entry. Sync is automatic — it has no
// window to ask in — and it wrote the envelope to disk as the key, which then could not authenticate.
// ---------------------------------------------------------------------------------------------

const REMOTE = 'git@github.com:me/vault.git';

async function deployKeyWorld(key: string, pinProtected: boolean): Promise<{ auth: () => Promise<unknown>; materialized: string[] }> {
  const config = configStub({ nasBackupPath: REMOTE, gitDeployKeys: { [REMOTE]: 'key1' } });
  const stub = { ...clickVscode([], sinks()), ...vscodeStub(config) };
  const storage = memoryStorage(stub);
  const details = { id: 'key1', name: 'vault deploy key', kind: 'sshkey', isSshEnabled: false, pinProtected } as EntityMetadata;
  await seedEntry(storage, details, { 'private key': key });
  const materialized: string[] = [];
  const mod = loadWithVscode<Factory>('../transportFactory', stub, {
    './keyInstaller': {
      materializePrivateKey: (dir: string, name: string, content: string): string => {
        materialized.push(content);
        return `${dir}/${name}`;
      },
    },
  });
  const factory = new mod.TransportFactory(storage, {} as never, '/storage');
  const gitAuth = (factory as unknown as { gitAuth(location: string, dir: string): Promise<unknown> }).gitAuth.bind(factory);
  return { auth: () => gitAuth(REMOTE, '/storage'), materialized };
}

test('a PIN-protected deploy key is REFUSED with the sentence, and never written to disk', async () => {
  const w = await deployKeyWorld(await locked('-----BEGIN OPENSSH PRIVATE KEY-----\nk\n-----END OPENSSH PRIVATE KEY-----'), true);

  await assert.rejects(
    w.auth(),
    /"vault deploy key" is protected with its own PIN, so it cannot be used automatically\..* It is the deploy key for git@github\.com:me\/vault\.git, so this sync cannot authenticate with it\./,
  );
  assert.deepEqual(w.materialized, [], 'the sealed envelope was materialised as the deploy key');
});
