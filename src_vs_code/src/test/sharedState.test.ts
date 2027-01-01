import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { SecretNotYet } from '../freshSecrets';
import { PinStore, pinSenderKey, pinnedKey } from '../senderPinning';
import type { WindowStorage } from '../sharedStateWiring';
import { stored } from '../storedSecret';
import { settleAccount } from '../syncSettle';
import { stateFilePath } from '../stateFile';
import type { StorageManager } from '../storageManager';
import type { StoredAccount, TreeNode } from '../types';
import { LateGlobalState, LateWindow } from './lateGlobalState';
import { LateKeychain, LateSecrets } from './lateKeychain';
import { storageManagerOver } from './twoWindowsWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * What one VS Code window saved stays saved, whatever another one does before it has heard of it (#582). The real storage, its real files and
 * its real lease, over a `globalState` that is as late as the measured one.
 */
const scope = cleanupScope();
after(() => scope.close());

const ACCOUNT: StoredAccount = { accountId: 'acc-1', email: 'a@example.com', provider: 'microsoft' };
const ROWS = 'credSshManager.expandedRows';
const ALIASES = 'credSshManager.cliAliases';
const TRUSTED = 'credSshManager.trustedCommands';

interface Window {
  readonly storage: StorageManager;
  readonly state: PinStore & { get<T>(key: string): T | undefined; update(key: string, value: unknown): PromiseLike<void> };
  readonly late: LateWindow;
  readonly keychain: LateSecrets;
  /** The window closes; what an older window wrote is taken over and the copy is made, when one of them is due. */
  close(): Promise<void>;
}

/** One computer: a profile's `globalState`, its keychain and the extension's folder. */
class Computer {
  readonly told: string[] = [];
  readonly folder = ownedDir(scope, 'shared-state');
  private readonly globalState = new LateGlobalState();
  private readonly keychain = new LateKeychain();

  async open(): Promise<Window> {
    const late = this.globalState.open();
    const keychain = this.keychain.open();
    const say = (text: string): Promise<undefined> => Promise.resolve(void this.told.push(text));
    const { openStorage, closeStorage } = loadWithVscode<typeof import('../sharedStateWiring')>('../sharedStateWiring', {
      EventEmitter: class {
        event = (): void => {};
        fire(): void {}
      },
      window: { showInformationMessage: say, showWarningMessage: say, setStatusBarMessage: () => ({ dispose: (): void => undefined }) },
      workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
    });
    const { storage, context }: WindowStorage = await openStorage({ globalState: late, secrets: keychain, globalStorageUri: { fsPath: this.folder } } as never);
    return { storage, state: context.globalState, late, keychain, close: closeStorage };
  }

  /** A window of a version from before the files. */
  async openOlder(): Promise<Window> {
    const late = this.globalState.open();
    const keychain = this.keychain.open();
    const storage = storageManagerOver<StorageManager>(late, keychain, this.folder);
    await storage.init();
    return { storage, state: late, late, keychain, close: () => Promise.resolve() };
  }

  /** What VS Code does at an uninstall: the folder goes, `globalState` stays. */
  uninstall(): void {
    fs.rmSync(this.folder, { recursive: true });
    fs.mkdirSync(this.folder);
  }

  file(name: string): string {
    return stateFilePath(nodePath.join(this.folder, 'state'), name);
  }

  damage(name: string): void {
    assert.ok(fs.existsSync(this.file(name)));
    fs.writeFileSync(this.file(name), '{"v":1,');
  }
}

const entry = (id: string, name = id): TreeNode => ({ id, name, type: 'entity', parentId: null, details: { id, name, isSshEnabled: false } });
const names = ({ storage }: Window): string[] => storage.getNodes(ACCOUNT.accountId).map((node) => node.name).sort();
const add = ({ storage }: Window, id: string): Promise<void> => storage.addNode(ACCOUNT.accountId, entry(id));
const rename = ({ storage }: Window, id: string, name: string): Promise<void> => storage.updateNodeFields(ACCOUNT.accountId, id, { name });
const remove = ({ storage }: Window, id: string): Promise<unknown> => storage.deleteNodeRecursive(ACCOUNT.accountId, id);
const numbersOf = ({ storage }: Window, id: string): number[] => Object.values(storage.getNode(ACCOUNT.accountId, id)?.v ?? {});
const horizonOf = async ({ storage }: Window): Promise<number> => Math.max(...Object.values((await storage.exportBundle(ACCOUNT.accountId)).horizon ?? {}));
/** The clock moves on, so that the later of two edits is the later one. */
async function later(): Promise<void> {
  for (const now = Date.now(); Date.now() === now; ) {
    await new Promise((done) => setImmediate(done));
  }
}

async function signedIn(window: Window, ...ids: string[]): Promise<Window> {
  await window.storage.upsertAccount(ACCOUNT);
  for (const id of ids) {
    await add(window, id);
  }
  return window;
}

test('a save stays when another window writes before it has heard of it, and two edits never share a version number', async () => {
  const computer = new Computer();
  const a = await signedIn(await computer.open(), 'first');
  const b = await computer.open();

  await add(a, 'second');
  await a.state.update(TRUSTED, ['print']);
  await b.state.update(ROWS, { row: true });
  assert.deepEqual([names(a), names(b)], [['first', 'second'], ['first', 'second']]);
  assert.deepEqual(b.state.get(TRUSTED), ['print']);

  await Promise.all([rename(a, 'first', 'by a'), rename(b, 'second', 'by b'), a.state.update(TRUSTED, [])]);
  assert.deepEqual([names(a), names(b)], [['by a', 'by b'], ['by a', 'by b']]);
  assert.deepEqual(b.state.get(TRUSTED), [], 'what was taken back does not return');
  const numbers = a.storage.getNodes(ACCOUNT.accountId).flatMap((node) => Object.values(node.v ?? {}));
  assert.equal(new Set(numbers).size, 2, `the numbers are ${numbers.join(', ')}`);

  for (const [window, sender] of [[a, 'x'], [b, 'y'], [a, 'z']] as const) {
    await pinSenderKey(window.state, ACCOUNT.accountId, sender, 'key');
  }
  assert.equal(pinnedKey(a.state, ACCOUNT.accountId, 'y'), 'key', 'two windows that change one list keep what each added');
  await Promise.all([a.close(), b.close()]);
});

test('after a reinstall and after a downgrade every save is there, a deleted entry stays deleted, and nothing is allowed that was not', async () => {
  const computer = new Computer();
  const a = await signedIn(await computer.open(), 'kept', 'deleted');
  const b = await computer.open();
  await a.state.update(TRUSTED, ['print']);
  await add(b, 'by b');
  await b.close();
  await remove(a, 'deleted');
  await a.close(); // it never heard of the copy that b made

  const older = await computer.openOlder();
  assert.deepEqual(names(older), ['by b', 'kept']);

  computer.uninstall();
  const again = await computer.open();
  assert.deepEqual(names(again), ['by b', 'kept']);
  assert.equal(again.state.get(TRUSTED), undefined, 'the person is asked again');
  await again.close();
});

test('a sync in a window that has not heard of a new password takes that one, and pushes nothing when it does not come', async () => {
  const computer = new Computer();
  const a = await signedIn(await computer.open(), 'mail');
  await a.storage.setPassword(ACCOUNT.accountId, 'mail', stored('old'));
  const remote = await a.storage.getSnapshot(ACCOUNT.accountId);
  const b = await computer.open();

  await later();
  await a.storage.setPassword(ACCOUNT.accountId, 'mail', stored('new'));
  await rename(a, 'mail', 'mail 2');
  setTimeout(() => b.keychain.hear(), 50);
  const settled = await settleAccount(b.storage, ACCOUNT.accountId, remote);
  assert.equal(settled.kind, 'settled');
  assert.deepEqual(settled.kind === 'settled' && [settled.merged.passwords, settled.remoteChanged], [{ mail: 'new' }, true]);

  const without = (writerGone: boolean): StorageManager => Object.create(b.storage, { getSnapshot: { value: () => Promise.reject(new SecretNotYet('"mail"', writerGone)) } }) as StorageManager;
  assert.equal((await settleAccount(without(false), ACCOUNT.accountId, remote)).kind, 'busy');
  await assert.rejects(settleAccount(without(true), ACCOUNT.accountId, remote), /Reload this window/);
});

test('beside an older window: its saves are taken over, and the old state it puts back changes nothing', async () => {
  const computer = new Computer();
  const older = await signedIn(await computer.openOlder(), 'one', 'two', 'three', 'four');
  await older.state.update(TRUSTED, ['x', 'y']);
  await older.state.update(ALIASES, { old: 1 });

  const a = await computer.open();
  assert.deepEqual(names(a), ['four', 'one', 'three', 'two']);
  assert.deepEqual(a.state.get(TRUSTED), ['x', 'y'], 'an update keeps what was allowed');
  assert.match(computer.told.join(), /Reload your other VS Code windows/);

  // Neither has heard of the other: each numbers its edits by itself, and the higher number is not the later edit.
  await rename(a, 'one', 'one by the new');
  await rename(a, 'three', 'an edit before the last one');
  await remove(a, 'two');
  await rename(a, 'four', 'the higher number');
  await a.state.update(TRUSTED, ['x', 'y', 'z']);
  await later();
  await rename(older, 'four', 'the later edit');
  for (const name of ['a', 'b', 'c', 'three by the old']) {
    await rename(older, 'three', name); // its numbers run ahead
  }
  await add(older, 'added by the old');
  await older.state.update(TRUSTED, ['x']);
  await older.state.update(ALIASES, { old: 2 });
  a.late.hear();
  await a.close();

  const b = await computer.open();
  assert.deepEqual(names(b), ['added by the old', 'one by the new', 'the later edit', 'three by the old']);
  const [sent, [taken], known] = [await horizonOf(older), numbersOf(b, 'three'), await horizonOf(b)];
  assert.ok(sent < taken && taken <= known, `${taken} is above ${sent}, which the older window may have synced, and the horizon ${known} knows it`);
  assert.deepEqual(b.state.get(TRUSTED), ['x'], 'only what both allow');
  assert.deepEqual(b.state.get(ALIASES), { old: 2 });

  // The older window still holds the state from before: any write of it puts all of that back.
  await older.state.update(ROWS, { row: true });
  const c = await computer.open();
  assert.deepEqual(names(c), ['added by the old', 'one by the new', 'the later edit', 'three by the old']);
  await Promise.all([b.close(), c.close()]);
  assert.deepEqual(names(await computer.openOlder()), ['added by the old', 'one by the new', 'the later edit', 'three by the old'], 'and the copy is right again');
});

test('a first start that was cut short keeps what was allowed for the next one', async (t) => {
  const computer = new Computer();
  const older = await signedIn(await computer.openOlder(), 'one');
  await older.state.update(TRUSTED, ['x']);
  const write = fs.promises.writeFile;
  let full = true;
  t.mock.method(fs.promises, 'writeFile', (...args: Parameters<typeof write>) => {
    if (full && String(args[0]).startsWith(computer.file(TRUSTED))) {
      full = false; // the disk has room again at once
      return Promise.reject(new Error('the disk is full'));
    }
    return write(...args);
  });
  await (await computer.open()).close();
  assert.equal(full, false);

  const a = await computer.open();
  assert.deepEqual([names(a), a.state.get(TRUSTED)], [['one'], ['x']]);
  await a.close();
});

test('an older window that never heard of an account or a setting does not delete it', async () => {
  const computer = new Computer();
  const older = await computer.openOlder();
  const a = await signedIn(await computer.open(), 'one');
  await a.state.update(ALIASES, { mine: 1 });
  await a.close();

  await older.state.update(ROWS, { row: true });
  const b = await computer.open();
  assert.deepEqual(b.storage.getAccounts(), [ACCOUNT]);
  assert.deepEqual(names(b), ['one']);
  assert.deepEqual(b.state.get(ALIASES), { mine: 1 });
  await b.close();
});

test('a file that Windows refuses for a moment is not written over with what was read before', async (t) => {
  const computer = new Computer();
  const a = await signedIn(await computer.open(), 'one');
  const b = await computer.open();
  assert.deepEqual(names(a), ['one']);
  await add(b, 'two');

  const read = fs.readFileSync;
  let refusals = 2;
  t.mock.method(require('node:fs') as typeof fs, 'readFileSync', (...args: Parameters<typeof read>) => {
    if (String(args[0]) === computer.file(`tree.${ACCOUNT.accountId}`) && refusals-- > 0) {
      throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    }
    return read(...args);
  });
  await add(a, 'three');
  assert.ok(refusals < 1, 'the file did refuse');

  refusals = Infinity;
  await assert.rejects(add(b, 'four'), /busy/);
  refusals = 0;
  assert.deepEqual(names(b), ['one', 'three', 'two']);
  await Promise.all([a.close(), b.close()]);
});

test('a damaged file is not "empty": its last copy is used and said, and what was allowed is asked again', async () => {
  const computer = new Computer();
  const a = await signedIn(await computer.open(), 'one');
  await a.state.update(TRUSTED, ['print']);
  await a.close();
  computer.damage(`tree.${ACCOUNT.accountId}`);
  computer.damage(TRUSTED);

  const b = await computer.open();
  assert.deepEqual(names(b), ['one']);
  assert.equal(b.state.get(TRUSTED), undefined);
  assert.match(computer.told.join(), /latest changes may be missing/);
  await add(b, 'two');
  assert.deepEqual(names(await computer.open()), ['one', 'two'], 'and the next save repairs it');

  await b.state.update(TRUSTED, ['print']);
  assert.deepEqual(b.state.get(TRUSTED), ['print']);
  computer.damage(TRUSTED);
  await later();
  assert.deepEqual([b.state.get(TRUSTED), b.state.get(TRUSTED)], [undefined, undefined], 'also in a window that had read it');
  await b.close();
});
