import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { encryptJsonWrapped } from '../cryptoUtils';
import { wrapWithPin, wrapWithRecoveryCode } from '../keyWrap';
import { SECRET_KINDS } from '../secretMaps';
import type { StoredAccount } from '../types';
import { entry, fill, KINDS, read, whole, WHOLE, write } from './restoreValues';
import { computer, emptyDisk, type Computer } from './restoreWorld';

/**
 * A vault comes back from a file on a computer that has nothing else, as after a reinstall of Windows (#632).
 *
 * <p>The sign-in is answered by the test: that a real one works after a reinstall is not shown here.</p>
 */

const ACCOUNT: StoredAccount = { accountId: 'acct-1', email: 'me@example.com', provider: 'microsoft' };
const ACC = ACCOUNT.accountId;
const PIN = 'invented pin for a test';

/** The old computer, with the whole invented vault on it. */
async function oldComputer(): Promise<Computer> {
  const pc = await computer(ACCOUNT);
  await pc.storage.upsertAccount(ACCOUNT);
  await fill(pc.storage, ACC);
  return pc;
}

async function holdsEverything(pc: Computer): Promise<void> {
  assert.deepEqual(pc.errors, []);
  assert.deepEqual(pc.storage.getAccounts().map((a) => a.accountId), [ACC]);
  assert.deepEqual(await whole(pc.storage, ACC), WHOLE);
}

/** The file that sync keeps, and a dated snapshot, which is a copy of its bytes: a PIN and a printed code open it. */
function syncFile(payload: unknown, pin = PIN): string {
  const master = randomBytes(32);
  const wraps = [wrapWithPin(master, ACC, pin, 1), wrapWithRecoveryCode(master, randomBytes(32), 1)];
  return encryptJsonWrapped(payload, master, wraps, ACCOUNT);
}

test('the values of this test are every kind the vault stores', () => {
  assert.deepEqual([...KINDS].sort(), SECRET_KINDS.map((k) => k.bundleKey).sort());
});

test('a sync file or a snapshot brings every value to an empty computer, and they are there after a restart', async () => {
  const file = syncFile(await (await oldComputer()).storage.exportBundle(ACC));
  const disk = emptyDisk();

  await (await computer(ACCOUNT, disk)).restore(file, PIN);

  await holdsEverything(await computer(ACCOUNT, disk));
});

test('Backup to NAS brings every value to an empty computer under its own PIN', async () => {
  const file = await (await oldComputer()).backup(PIN);
  const pc = await computer(ACCOUNT);

  await pc.restore(file, PIN);

  await holdsEverything(pc);
});

test('a file that version 0.35.0 wrote still opens', async () => {
  const file = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'test', 'fixtures', 'backup', 'backup-0.35.0.json'), 'utf8');
  const pc = await computer(ACCOUNT);

  await pc.restore(file, PIN);

  assert.deepEqual(pc.errors, []);
  assert.deepEqual(pc.storage.getNodes(ACC).map((n) => [n.name, n.details?.host]), [['Servers', undefined], ['web-1', 'web-1.example.com'], ['orders', undefined]]);
  assert.equal(await read(pc.storage, ACC, 'passwords', 'web-1'), 'pa55 wörd');
  assert.equal(await read(pc.storage, ACC, 'notes', 'web-1'), 'first line\nsecond line');
  assert.equal(await read(pc.storage, ACC, 'dbConnections', 'orders'), 'postgres://reader:secret@db.example/app');
});

/** Each way a restore can be refused. `press` and `signedIn` are what the person does. */
const REFUSED: Record<string, { file?: (good: string) => string; typed?: string[]; signedIn?: string; press?: string }> = {
  'a wrong PIN': { typed: ['not the pin at all'] },
  'no PIN': { typed: [] },
  'an altered file': { file: (good) => alter(good) },
  'a file that is cut short': { file: (good) => good.slice(0, good.length / 2) },
  'another account signed in with the same address': { signedIn: 'acct-2' },
  'a cancel at the question about replacing': { press: undefined },
};

/** One character of the sealed payload changed. */
function alter(good: string): string {
  const envelope = JSON.parse(good) as { data: string };
  return JSON.stringify({ ...envelope, data: (envelope.data.startsWith('A') ? 'B' : 'A') + envelope.data.slice(1) });
}

for (const [name, { file = (good: string): string => good, typed = [PIN], ...person }] of Object.entries(REFUSED)) {
  test(`a restore refused by ${name} leaves the vault as it was`, async () => {
    const pc = await computer(ACCOUNT);
    await pc.storage.upsertAccount(ACCOUNT);
    await pc.storage.addNode(ACC, entry('mine'));
    await write(pc.storage, ACC, 'passwords', 'mine', 'kept');
    Object.assign(pc, { press: 'Replace', ...person });

    await pc.restore(file(await (await oldComputer()).backup(PIN)), ...typed);

    assert.deepEqual(pc.storage.getNodes(ACC).map((n) => n.id), ['mine']);
    assert.equal(await read(pc.storage, ACC, 'passwords', 'mine'), 'kept');
  });
}

/** An open window: today's vault was unlocked in it, and its PIN is saved. */
async function openWindow(): Promise<{ pc: Computer; today: string }> {
  const pc = await computer(ACCOUNT);
  const today = syncFile({ nodes: [], passwords: {} });
  await pc.keys.savePin(ACCOUNT, PIN);
  assert.ok(await pc.keys.unlock(ACCOUNT, today, { interactive: true, ownVault: true }));
  return { pc, today };
}
const OLD_PIN = 'the pin of last year';

test('an open window restores a file from before the key and the PIN were changed, and keeps the key and the PIN of today', async () => {
  const { pc, today } = await openWindow();

  await pc.restore(syncFile(await (await oldComputer()).storage.exportBundle(ACC), OLD_PIN), OLD_PIN);

  await holdsEverything(pc);
  assert.equal(await pc.keys.storedPin(ACCOUNT), PIN);
  assert.ok(await pc.keys.unlock(ACCOUNT, today, { interactive: false, ownVault: true }), 'the vault of today no longer opens');
});

test('an open window refuses an altered file from before the key was changed', async () => {
  const { pc } = await openWindow();
  const file = JSON.parse(syncFile({ nodes: [], passwords: {} }, OLD_PIN)) as { wraps: unknown[] };

  await pc.restore(JSON.stringify({ ...file, wraps: file.wraps.slice(0, 1).concat({ ...(file.wraps[1] as object), createdAt: 2 }) }), OLD_PIN);

  assert.match(pc.errors.join(), /altered outside/);
});

/** A computer whose system keychain was reset under a vault of these accounts. */
async function keychainReset(...accounts: StoredAccount[]): Promise<Computer> {
  const disk = emptyDisk();
  const before = await computer(ACCOUNT, disk);
  for (const account of accounts) {
    await before.storage.upsertAccount(account);
    await before.storage.addNode(account.accountId, entry('lost', {}, null));
  }
  disk.keychain.clear();
  const pc = await computer(ACCOUNT, disk);
  assert.match(pc.storage.metadataFault ?? '', /keychain was reset/);
  return pc;
}

test('a restore after the keychain was reset ends the fault, so sync goes on without a restart; a new entry alone does not', async () => {
  const pc = await keychainReset(ACCOUNT);
  await pc.storage.addNode(ACC, entry('new', {}, null));
  assert.match(pc.storage.metadataFault ?? '', /keychain was reset/);
  pc.press = 'Replace';

  await pc.restore(syncFile(await (await oldComputer()).storage.exportBundle(ACC)), PIN);

  await holdsEverything(pc);
  assert.equal(pc.storage.metadataFault, undefined);
});

test('a restore of one account leaves the fault of another', async () => {
  const pc = await keychainReset(ACCOUNT, { ...ACCOUNT, accountId: 'acct-2', email: 'other@example.com' });

  await pc.restore(syncFile({ nodes: [], passwords: {} }), PIN);

  assert.deepEqual(pc.errors, []);
  assert.match(pc.storage.metadataFault ?? '', /keychain was reset/);
});

test('a copy from before 0.20 keeps its notes, which stood in the entry itself', async () => {
  const pc = await computer(ACCOUNT);

  await pc.restore(syncFile({ nodes: [entry('old', { notes: 'an old note' }, null)], passwords: {} }), PIN);

  assert.equal(await read(pc.storage, ACC, 'notes', 'old'), 'an old note');
});

test('a file whose notes, configs or fields are not text is refused before anything is written', async () => {
  for (const kind of ['notes', 'configs', 'fields', 'seconds', 'images'] as const) {
    const pc = await computer(ACCOUNT);

    await pc.restore(syncFile({ nodes: [entry('e')], passwords: { e: 'p' }, [kind]: { e: 5 } }), PIN);

    assert.match(pc.errors.join(), /does not match the expected schema/, kind);
    assert.equal(await read(pc.storage, ACC, 'passwords', 'e'), undefined, kind);
  }
});
