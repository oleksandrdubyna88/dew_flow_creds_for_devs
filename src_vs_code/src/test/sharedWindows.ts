import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { encryptJsonWrapped } from '../cryptoUtils';
import { LoginKeyBinding, wrapWithPrf } from '../keyWrap';
import { lockStampFile, lockStampIn } from '../lockSignal';
import type { LockNews, VaultLockPlace } from '../vaultLock';
import type { LockOrigin } from '../sharedLock';
import { VaultKeysModule } from './vaultKeysWorld';
import { StubEventEmitter, loadWithVscode } from './vscodeStub';

/**
 * Several VS Code windows of one computer, as far as the shared lock goes (#464): a REAL `VaultKeys` each, over one REAL stamp file and
 * one `SecretStorage` that behaves as VS Code 1.151.1 was measured to. What a window stores it reads itself at once; every other window
 * goes on reading the OLD value until its change event comes, {@link LAG_MS} later (0.2 s in VS Code, shorter here).
 */
export const LAG_MS = 15;

/** Long enough for a store, its event, an answer and the event of that. */
export const settled = (ms = LAG_MS * 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Keys = InstanceType<VaultKeysModule['VaultKeys']>;

export interface Window {
  readonly keys: Keys;
  /** The keys this window holds, by account. */
  readonly cache: Map<string, { masterKey: Buffer }>;
  readonly locks: LockOrigin['by'][];
  readonly unlocks: boolean[];
  readonly news: LockNews[];
  /** How many times a person was asked for a PIN or a way in. */
  readonly asked: () => number;
  /** How many times the security key was asked for a touch. */
  readonly touched: () => number;
  close(): void;
}

export interface Computer {
  /** What a new window reads: every store that was made. */
  readonly stored: Map<string, string>;
  readonly stampFile: string;
  idleMinutes: number;
  /** Runs while a second look waits. */
  onWait: () => void;
  /** The next stores of keys that start with this fail. */
  failStoresOf: string | undefined;
  /** Seen by a test: every value that is stored, with its key. */
  onStore: (value: string, key: string) => void;
  /** Something other than these windows wrote or removed an item: everybody hears it. */
  put(key: string, value: string): void;
  remove(key: string): void;
  /** A window as VS Code starts it: locked until it has read the record. `typed`: what the person types into every PIN box. */
  open(typed?: () => Promise<string | undefined>): Promise<Window>;
}

export function computer(t: { after(fn: () => void): void }): Computer {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'testsToDelete-creds-lock-'));
  const windows: { view: Map<string, string>; heard: (key: string) => void }[] = [];
  const all: Window[] = [];
  const self: Computer = {
    stored: new Map(),
    stampFile: lockStampFile(root),
    idleMinutes: 720,
    onWait: () => undefined,
    failStoresOf: undefined,
    onStore: () => undefined,
    put: (key, value) => void storageOf(self, windows, new Map()).store(key, value),
    remove: (key) => void storageOf(self, windows, new Map()).delete(key),
    open: async (typed = () => Promise.resolve(undefined)) => {
      const view = new Map(self.stored);
      const window = build(typed, storageOf(self, windows, view), place(self, root));
      windows.push({ view, heard: (key) => void window.keys.lockShareChanged(key) });
      all.push(window);
      await window.keys.start();
      return window;
    },
  };
  t.after(() => {
    all.forEach((one) => one.close());
    fs.chmodSync(path.dirname(self.stampFile), 0o700); // a test may have write-protected it
    fs.rmSync(root, { recursive: true, force: true });
  });
  return self;
}

function place(self: Computer, root: string): (news: LockNews[]) => VaultLockPlace {
  return (news) => ({
    stamp: lockStampIn(root),
    idleMinutes: () => self.idleMinutes,
    wait: async () => {
      self.onWait();
      await settled();
    },
    tell: (one) => void news.push(one),
  });
}

/** One window's view of the storage: its own writes at once, the others' after the lag, each with one event. */
function storageOf(self: Computer, windows: readonly { view: Map<string, string>; heard: (key: string) => void }[], view: Map<string, string>): vscode.SecretStorage {
  const put = (map: Map<string, string>, key: string, value: string | undefined): void => void (value === undefined ? map.delete(key) : map.set(key, value));
  const write = async (key: string, value: string | undefined): Promise<void> => {
    if (self.failStoresOf !== undefined && key.startsWith(self.failStoresOf)) {
      throw new Error('planted: the storage failed');
    }
    if (value !== undefined) {
      self.onStore(value, key);
    }
    put(self.stored, key, value);
    put(view, key, value);
    setTimeout(() => windows.forEach((one) => {
      if (one.view !== view) {
        put(one.view, key, value); // the writer has read its own write since it made it
      }
      one.heard(key);
    }), LAG_MS);
  };
  return {
    get: async (key: string) => view.get(key),
    store: (key: string, value: string) => write(key, value),
    delete: (key: string) => write(key, undefined),
    keys: async () => [...view.keys()],
    onDidChange: (() => ({ dispose: (): void => undefined })) as never,
  } as vscode.SecretStorage;
}

/** The security key at the desk: it answers every touch for the one credential of {@link keyOnlyVault}. */
const PRF_SECRET = randomBytes(32);
const CREDENTIAL = 'credential-1';

/** A vault that only a security key opens, so no saved PIN can help. `bound`: sealed to an organisation's login key as well. */
export function keyOnlyVault(binding?: LoginKeyBinding): { content: string; master: Buffer } {
  const master = randomBytes(32);
  const wrap = wrapWithPrf(master, CREDENTIAL, randomBytes(32).toString('base64'), PRF_SECRET, 'a key', Date.now(), undefined, binding);
  return { content: encryptJsonWrapped({ nodes: [] }, master, [wrap]), master };
}

function build(typed: () => Promise<string | undefined>, secrets: vscode.SecretStorage, placeFor: (news: LockNews[]) => VaultLockPlace): Window {
  const seen = { asked: 0, touched: 0 };
  const ask = (): Promise<string | undefined> => {
    seen.asked += 1;
    return typed();
  };
  const touch = async (): Promise<{ credentialId: string; secret: Buffer }> => {
    seen.touched += 1;
    await typed();
    return { credentialId: CREDENTIAL, secret: PRF_SECRET };
  };
  const mod = loadWithVscode<VaultKeysModule>('../vaultKeys', {
    EventEmitter: StubEventEmitter,
    window: { showWarningMessage: (): undefined => undefined, showErrorMessage: (): undefined => undefined, showInputBox: ask, showQuickPick: ask },
    workspace: { getConfiguration: () => ({ get: <T>(_k: string, d: T): T => d }) },
  }, { './webauthnPrf': { WebAuthnError: class extends Error {}, authenticateSecurityKey: touch } });
  const news: LockNews[] = [];
  const keys = new mod.VaultKeys(secrets, placeFor(news));
  const locks: LockOrigin['by'][] = [];
  const unlocks: boolean[] = [];
  keys.onDidLock(({ by }) => void locks.push(by));
  keys.onDidUnlock(({ followed }) => void unlocks.push(followed));
  const cache = (keys as unknown as { cache: Map<string, { masterKey: Buffer }> }).cache;
  return {
    keys, cache, locks, unlocks, news,
    asked: () => seen.asked,
    touched: () => seen.touched,
    close: () => keys.dispose(),
  };
}
