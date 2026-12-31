import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOrgEscrowShare, writeOrgEscrowShare } from '../escrowShareStore';
import { EscrowShareWrap } from '../orgEscrowShareWrap';
import { sealSharePayload } from '../orgShareEnvelope';
import { orgEscrowShareSecretKey } from '../secretKeys';
import { loadWithVscode } from './vscodeStub';

/**
 * An officer keeps the share of the PUBLISHED recovery key when a later set-up is accepted and abandoned (#554), over the real commands:
 * the page, the acceptance and the contribution, with a server that answers from memory.
 */

const ACCOUNT = { accountId: 'a1', email: 'cto@example.com' };
const VAULT_PIN = '246810';

interface World {
  /** What the server publishes; a test changes it. */
  published: { setupId?: string; orgPublicKeyFingerprint: string };
  chest: Map<string, string>;
  /** The chest as the store sees it. */
  secrets: Parameters<typeof readOrgEscrowShare>[0];
  /** Accept the invite of a set-up, as the officer does: the one-time PIN of that invite. */
  accept(setupId: string, shareIndex: number): Promise<void>;
  /** The page's answer to "does this machine hold your share". */
  holdsShare(): Promise<boolean>;
  /** The x coordinate of the share a contribution sent, or the error the officer read. */
  contributes(): Promise<number | string>;
}

function world(): World {
  const chest = new Map<string, string>();
  const secrets = {
    get: (key: string): Promise<string | undefined> => Promise.resolve(chest.get(key)),
    store: (key: string, value: string): Promise<void> => Promise.resolve(void chest.set(key, value)),
    delete: (key: string): Promise<void> => Promise.resolve(void chest.delete(key)),
  };
  const seen: { holds?: boolean; sent?: number; errors: string[]; invites: object[] } = { errors: [], invites: [] };
  const client = {
    location: 'https://vault.example.com',
    readConfig: () => Promise.resolve({ enabled: true, officerEmails: [ACCOUNT.email], threshold: 2, setupComplete: true, orgPublicKey: '', rosterFingerprint: 'r', publishedAt: 1, ...w.published }),
    listInvites: () => Promise.resolve(seen.invites),
    acknowledgeInvite: () => Promise.resolve(),
    readAudit: () => Promise.resolve([]),
    readSession: () => Promise.resolve({ sessionId: 's', initiatorEmail: 'lead@example.com', targetEmail: 'gone@example.com', sessionPublicKey: SESSION_KEY, contributions: [] }),
    contribute: (_a: unknown, _s: string, sealed: { shareIndex: number }) => Promise.resolve(void (seen.sent = sealed.shareIndex)),
  };
  const mod = loadWithVscode<typeof import('../commands/recoveryCommands')>(
    '../commands/recoveryCommands',
    {
      window: {
        showInputBox: (o: { title: string }) => Promise.resolve(o.title.startsWith('Recovery share') ? 'one-time' : 's'),
        showWarningMessage: (_m: string, _o: unknown, button: string) => Promise.resolve(button.startsWith('The code matches') ? button : undefined),
        showInformationMessage: () => Promise.resolve(undefined),
        showErrorMessage: (m: string) => Promise.resolve(void seen.errors.push(m)),
      },
    },
    {
      '../accountPick': { accountFromTargetOrPick: () => Promise.resolve(ACCOUNT) },
      '../orgRecoveryPanel': { showOrgRecoveryView: (o: { holdsShare: boolean }): void => void (seen.holds = o.holdsShare) },
    },
  );
  const commands = new Map<string, (...args: unknown[]) => unknown>();
  mod.registerRecoveryCommands({
    breakGlassSessions: new Map(),
    context: {},
    pinStore: () => ({ get: () => undefined, update: () => Promise.resolve() }),
    register: (name: string, handler: (...args: unknown[]) => unknown) => void commands.set(name, handler),
    storage: {
      getOrgEscrowShare: (id: string, setupId?: string) => readOrgEscrowShare(secrets, id, setupId),
      setOrgEscrowShare: (id: string, wrap: EscrowShareWrap) => writeOrgEscrowShare(secrets, id, wrap),
    },
    transports: { orgRecoveryFor: () => client },
    vaultKeys: { storedPin: () => Promise.resolve(VAULT_PIN) },
  } as unknown as Parameters<typeof mod.registerRecoveryCommands>[0]);
  const run = async (name: string): Promise<void> => void (await commands.get(`credSshManager.${name}`)?.({}));
  const w: World = {
    published: { setupId: '', orgPublicKeyFingerprint: '' },
    chest,
    secrets,
    accept: async (setupId, shareIndex) => {
      const payload = { shareIndex, share: Buffer.alloc(32, shareIndex).toString('base64'), threshold: 2, totalShares: 3, integrityTag: 't' };
      seen.invites = [{ id: `i-${setupId}`, setupId, fromEmail: 'lead@example.com', threshold: 2, totalShares: 3, createdAt: 1, ...sealSharePayload(payload, ACCOUNT.email, 'one-time') }];
      await run('acceptRecoveryShare');
      seen.invites = [];
    },
    holdsShare: async () => {
      await run('showOrgRecovery');
      return seen.holds === true;
    },
    contributes: async () => {
      seen.sent = undefined;
      seen.errors.length = 0;
      await run('contributeToRecovery');
      return seen.sent ?? seen.errors.join('|');
    },
  };
  return w;
}

/** Any X25519 public key: 32 raw bytes. */
const SESSION_KEY = Buffer.alloc(32, 9).toString('base64');
const NO_SHARE = 'This machine holds no share of the current recovery key for you.';

test('the share of the published set-up is used after a second one is accepted and abandoned, and the second one once it is published', async () => {
  const w = world();
  await w.accept('s1', 1);
  w.published = { setupId: 's1', orgPublicKeyFingerprint: 'key-1' };
  assert.equal(await w.holdsShare(), true, 'accepted before its own key was published');

  await w.accept('s2', 2);
  assert.deepEqual([await w.holdsShare(), await w.contributes()], [true, 1], 's2 is abandoned: the key is still that of s1');

  w.published = { setupId: 's2', orgPublicKeyFingerprint: 'key-2' };
  assert.deepEqual([await w.holdsShare(), await w.contributes()], [true, 2]);
});

test('an officer who holds only the share of an abandoned set-up is told so, and sends nothing', async () => {
  const w = world();
  w.published = { setupId: 's1', orgPublicKeyFingerprint: 'key-1' };
  await w.accept('s2', 2);

  assert.deepEqual([await w.holdsShare(), await w.contributes()], [false, NO_SHARE]);
});

test('a server that does not name its set-up gets the share accepted last, as before', async () => {
  const w = world();
  await w.accept('s1', 1);
  await w.accept('s2', 2);
  w.published = { orgPublicKeyFingerprint: 'key-1' };

  assert.equal(await w.contributes(), 2);
});

test('a share that an older build stored alone survives the next acceptance, and so do both when that build stores a third', async () => {
  const w = world();
  const old = orgEscrowShareSecretKey(ACCOUNT.accountId);
  await w.accept('s1', 1);
  const first = w.chest.get(old) ?? '';
  w.chest.clear();
  w.chest.set(old, first);

  await w.accept('s2', 2);
  w.chest.set(old, first.replace('"s1"', '"s3"'));

  const held = await Promise.all(['s1', 's2', 's3', 's4'].map((id) => readOrgEscrowShare(w.secrets, ACCOUNT.accountId, id)));
  assert.deepEqual(held.map((share) => share?.setupId), ['s1', 's2', 's3', undefined]);
});
