import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { configStub, loadWithVscode } from './vscodeStub';
import { StoredAccount } from '../types';
import { snapshotSaid } from '../snapshotSaid';

/**
 * When a dated snapshot is taken (audit A3).
 *
 * <p>Snapshots are the safety net you restore from when a deletion was the mistake, so every
 * behaviour here is about not quietly having none: one unreachable folder must not stop the
 * other accounts, a global "off" must not silence an account that asked for its own schedule,
 * and an EMPTY vault must never be written as a snapshot — a useless file at the top of a
 * time-sorted list shadows the good one behind it.</p>
 *
 * <p>Two things about this class shape every test below. Its constructor starts a timer AND
 * runs one pass immediately, so a test that only constructs has already exercised the
 * scheduled path; and `runDue` sets its re-entrancy flag SYNCHRONOUSLY, so a call made before
 * that first pass has settled returns having done nothing. Hence `settle()` — without it a
 * forced call is swallowed by the guard and the test reads as a defect in the module.</p>
 */

type Scheduler = typeof import('../backupScheduler');

const A: StoredAccount = { accountId: 'a1', email: 'me@corp.com', provider: 'google' };
const B: StoredAccount = { accountId: 'a2', email: 'work@corp.com', provider: 'microsoft' };

/** Let the pass the constructor started finish before acting on the scheduler. */
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

interface World {
  mod: Scheduler;
  written: { path: string; content: string }[];
  renamed: { from: string; to: string }[];
  logs: string[];
  warnings: string[];
  make(
    accounts: StoredAccount[],
    vaults: Record<string, string | undefined>,
  ): InstanceType<Scheduler['BackupScheduler']>;
}

function world(settings: Record<string, unknown>, disk: Record<string, unknown> = {}): World {
  const written: { path: string; content: string }[] = [];
  const renamed: { from: string; to: string }[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const memento: Record<string, unknown> = {};
  const config = configStub(settings);
  const mod = loadWithVscode<Scheduler>('../backupScheduler', {
    workspace: {
      getConfiguration: config.workspace.getConfiguration,
      onDidChangeConfiguration: (): { dispose(): void } => ({ dispose: (): void => undefined }),
      fs: {
        createDirectory: (): Promise<void> => Promise.resolve(),
        readDirectory: (): Promise<[string, number][]> => Promise.resolve([]),
        writeFile: (uri: { fsPath: string }, data: Uint8Array): Promise<void> => {
          written.push({ path: uri.fsPath, content: Buffer.from(data).toString('utf8') });
          return Promise.resolve();
        },
        rename: (from: { fsPath: string }, to: { fsPath: string }): Promise<void> => {
          renamed.push({ from: from.fsPath, to: to.fsPath });
          return Promise.resolve();
        },
        delete: (): Promise<void> => Promise.resolve(),
        ...disk,
      },
    },
    window: {
      showWarningMessage: (m: string): Promise<undefined> => {
        warnings.push(m);
        return Promise.resolve(undefined);
      },
    },
    Uri: {
      file: (p: string): { fsPath: string } => ({ fsPath: p }),
      joinPath: (b: { fsPath: string }, n: string): { fsPath: string } => ({
        fsPath: `${b.fsPath}/${n}`,
      }),
    },
    FileType: { File: 1, Directory: 2 },
    ConfigurationTarget: { Global: 1 },
  });

  return {
    mod,
    written,
    renamed,
    logs,
    warnings,
    make(accounts, vaults) {
      const storage = { getAccounts: () => accounts };
      const transports = {
        forAccount: (acc: StoredAccount): unknown =>
          vaults[acc.accountId] === undefined
            ? undefined
            : { readVault: () => Promise.resolve(vaults[acc.accountId]) },
      };
      const mem = {
        get: <T>(k: string, d: T): T => (memento[k] as T | undefined) ?? d,
        update: (k: string, v: unknown): Promise<void> => {
          memento[k] = v;
          return Promise.resolve();
        },
      };
      return new mod.BackupScheduler(
        storage as never,
        transports as never,
        mem as never,
        (m: string) => logs.push(m),
      );
    },
  };
}

test('a due account is snapshotted by the pass the constructor runs, bytes as they are', async () => {
  // The immediate pass is deliberate: a wrong folder is discovered now rather than in a day.
  const w = world({ backupLocation: '/mnt/snap', backupIntervalHours: 24 });
  const scheduler = w.make([A], { a1: 'CIPHERTEXT' });

  try {
    await settle();
  } finally {
    scheduler.dispose();
  }

  assert.equal(w.written.length, 1);
  assert.equal(w.written[0].content, 'CIPHERTEXT', 'a snapshot is the same encrypted bytes');
  assert.ok(w.written[0].path.endsWith('.part'), `written to a temp name: ${w.written[0].path}`);
  assert.equal(w.renamed.length, 1, 'then renamed, so a cloud client never uploads a half file');
  assert.equal(w.renamed[0].from, w.written[0].path);
});

test('an EMPTY vault is never snapshotted — it would shadow the good one', async () => {
  // A useless file at the top of a time-sorted list is worse than no file: it is what a
  // person restores from.
  const w = world({ backupLocation: '/mnt/snap', backupIntervalHours: 24 });
  const scheduler = w.make([A], { a1: '' });

  try {
    await settle();
  } finally {
    scheduler.dispose();
  }

  assert.deepEqual(w.written, []);
  assert.ok(w.logs.some((l) => /nothing has been synced/.test(l)), w.logs.join(' | '));
});

test('one unreachable account does not stop the others', async () => {
  // The "one failed unit is recorded and skipped" boundary: an unplugged NAS for one account
  // must not cost the other account its safety net.
  const w = world({ backupLocation: '/mnt/snap', backupIntervalHours: 24 });
  const storage = { getAccounts: () => [A, B] };
  const transports = {
    forAccount: (acc: StoredAccount): unknown =>
      acc.accountId === 'a1'
        ? { readVault: () => Promise.reject(new Error('folder unreachable')) }
        : { readVault: () => Promise.resolve('B-CIPHERTEXT') },
  };
  const mem = { get: <T>(_k: string, d: T): T => d, update: (): Promise<void> => Promise.resolve() };
  const scheduler = new w.mod.BackupScheduler(
    storage as never,
    transports as never,
    mem as never,
    (m: string) => w.logs.push(m),
  );

  try {
    await settle();
  } finally {
    scheduler.dispose();
  }

  assert.equal(w.written.length, 1);
  assert.equal(w.written[0].content, 'B-CIPHERTEXT', 'the reachable account still got its snapshot');
  assert.ok(w.logs.some((l) => /unreachable/.test(l)), 'and the failure is recorded');
});

test('an account with its OWN schedule keeps it when the global one is off', async () => {
  // A global 0 used to stop the whole scheduler, which would silence an account that had
  // deliberately asked for a schedule of its own.
  const w = world({
    backupLocation: '/mnt/snap',
    backupIntervalHours: 0,
    accountBackupIntervals: { 'me@corp.com': 24 },
  });
  const scheduler = w.make([A], { a1: 'CIPHERTEXT' });

  try {
    await settle();
  } finally {
    scheduler.dispose();
  }

  assert.equal(w.written.length, 1, 'its own schedule still runs');
});

test('Snapshot Vault Now says for which accounts a file was written, and why not for the others (#611)', async () => {
  const w = world({ backupLocation: '/mnt/snap', backupIntervalHours: 0 });
  const said = async (vaults: Record<string, string | undefined>, accounts = [A, B]): Promise<{ done: boolean; text: string }> => {
    const scheduler = w.make(accounts, vaults);
    await settle();
    try {
      return snapshotSaid(await scheduler.takeNow());
    } finally {
      scheduler.dispose();
    }
  };

  assert.deepEqual(await said({ a1: 'ONE', a2: 'TWO' }), { done: true, text: 'Vault snapshot taken.' });
  assert.deepEqual(w.written.map((one) => one.content), ['ONE', 'TWO']);
  assert.deepEqual(await said({ a1: 'ONE', a2: '' }), {
    done: false,
    text: 'Vault snapshot taken for me@corp.com. Not for work@corp.com: nothing has been synced yet, so there is nothing to snapshot. Run "Sync Now (NAS)" first.',
  });
  assert.match((await said({})).text, /^No snapshot was taken\. me@corp\.com: no sync location is set.* work@corp\.com: no sync location /);
  assert.equal((await said({}, [])).text, 'No snapshot was taken. No account is signed in.');
  assert.equal(w.warnings.length, 0, 'the answer of the command is the one message');
});

test('a vault that cannot be read, a missing folder and a pass still running are all told to the person who asked (#611)', async () => {
  const broken = world({ backupLocation: '/mnt/snap', backupIntervalHours: 0 });
  const scheduler = broken.make([A, B], { a1: 'ONE', get a2(): string { throw new Error('folder unreachable'); } });
  await settle();
  const [first, second] = await Promise.all([scheduler.takeNow(), scheduler.takeNow()]);
  scheduler.dispose();
  assert.deepEqual(first, { written: ['me@corp.com'], notFor: ['work@corp.com: folder unreachable.'] });
  assert.match(snapshotSaid(second).text, /^No snapshot was taken\. Another snapshot is still being written/);

  const nowhere = world({ backupIntervalHours: 0 });
  const idle = nowhere.make([A], { a1: 'ONE' });
  assert.match(snapshotSaid(await idle.takeNow()).text, /^No snapshot was taken\. me@corp\.com: no snapshot folder is set/);
  idle.dispose();
});

test('old snapshots that cannot be removed do not turn a written one into "no snapshot" (#611)', async () => {
  const w = world({ backupLocation: '/mnt/snap', backupIntervalHours: 0 }, { readDirectory: () => Promise.reject(new Error('listing refused')) });
  const scheduler = w.make([A], { a1: 'ONE' });
  await settle();
  assert.deepEqual(await scheduler.takeNow(), { written: ['me@corp.com'], notFor: [] });
  assert.match(w.warnings.join(), /the snapshot was written, but old ones could not be removed: listing refused/);
  scheduler.dispose();

  const full = world({ backupLocation: '/mnt/snap', backupIntervalHours: 0 }, { writeFile: () => Promise.reject(new Error('no space left')) });
  const other = full.make([A], { a1: 'ONE' });
  assert.deepEqual(await other.takeNow(), { written: [], notFor: ['me@corp.com: no space left.'] });
  other.dispose();
});
