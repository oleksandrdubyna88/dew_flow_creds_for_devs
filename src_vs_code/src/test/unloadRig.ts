import * as assert from 'node:assert/strict';
import { ALLOW_WINDOW } from '../agentConsent';
import { EntityMetadata, TreeNode } from '../types';
import { StoredSecret, stored } from '../storedSecret';
import type { ProfileListener } from '../profileChanges';
import type { OpenedSecret } from '../secretOpener';
import { privateKeySecretKey } from '../secretKeys';
import { parseSshPrivateKey } from '../sshKeyParse';
import type { SshAgentWiringDeps } from '../sshAgentWiring';
import type { StorageManager } from '../storageManager';
import { FakeServer, SIGNED_BYTES, World, agentEnv, realPrivateKey, storageDir, watchSecret, world } from './sshAgentWorld';
import { sharedMemento, storageManagerOver } from './twoWindowsWorld';

/**
 * The world of the #257 suites: the REAL `StorageManager` (over an in-memory memento and a keychain whose reads and
 * change events a test controls) and the REAL manager, joined by `wireSshAgent` exactly as the extension joins them —
 * so a deleted subscription, a missing `touch` or a road nobody listed is a red test, not a comment.
 *
 * <p>Not named `*.test.ts`, so the runner never treats it as a suite.</p>
 */

export const ACCOUNT = 'a1';

/** Whether this key object can still sign — the one thing "unloaded" must mean. */
export const signs = (key: { sign(data: Buffer, flags: number): Buffer | undefined } | undefined): boolean => key?.sign(SIGNED_BYTES, 0) !== undefined;
/** The keychain slot of an entry's private key. */
export const slotOf = (id: string): string => privateKeySecretKey(ACCOUNT, id);
/** The persisted "serve at start" mark of an entry. */
export const marked = (r: Rig, id: string): boolean | undefined => r.storage.getNode(ACCOUNT, id)?.details?.sshAgent;
/** Whether any allow window of the entry's key is open. */
export const windowOpen = (r: Rig, id: string): boolean => Object.keys(r.agent.windowsFor(ACCOUNT, id)).length > 0;

/** The start-up sweep over what the vault holds now: how many keys it served, and which key slots it even tried to read. */
export async function startUpSweep(r: Rig): Promise<{ served: number; slotReads: string[] }> {
  r.keychain.reads.length = 0;
  const served = await r.agent.loadMarked();
  return { served, slotReads: r.keychain.reads.filter((key) => key.endsWith(':sshPrivateKey')) };
}

/** The fingerprint a key text is served with — read from the parser the agent uses, never guessed. */
/**
 * Add an entry under its own PIN and serve its key as *Add to SSH Agent* does after the person gave the PIN: loaded under
 * the PIN, with the value the PIN opened, and marked. The automatic opener would refuse it, so any re-read lets it go.
 */
export async function serveUnderPin(r: Rig, id: string): Promise<void> {
  const pem = realPrivateKey();
  const details = await r.add(id, pem, { pinProtected: true });
  const afterThePin = (): Promise<OpenedSecret> => Promise.resolve({ kind: 'open', value: pem, protectedEntry: true });
  assert.equal((await r.agent.load(ACCOUNT, details, afterThePin)).ok, true, `"${id}" is served after its PIN`);
  await r.storage.updateDetailsFields(ACCOUNT, id, { sshAgent: true });
}

/** The fingerprint of the key served for `id` — failing when none is: an absent key must not pass a comparison of fingerprints. */
export function servedFingerprint(r: Rig, id: string): string {
  const key = r.served(id);
  assert.ok(key !== undefined, `"${id}" is served`);
  return key.fingerprint;
}

export function fingerprintOf(pem: string): string {
  const parsed = parseSshPrivateKey(pem);
  assert.ok(parsed.ok, 'the fixture is a key the parser accepts');
  return parsed.key.fingerprint;
}

/** How long a test waits for a signing prompt to appear before it says the dialog did not appear. */
const PROMPT_WAIT_MS = 2_000;

/**
 * Wait until the signing prompt of `asking` is on screen — the first of: the dialog appeared, the request was answered
 * (it never asked), the wait ran out. The last two fail with "the dialog did not appear"; a loop on the dialogs alone would
 * spin until the runner's global timeout when the request is refused before any dialog.
 */
export async function promptShown(r: Rig, asking: Promise<boolean>): Promise<void> {
  let stop = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const shown = (async (): Promise<string> => {
    while (!stop && r.w.dialogs.length === 0) {
      await new Promise((next) => setImmediate(next));
    }
    return 'shown';
  })();
  const answered = asking.then(() => 'the request was answered first', () => 'the request failed first');
  const late = new Promise<string>((done) => (timer = setTimeout(() => done(`nothing within ${PROMPT_WAIT_MS} ms`), PROMPT_WAIT_MS)));
  const first = await Promise.race([shown, answered, late]);
  stop = true;
  clearTimeout(timer);
  if (r.w.dialogs.length === 0) {
    assert.fail(`the dialog did not appear: ${first}`);
  }
}

/** What the suites ask of the storage. */
export interface RigStorage {
  upsertAccount(account: { accountId: string; email: string; provider: string }): Promise<void>;
  addNode(accountId: string, node: TreeNode): Promise<void>;
  getNode(accountId: string, id: string): TreeNode | undefined;
  updateDetailsFields(accountId: string, id: string, fields: Partial<EntityMetadata>): Promise<void>;
  updateNodeFields(accountId: string, id: string, patch: Partial<TreeNode>): Promise<void>;
  setPrivateKey(accountId: string, id: string, value: StoredSecret): Promise<void>;
  deletePrivateKey(accountId: string, id: string): Promise<void>;
  deleteNodeRecursive(accountId: string, id: string): Promise<string[]>;
  moveToTrash(accountId: string, id: string): Promise<TreeNode>;
  restoreFromTrash(accountId: string, id: string): Promise<TreeNode | null | undefined>;
  removeAccount(accountId: string): Promise<void>;
  resumeAccountRemovals(): Promise<readonly string[]>;
  importBundle(accountId: string, bundle: unknown): Promise<void>;
  applySnapshot(accountId: string, snapshot: unknown): Promise<void>;
  getSnapshot(accountId: string): Promise<{ nodes: TreeNode[] }>;
  exportBundle(accountId: string): Promise<{ nodes: TreeNode[]; privateKeys?: Record<string, string> }>;
  changeToken(accountId: string): string;
  catchUpWithOtherWindows(also?: readonly string[], only?: readonly string[]): void;
  getAccounts(): readonly { accountId: string }[];
  readonly metadataFault: string | undefined;
  recordRevision(accountId: string, entityId: string, revision: never): Promise<void>;
  onDidChangeProfile(listener: ProfileListener, onFault: (error: unknown) => void): () => void;
}

/** A keychain a test can hold a read of, make fail, and tell a foreign write of. */
export interface Keychain {
  api: object;
  /** The read of this key started from now on is held after it read, until `release()` — it answers with the value it read. */
  hold(key: string): { reached: Promise<void>; release: () => void };
  /** The next read of this key rejects. */
  failNext(key: string): void;
  /** A write of this key was made — by another window, or by this one (the rig tells both the same way): tell the listeners, as VS Code does. */
  foreignWrite(key: string): void;
  /** From now on this window's own writes are not told: what the storage itself says is then the only word the agent gets. */
  mute(): void;
  reads: string[];
  set(key: string, value: string | undefined): void;
}

export function keychain(): Keychain {
  const map = new Map<string, string>();
  const listeners = new Set<(event: { key: string }) => void>();
  const holds = new Map<string, { open: Promise<void>; arrive: () => void }>();
  const failing = new Set<string>();
  let quiet = false;
  const tellOwn = (key: string): void => {
    if (!quiet) {
      k.foreignWrite(key);
    }
  };
  const k: Keychain = {
    reads: [],
    mute: () => void (quiet = true),
    hold: (key) => {
      let release = (): void => undefined;
      let arrive = (): void => undefined;
      const open = new Promise<void>((resolve) => (release = resolve));
      const reached = new Promise<void>((resolve) => (arrive = resolve));
      holds.set(key, { open, arrive });
      return { reached, release };
    },
    failNext: (key) => void failing.add(key),
    foreignWrite: (key) => listeners.forEach((listener) => listener({ key })),
    set: (key, value) => (value === undefined ? map.delete(key) : map.set(key, value)),
    api: {
      get: async (key: string): Promise<string | undefined> => {
        k.reads.push(key);
        if (failing.delete(key)) {
          throw new Error('the keychain could not be read');
        }
        const value = map.get(key);
        const held = holds.get(key);
        if (held !== undefined) {
          holds.delete(key);
          held.arrive();
          await held.open;
        }
        return value;
      },
      // VS Code tells a window of its OWN keychain writes too, so the rig does: the storage then hears every slot twice.
      store: (key: string, value: string): Promise<void> => {
        map.set(key, value);
        tellOwn(key);
        return Promise.resolve();
      },
      delete: (key: string): Promise<void> => {
        map.delete(key);
        tellOwn(key);
        return Promise.resolve();
      },
      onDidChange: (listener: (event: { key: string }) => void) => {
        listeners.add(listener);
        return { dispose: (): void => void listeners.delete(listener) };
      },
    },
  };
  return k;
}

export interface Rig {
  w: World;
  storage: RigStorage;
  /** A second storage over the same memento and keychain: another VS Code window of the profile. */
  otherWindow(): RigStorage;
  /** Listen to the storage's word of every change, as a subscriber whose own failure fails the test. */
  watch(listener: ProfileListener): () => void;
  /** The memento both windows share — for a state a killed window left behind. */
  memento: ReturnType<typeof sharedMemento>['api'];
  keychain: Keychain;
  agent: ReturnType<Wiring['wireSshAgent']>;
  context: { subscriptions: { dispose(): unknown }[] };
  gate: () => FakeServer;
  /** Entries added so far: id → the key text stored. */
  add(id: string, pem?: string, over?: Partial<EntityMetadata>): Promise<EntityMetadata>;
  /** Add an entry, store its key, serve it and mark it. */
  serve(id: string, pem?: string): Promise<EntityMetadata>;
  /** Open the 10-minute window of a served key by answering its prompt with *Allow for 10 minutes*. */
  openWindow(id: string): Promise<void>;
  /** The key object the server would sign with now, if any. */
  served(id: string): { sign(data: Buffer, flags: number): Buffer | undefined; fingerprint: string } | undefined;
  /** Wait for every reconciliation queued so far. */
  settled(): Promise<void>;
}

type Wiring = typeof import('../sshAgentWiring');

/** What the wiring is given besides the storage — typed from the wiring's own dependency type, so a stub that drifts fails to compile. */
const NO_LOCK: SshAgentWiringDeps['vaultKeys'] = {
  onDidLock: () => ({ dispose: (): void => undefined }),
  isLocked: () => false,
  dueForAutoLock: () => false,
  noteUserActivity: (): void => undefined,
};
const NO_TREE: SshAgentWiringDeps['provider'] = { refresh: (): void => undefined, signWindowLabel: (): string => '', promptsPaused: (): boolean => false };

/** A test's own subscriber: its faults fail the test rather than vanish. */
const failTest = (error: unknown): never => {
  throw error;
};

export async function rig(options: { beforeWiring?: (storage: RigStorage) => void } = {}): Promise<Rig> {
  const w = world({ also: ['../sshAgentWiring'] });
  const [wiring] = w.modules as [Wiring];
  const chest = keychain();
  const memento = sharedMemento();
  const real = storageManagerOver<StorageManager>(memento.api, chest.api);
  const storage: RigStorage = real;
  await storage.upsertAccount({ accountId: ACCOUNT, email: 'me@corp.com', provider: 'google' });
  options.beforeWiring?.(storage); // a subscriber that comes BEFORE the agent's
  const context = { subscriptions: [] as { dispose(): unknown }[] };
  const agent = wiring.wireSshAgent({
    context,
    storage: real,
    storageDir: storageDir(),
    envCollection: agentEnv(w),
    vaultKeys: NO_LOCK,
    provider: NO_TREE,
    onAddress: () => undefined,
  });
  const detailsOf = (id: string): EntityMetadata => storage.getNode(ACCOUNT, id)?.details as EntityMetadata;
  const r: Rig = {
    w,
    storage,
    otherWindow: () => storageManagerOver<StorageManager>(memento.api, chest.api),
    memento: memento.api,
    keychain: chest,
    agent,
    watch: (listener) => storage.onDidChangeProfile(listener, failTest),
    context,
    gate: () => w.server() as FakeServer,
    add: async (id, pem = realPrivateKey(), over = {}) => {
      watchSecret(pem); // the suite's guard: nothing logged may contain it
      const details = { id, name: id, kind: 'sshkey', isSshEnabled: false, ...over } as EntityMetadata;
      await storage.addNode(ACCOUNT, { id, name: id, type: 'entity', parentId: null, details });
      await storage.setPrivateKey(ACCOUNT, id, stored(pem));
      return detailsOf(id);
    },
    serve: async (id, pem) => {
      const details = await r.add(id, pem);
      const result = await agent.load(ACCOUNT, details);
      if (!result.ok) {
        throw new Error(`the rig could not serve "${id}": ${result.reason}`);
      }
      await storage.updateDetailsFields(ACCOUNT, id, { sshAgent: true });
      return detailsOf(id);
    },
    openWindow: async (id) => {
      w.answers.push(ALLOW_WINDOW);
      await r.gate().confirm({ entityId: id, name: id, fingerprint: 'x' }, { kind: 'auth' });
    },
    served: (id) => r.gate().keys().find((key) => (key as { entityId: string }).entityId === id) as ReturnType<Rig['served']>,
    settled: () => agent.reconciler.settled(),
  };
  return r;
}
