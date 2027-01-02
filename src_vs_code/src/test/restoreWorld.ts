import { StubEventEmitter, configStub, loadEachWithVscode } from './vscodeStub';
import { memoryPlace, secretStorage } from './vaultKeysWorld';
import type { StoredAccount } from '../types';

/**
 * One computer with this extension on it: an empty storage, an empty keychain and the real `StorageManager`,
 * `VaultKeys` and *Import / Restore* (#632). A second call is a second computer, which shares nothing with the
 * first but the file that is carried over.
 *
 * <p>Not named `*.test.ts`, so the runner never treats it as a suite.</p>
 */

type Storage = InstanceType<typeof import('../storageManager')['StorageManager']>;
type Keys = InstanceType<typeof import('../vaultKeys')['VaultKeys']>;

export interface Computer {
  readonly storage: Storage;
  readonly keys: Keys;
  /** Run Import / Restore on this text, typing these PINs as they are asked for. */
  restore(file: string, ...typed: string[]): Promise<void>;
  /** Run Backup to NAS with this PIN, and hand back the file it wrote. */
  backup(pin: string): Promise<string>;
  /** Every error and every question the person saw, in order. */
  readonly errors: string[];
  readonly asked: string[];
  /** What the person presses in a dialog that asks; nothing is a cancel. */
  press: string | undefined;
  /** The account that is signed in, or nobody. */
  signedIn: string | undefined;
}

/** What outlives the editor's process: the state file and the keychain. */
export interface Disk {
  readonly state: Map<string, unknown>;
  readonly keychain: Map<string, string>;
}

export function emptyDisk(): Disk {
  return { state: new Map(), keychain: new Map() };
}

interface Uri {
  readonly fsPath: string;
}

/** A folder in memory, with the calls a backup makes on one. */
function folder(files: Map<string, string>): Record<string, unknown> {
  return {
    readFile: ({ fsPath }: Uri): Promise<Uint8Array> => {
      const found = files.get(fsPath);
      return found === undefined ? Promise.reject(new Error('ENOENT')) : Promise.resolve(Buffer.from(found, 'utf8'));
    },
    writeFile: ({ fsPath }: Uri, data: Uint8Array): Promise<void> => Promise.resolve(void files.set(fsPath, Buffer.from(data).toString('utf8'))),
    rename: (from: Uri, to: Uri): Promise<void> => {
      files.set(to.fsPath, files.get(from.fsPath) ?? '');
      files.delete(from.fsPath);
      return Promise.resolve();
    },
    delete: ({ fsPath }: Uri): Promise<void> => Promise.resolve(void files.delete(fsPath)),
    createDirectory: (): Promise<void> => Promise.resolve(),
    stat: (): Promise<{ type: number }> => Promise.resolve({ type: 2 }),
  };
}

const CARRIED = '/carried/vault.enc';

export async function computer(account: StoredAccount, disk: Disk = emptyDisk()): Promise<Computer> {
  const files = new Map<string, string>();
  const pins: string[] = [];
  const pc = { errors: [] as string[], asked: [] as string[], press: undefined as string | undefined, signedIn: account.accountId as string | undefined };
  const ask = (text: string): Promise<string | undefined> => Promise.resolve(void pc.asked.push(text)).then(() => pc.press);
  const [backups, storages, vaults] = loadEachWithVscode(['../backupManager', '../storageManager', '../vaultKeys'], {
    EventEmitter: StubEventEmitter,
    FileType: { File: 1, Directory: 2 },
    Uri: { file: (p: string): Uri => ({ fsPath: p }), joinPath: (b: Uri, n: string): Uri => ({ fsPath: `${b.fsPath}/${n}` }) },
    authentication: {
      getSession: (): Promise<unknown> => Promise.resolve(pc.signedIn === undefined ? undefined : { account: { id: pc.signedIn } }),
    },
    workspace: { ...configStub({ nasBackupPath: '/nas' }).workspace, fs: folder(files) },
    window: {
      showOpenDialog: (): Promise<Uri[]> => Promise.resolve([{ fsPath: CARRIED }]),
      showInputBox: (box: { title?: string }): Promise<string | undefined> => {
        pc.asked.push(box.title ?? '');
        return Promise.resolve(pins.shift());
      },
      showWarningMessage: ask,
      showInformationMessage: (): Promise<undefined> => Promise.resolve(undefined),
      showErrorMessage: (text: string): Promise<undefined> => Promise.resolve(void pc.errors.push(text)),
    },
  }) as [typeof import('../backupManager'), typeof import('../storageManager'), typeof import('../vaultKeys')];
  const secrets = secretStorage(disk.keychain);
  const memento = {
    get: (key: string, fallback?: unknown): unknown => (disk.state.has(key) ? disk.state.get(key) : fallback),
    update: (key: string, value: unknown): Promise<void> => Promise.resolve(void disk.state.set(key, value)),
    keys: (): string[] => [...disk.state.keys()],
  };
  const storage = new storages.StorageManager(memento as never, secrets);
  await storage.init();
  const keys = new vaults.VaultKeys(secrets, memoryPlace());
  keys.unlockWithNothingToCheck();
  return Object.assign(pc, {
    storage,
    keys,
    restore: async (file: string, ...typed: string[]): Promise<void> => {
      files.set(CARRIED, file);
      pins.splice(0, pins.length, ...typed);
      await backups.restoreFromBackup(storage, keys, () => undefined);
    },
    backup: async (pin: string): Promise<string> => {
      pins.splice(0, pins.length, pin, pin);
      await backups.backupToNas(storage, keys);
      return [...files].find(([path]) => path.startsWith('/nas/'))?.[1] ?? '';
    },
  });
}
