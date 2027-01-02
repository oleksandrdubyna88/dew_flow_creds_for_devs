import * as assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { encryptJson, encryptJsonWrapped } from '../cryptoUtils';
import { OPEN_RECORD_KEY, formatRecord, parseRecord, recentEnough, stricterMinutes } from '../lockRecord';
import { ASK_PREFIX, BOX_PREFIX, accountHash, openBox, sealFor } from '../keyPassing';
import { wrapWithPin, wrapWithRecoveryCode } from '../keyWrap';
import { generateRecoveryCode } from '../recoveryCode';
import { SharedLock } from '../sharedLock';
import { LockState } from '../lockState';
import { Computer, Window, computer, keyOnlyVault, settled } from './sharedWindows';
import { ACCOUNT, PIN, vaultWithTwoWraps } from './vaultKeysWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * One lock and one unlock for every VS Code window of this computer (#464), on real `VaultKeys` over one real stamp file and a storage
 * that is as late as the measured one (`sharedWindows.ts`). What two real VS Code windows add to this is the owner's hand check.
 */
const MINUTE = 60_000;
const OWN = { interactive: true, ownVault: true } as const;
const types = (text: string | undefined) => (): Promise<string | undefined> => Promise.resolve(text);

/** Two windows that are open because the PIN was typed in the first one. */
async function twoOpen(pc: Computer): Promise<{ A: Window; B: Window; content: string }> {
  const { content } = vaultWithTwoWraps();
  const A = await pc.open(types(PIN));
  const B = await pc.open();
  assert.ok(await A.keys.unlock(ACCOUNT, content, OWN));
  await settled();
  assert.deepEqual([A.keys.isLocked(), B.keys.isLocked()], [false, false], 'the fixture: both are open');
  return { A, B, content };
}

test('an unlock by PIN in one window opens the others without asking anybody, and a window opened later too', async (t) => {
  const pc = computer(t);
  const { B } = await twoOpen(pc);
  const C = await pc.open();

  assert.deepEqual(B.unlocks, [true], 'B followed, and what waits for an unlock (a Remote Bridge) was told once');
  assert.equal(C.keys.isLocked(), false);
  assert.equal(B.asked() + C.asked(), 0);
});

test('a lock in one window locks the others before any message reaches them, and outlives a restart', async (t) => {
  const pc = computer(t);
  const { A, B, content } = await twoOpen(pc);
  assert.ok(await B.keys.unlock(ACCOUNT, content, { interactive: false, ownVault: true }), 'the fixture: B opened the vault with the saved PIN');
  const held = B.cache.get(ACCOUNT.accountId);

  A.keys.lock();

  assert.equal(B.keys.isLocked(), true, 'B asked the disk, not its memory');
  assert.deepEqual(B.locks, ['elsewhere'], 'and what follows a lock was told once');
  assert.equal(B.cache.size, 0);
  assert.ok(held?.masterKey.every((byte) => byte === 0), 'the key B held is zeroed');
  await settled();
  assert.equal((await pc.open()).keys.isLocked(), true, 'a new window starts locked: the record names the stamp before the lock');
  assert.equal(await B.keys.unlock(ACCOUNT, content, { interactive: false }), undefined, 'the saved PIN opens nothing after a lock');
});

/** Every road that waits for something while it opens a vault, and what it waits for. */
const legacy = (): string => encryptJson({ nodes: [] }, ACCOUNT.accountId + PIN, ACCOUNT);
const ROADS: readonly (readonly [string, (window: Window) => Promise<unknown>])[] = [
  ['the typed PIN', (w) => w.keys.unlock(ACCOUNT, vaultWithTwoWraps().content, OWN)],
  ['the security key', (w) => w.keys.unlock(ACCOUNT, keyOnlyVault().content, OWN)],
  ['the PIN of an old vault', (w) => w.keys.unlock(ACCOUNT, legacy(), OWN)],
];
for (const [road, unlock] of ROADS) {
  test(`a lock that arrives while a person is asked wins: ${road}`, async (t) => {
    const pc = computer(t);
    const other = await pc.open();
    const A = await pc.open(async () => {
      other.keys.lock();
      return PIN;
    });
    assert.equal(await unlock(A), undefined);
    await settled();
    assert.equal(A.keys.isLocked(), true);
    assert.equal(A.cache.size, 0, 'no key is kept');
    assert.deepEqual([...pc.stored.keys()], [], 'no PIN is saved and no record stored');
    assert.deepEqual(A.news, ['lock-arrived'], 'and the person reads why');
  });
}

test('a lock while an old vault is upgraded keeps no key, and one while a PIN is asked in an open window saves none', async (t) => {
  const pc = computer(t);
  const { A, B } = await twoOpen(pc);
  const upgrade = A.keys.encrypt({ nodes: [] }, { version: 1, passphrase: ACCOUNT.accountId + PIN, pin: PIN }, { ...ACCOUNT, accountId: 'acct-2' }, undefined);
  B.keys.lock();
  assert.ok(await upgrade, 'the file is still written');
  assert.equal(A.cache.size, 0, 'but its key is not kept');

  const open = await pc.open(async () => {
    B.keys.lock();
    return PIN;
  });
  open.keys.unlockWithNothingToCheck();
  assert.equal(await open.keys.unlock({ ...ACCOUNT, accountId: 'acct-3' }, legacy(), OWN), undefined);
  assert.equal([...pc.stored.keys()].some((key) => key.endsWith('acct-3')), false);
});

test('what proves nobody opens its own window only, and using that window opens no other', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  for (const [road, unlock] of [
    ['a new PIN where no account has a vault', (w: Window) => { w.keys.noVaultAnywhere = () => Promise.resolve(true); return w.keys.unlock(ACCOUNT, undefined, OWN); }],
    ['no vault at all', async (w: Window) => w.keys.unlockWithNothingToCheck()],
  ] as const) {
    const pc = computer(t);
    const [A, B] = [await pc.open(types(PIN)), await pc.open()];
    await unlock(A);
    t.mock.timers.tick(2 * MINUTE);
    A.keys.noteUserActivity();
    await settled();
    assert.deepEqual([A.keys.isLocked(), B.keys.isLocked()], [false, true], road);
    assert.equal(pc.stored.has(OPEN_RECORD_KEY), false, road);
  }
});

test('the rule: which last use keeps the vaults open', () => {
  const now = Date.UTC(2026, 11, 30, 9);
  const table: readonly (readonly [number, number, boolean, string])[] = [
    [now, 60, true, 'used now'],
    [now - 60.5 * MINUTE, 60, true, 'the record may be a minute behind'],
    [now - 61 * MINUTE, 60, false, 'too old'],
    [now - 10_000 * MINUTE, 0, true, '0 is no idle lock'],
    [now + MINUTE, 60, true, 'a clock a little ahead'],
    [now + 3 * MINUTE, 60, false, 'from the future'],
    [now + 3 * MINUTE, 0, false, 'from the future, without an idle lock'],
  ];
  for (const [usedAt, minutes, open, why] of table) {
    assert.equal(recentEnough(usedAt, now, minutes), open, why);
  }
  assert.deepEqual(parseRecord(formatRecord({ stamp: '7:8:id', usedAt: 5, minutes: 0.5 })), { stamp: '7:8:id', usedAt: 5, minutes: 1 });
  assert.deepEqual([stricterMinutes(60, 720), stricterMinutes(720, 0), stricterMinutes(0, 60), stricterMinutes(0, -1)], [60, 720, 60, 0]);
  for (const bad of [undefined, '', '1 a', '1 a 5', '2 a 5 60', '1 a b 5 60', '1 a 5 60 ', '1 a -5 60', '1 a 5 -60', '1 a 1e9 60']) {
    assert.equal(parseRecord(bad), undefined, String(bad));
  }
});

test('an old record opens nothing: one that expired is voided at a start, one from before a lock stays dead', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { A } = await twoOpen(pc);
  const record = pc.stored.get(OPEN_RECORD_KEY) as string;
  t.mock.timers.tick(722 * MINUTE);

  const C = await pc.open();

  assert.equal(C.keys.isLocked(), true);
  assert.equal(A.keys.isLocked(), true, 'and the windows left open since then are locked with it');
  t.mock.timers.setTime(Date.UTC(2026, 11, 30, 9)); // even with the clock back, and the old copy of the storage put back
  pc.stored.set(OPEN_RECORD_KEY, record);
  assert.equal((await pc.open()).keys.isLocked(), true);
});

test('a window that woke up does not lock windows in use; when nobody used them the idle lock is due', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { A, B } = await twoOpen(pc);
  t.mock.timers.tick(700 * MINUTE);
  A.keys.noteUserActivity();
  // B slept: no event has reached it yet when it first asks.
  t.mock.timers.tick(30 * MINUTE);
  assert.equal(await B.keys.surelyDueForAutoLock(720), false, 'A was used half an hour ago');

  t.mock.timers.tick(722 * MINUTE);
  assert.equal(await B.keys.surelyDueForAutoLock(720), true);
});

test('a use that comes when the idle lock is due locks, instead of waking the vaults up', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { A, B } = await twoOpen(pc);
  const { wireIdleLock } = loadWithVscode<typeof import('../vaultLockWiring')>('../vaultLockWiring', { workspace: { getConfiguration: () => ({ get: <T>(_k: string, d: T): T => d }) } });
  let locked = 0;
  const idle = wireIdleLock(A.keys, () => {
    locked += 1;
    A.keys.lock();
  });
  t.after(() => idle.dispose());
  t.mock.timers.tick(722 * MINUTE);

  A.keys.noteUserActivity();
  A.keys.noteUserActivity();
  await settled(400);

  assert.deepEqual([A.keys.isLocked(), B.keys.isLocked(), locked], [true, true, 1], 'two clicks lock once');
});

test('a record that is gone locks the windows that were open under it, and a later use makes no new one', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { A, B } = await twoOpen(pc);
  pc.remove(OPEN_RECORD_KEY);
  await settled();
  t.mock.timers.tick(2 * MINUTE);
  A.keys.noteUserActivity();
  await settled();

  assert.deepEqual([A.keys.isLocked(), B.keys.isLocked()], [true, true]);
  assert.equal(pc.stored.has(OPEN_RECORD_KEY), false);
});

const POSIX_OWNER = { skip: process.platform === 'win32' || process.getuid?.() === 0 };

test('a lock that cannot be told locks this window for good and takes the record away', POSIX_OWNER, async (t) => {
  const pc = computer(t);
  (await pc.open()).keys.unlockWithNothingToCheck(); // makes the stamp, so that it can be write-protected before the record names it
  fs.chmodSync(pc.stampFile, 0o400);
  const { A, content } = await twoOpen(pc);
  fs.chmodSync(path.dirname(pc.stampFile), 0o500);
  const record = pc.stored.get(OPEN_RECORD_KEY) as string;

  A.keys.lock();
  assert.deepEqual(A.news, ['others-not-locked']);
  pc.put(OPEN_RECORD_KEY, record); // a refresh of another window that was on its way
  await settled();
  assert.equal(A.keys.isLocked(), true, 'the record names the very stamp this lock could not change');

  assert.ok(await A.keys.unlock(ACCOUNT, content, OWN), 'a person still opens it');
});

test('an unlock that cannot be told opens its own window and says so', async (t) => {
  const pc = computer(t);
  const [A, B] = [await pc.open(types(PIN)), await pc.open()];
  pc.failStoresOf = OPEN_RECORD_KEY;
  assert.ok(await A.keys.unlock(ACCOUNT, vaultWithTwoWraps().content, OWN));
  await settled();
  assert.deepEqual([A.keys.isLocked(), B.keys.isLocked(), A.news], [false, true, ['others-not-opened']]);
});

test('one touch is enough: a window without the key gets it from one that has it, and nothing stored holds it', async (t) => {
  const pc = computer(t);
  const [A, B] = [await pc.open(), await pc.open()];
  const { content, master } = keyOnlyVault();
  const everStored: string[] = [];
  pc.onStore = (value) => void everStored.push(value);
  assert.ok(await A.keys.unlock(ACCOUNT, content, OWN));
  await settled();

  const key = await B.keys.unlock(ACCOUNT, content, { interactive: false });

  assert.ok(key?.version === 2 && key.masterKey.equals(master));
  assert.deepEqual([A.touched(), B.touched()], [1, 0]);
  await settled();
  assert.deepEqual([...pc.stored.keys()], [OPEN_RECORD_KEY], 'the request and the answer are gone');
  assert.ok(everStored.length >= 3, 'the fixture: record, request and answer were stored');
  for (const form of [master.toString('latin1'), master.toString('hex'), master.toString('base64'), master.toString('base64url')]) {
    assert.equal(everStored.some((value) => value.includes(form)), false);
  }
});

test('the key of a vault bound to an organisation is not passed: nobody asks for it and nobody answers', async (t) => {
  const pc = computer(t);
  const binding = { key: Buffer.alloc(32, 7), fingerprint: '0123456789abcdef' };
  const [A, B] = [await pc.open(), await pc.open()];
  [A, B].forEach((one) => (one.keys.loginKeys = { resolve: () => Promise.resolve(binding) }));
  const { content } = keyOnlyVault(binding);
  assert.ok(await A.keys.unlock(ACCOUNT, content, OWN));
  await settled();
  const seen: string[] = [];
  pc.onStore = (_value, key) => void seen.push(key);

  assert.equal(await B.keys.unlock(ACCOUNT, content, { interactive: false }), undefined);
  assert.equal(seen.length, 0, 'B did not ask');
  await B.keys.unlock(ACCOUNT, keyOnlyVault().content, { interactive: false }); // B asks for the same account with an unbound file
  assert.equal(seen.some((key) => key.startsWith(BOX_PREFIX)), false, 'and A gave no answer');
});

test('a passed key is taken only for the file it opens, and only while no lock came', async (t) => {
  const pc = computer(t);
  const [A, B] = [await pc.open(), await pc.open()];
  assert.ok(await A.keys.unlock(ACCOUNT, keyOnlyVault().content, OWN));
  await settled();
  assert.equal(await B.keys.unlock(ACCOUNT, keyOnlyVault().content, { interactive: false }), undefined, 'another vault, another key');
  assert.equal(B.cache.size, 0);

  const { content } = keyOnlyVault();
  const [C, D] = [await pc.open(), await pc.open()];
  assert.ok(await C.keys.unlock({ ...ACCOUNT, accountId: 'acct-2' }, content, OWN));
  await settled();
  pc.onStore = (_value, key) => {
    if (key.startsWith(BOX_PREFIX)) {
      A.keys.lock();
    }
  };
  assert.equal(await D.keys.unlock({ ...ACCOUNT, accountId: 'acct-2' }, content, { interactive: false }), undefined);
  assert.equal(D.cache.size, 0);
  assert.equal([...pc.stored.keys()].some((key) => key.startsWith(ASK_PREFIX)), false, 'the request ended with the lock');
});

test('extension.ts joins this window to the others, and hangs the idle lock on the shared answer', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');
  for (const call of [/^\s*const lockLink = wireSharedLock\(\{ secrets: context\.secrets, vaultKeys, blocked,/m, /^\s*context\.subscriptions\.push\(lockLink, wireIdleLock\(vaultKeys, lockNow\)\);/m]) {
    assert.match(source, call);
  }
});

test('a lock while the recovery code is asked wins, although the code is right', async (t) => {
  const pc = computer(t);
  const other = await pc.open();
  const code = generateRecoveryCode();
  const master = randomBytes(32);
  const content = encryptJsonWrapped({ nodes: [] }, master, [wrapWithRecoveryCode(master, code.secret, Date.now())]);
  const A = await pc.open(async () => {
    other.keys.lock();
    return code.formatted;
  });
  await assert.rejects(A.keys.unlockWithRecoveryCode(ACCOUNT, content), /locked while you were unlocking/);
  await settled();
  assert.deepEqual([A.keys.isLocked(), A.cache.size, pc.stored.size], [true, 0, 0]);

  const B = await pc.open(types(code.formatted));
  assert.equal(typeof (await B.keys.unlockWithRecoveryCode(ACCOUNT, content)), 'object', 'the fixture: without a lock the same code opens it');
});

test('a key made in a locked window is not kept', async (t) => {
  const pc = computer(t);
  const { A, B } = await twoOpen(pc);
  B.keys.lock(); // while the caller was still reading what it is about to write
  await A.keys.encrypt({ nodes: [] }, { version: 1, passphrase: 'acct-2' + PIN, pin: PIN }, { ...ACCOUNT, accountId: 'acct-2' }, undefined);
  assert.equal(A.cache.size, 0);
});

test('a lock while the typed PIN is being stored takes the PIN and the key away again', async (t) => {
  const pc = computer(t);
  const [A, B] = [await pc.open(types(PIN)), await pc.open()];
  pc.onStore = (_value, key) => {
    if (key.includes('syncPin')) {
      B.keys.lock();
    }
  };
  assert.equal(await A.keys.unlock(ACCOUNT, vaultWithTwoWraps().content, OWN), undefined);
  await settled();
  assert.deepEqual([A.keys.isLocked(), A.cache.size, [...pc.stored.keys()]], [true, 0, []]);
});

test('an account that is deactivated while its PIN is asked is not opened', async (t) => {
  const pc = computer(t);
  let standing = '';
  const A = await pc.open(async () => {
    standing = 'deactivated';
    return PIN;
  });
  A.keys.standingOf = () => standing;
  assert.equal(await A.keys.unlock(ACCOUNT, vaultWithTwoWraps().content, OWN), undefined);
  assert.deepEqual([A.keys.isLocked(), A.cache.size], [true, 0]);
});

test('an account that is deactivated while its typed PIN is stored leaves neither the PIN nor its key', async (t) => {
  const pc = computer(t);
  let standing = '';
  const A = await pc.open(types(PIN));
  A.keys.standingOf = () => standing;
  pc.onStore = () => (standing = 'deactivated');
  assert.equal(await A.keys.unlock(ACCOUNT, vaultWithTwoWraps().content, OWN), undefined);
  assert.deepEqual([A.keys.isLocked(), A.cache.size, [...pc.stored.keys()]], [true, 0, []]);
});

test('a use that could not be stored is stored at the next one, so no other window locks this one in use', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { A } = await twoOpen(pc);
  t.mock.timers.tick(5 * MINUTE);
  pc.failStoresOf = OPEN_RECORD_KEY;
  A.keys.noteUserActivity();
  await settled();
  pc.failStoresOf = undefined;
  t.mock.timers.tick(1000);
  A.keys.noteUserActivity();
  await settled();
  assert.equal(parseRecord(pc.stored.get(OPEN_RECORD_KEY))?.usedAt, Date.now());
});

test('an unlock in an open window counts as a use in all of them', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { B } = await twoOpen(pc);
  const A = await pc.open();
  t.mock.timers.tick(719 * MINUTE);
  assert.ok(await A.keys.unlock({ ...ACCOUNT, accountId: 'acct-2' }, keyOnlyVault().content, OWN));
  await settled();
  t.mock.timers.tick(3 * MINUTE);
  assert.equal(await B.keys.surelyDueForAutoLock(720), false);
});

test('an expired record that cannot be voided is taken away, and the person is told', POSIX_OWNER, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  (await pc.open()).keys.unlockWithNothingToCheck(); // makes the stamp, to be write-protected before the record names it
  fs.chmodSync(pc.stampFile, 0o400);
  await twoOpen(pc);
  t.mock.timers.tick(722 * MINUTE);
  fs.chmodSync(path.dirname(pc.stampFile), 0o500);
  const C = await pc.open();
  await settled();
  assert.deepEqual([C.keys.isLocked(), C.news.includes('others-not-locked'), pc.stored.has(OPEN_RECORD_KEY)], [true, true, false]);
});

test('a window that bound the vault itself no longer passes its key on', async (t) => {
  const pc = computer(t);
  const [A, B] = [await pc.open(), await pc.open()];
  const { content, master } = keyOnlyVault();
  const key = await A.keys.unlock(ACCOUNT, content, OWN);
  assert.ok(key);
  await settled();
  const bound = [wrapWithPin(master, ACCOUNT.accountId, PIN, Date.now(), { key: Buffer.alloc(32, 7), fingerprint: '0123456789abcdef' })];
  await A.keys.encrypt({ nodes: [] }, key, ACCOUNT, undefined, bound);
  assert.equal(await B.keys.unlock(ACCOUNT, content, { interactive: false }), undefined, 'even to a window that still holds the old file');
});

test('a box opens only the request it was made for, whole and unchanged; an unsigned file takes no passed key', async (t) => {
  const pair = generateKeyPairSync('x25519');
  const ask = { publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), account: accountHash('acct-1'), stamp: '1:2:a', endsAt: 5 };
  const secret = randomBytes(32);
  const box = sealFor('id-1', ask, secret);
  assert.deepEqual(openBox('id-1', ask, pair.privateKey, box), secret);
  const flipped = Buffer.from(box.sealed, 'base64url');
  flipped[0] ^= 1;
  assert.equal(openBox('id-2', ask, pair.privateKey, box), undefined, 'another request');
  assert.equal(openBox('id-1', { ...ask, stamp: '1:2:b' }, pair.privateKey, box), undefined, 'another stamp');
  assert.equal(openBox('id-1', { ...ask, account: accountHash('acct-2') }, pair.privateKey, box), undefined, 'another account');
  assert.equal(openBox('id-1', ask, pair.privateKey, { ...box, sealed: flipped.toString('base64url') }), undefined, 'a changed box');

  const pc = computer(t);
  const [A, B] = [await pc.open(), await pc.open()];
  const { content } = keyOnlyVault();
  assert.ok(await A.keys.unlock(ACCOUNT, content, OWN));
  await settled();
  const { mac, ...unsigned } = JSON.parse(content) as Record<string, unknown>;
  assert.ok(mac, 'the fixture: the file is signed');
  assert.equal(await B.keys.unlock(ACCOUNT, JSON.stringify(unsigned), { interactive: false }).catch(() => undefined), undefined);
  assert.equal(B.cache.size, 0);
});

test('a window opened by a typed PIN still has the key, for a window that finds no saved PIN', async (t) => {
  const pc = computer(t);
  const { B, content } = await twoOpen(pc);
  pc.remove('credSshManager.syncPin.' + ACCOUNT.accountId);
  await settled();
  assert.ok(await B.keys.unlock(ACCOUNT, content, { interactive: false }));
  assert.equal(B.asked(), 0);
});

test('a window that has read the vault as bound passes its key on no more, and an old copy changes nothing', async (t) => {
  const pc = computer(t);
  const binding = { key: Buffer.alloc(32, 7), fingerprint: '0123456789abcdef' };
  const { content, master } = keyOnlyVault();
  const bound = encryptJsonWrapped({ nodes: [] }, master, [wrapWithPin(master, ACCOUNT.accountId, PIN, Date.now(), binding)]);
  const [B, C] = [await pc.open(), await pc.open()];
  assert.ok(await B.keys.unlock(ACCOUNT, content, OWN));
  await settled();
  assert.ok(await B.keys.unlock(ACCOUNT, bound, { interactive: false }), 'B reads the file another window has bound, with the key it holds');
  assert.ok(await B.keys.unlock(ACCOUNT, content, { interactive: false }));
  assert.equal(await C.keys.unlock(ACCOUNT, content, { interactive: false }), undefined);
});

test('a lock while a background cycle waits for its key gives it none', async (t) => {
  const pc = computer(t);
  const { A, B, content } = await twoOpen(pc);
  for (const file of [content, legacy()]) {
    await A.keys.unlock(ACCOUNT, content, OWN);
    await settled();
    const pending = B.keys.unlock(ACCOUNT, file, { interactive: false });
    A.keys.lock();
    assert.equal(await pending, undefined);
  }
});

/** The rule alone, over a stamp a test can change between two reads. */
function rule(stamp: () => string, record: string): { lock: SharedLock; heard: string[]; state: LockState } {
  const heard: string[] = [];
  const state = new LockState();
  const secrets = { get: () => Promise.resolve(record), store: () => Promise.resolve(), delete: () => Promise.reject(new Error('planted')) };
  const lock = new SharedLock(state, { stamp: { read: stamp, publish: () => { throw new Error('planted'); } }, secrets: secrets as never, now: Date.now, wait: () => Promise.resolve(), idleMinutes: () => 720 }, {
    closed: ({ by }) => void heard.push('closed ' + by), opened: () => void heard.push('opened'), othersNotLocked: () => undefined, othersNotOpened: () => undefined, unreadable: () => undefined,
  });
  return { lock, heard, state };
}

test('a lock between the two looks at the stamp is not told as an unlock', async () => {
  const reads = ['S1', 'S1', 'S2'];
  const { lock, heard, state } = rule(() => reads.shift() ?? 'S2', formatRecord({ stamp: 'S1', usedAt: Date.now(), minutes: 720 }));
  await lock.start();
  assert.equal(state.isLocked(), true);
  assert.deepEqual(heard.filter((one) => one === 'opened'), []);
});

test('a window locked while its stamp could not be read stays locked when the same stamp can be read again', async () => {
  let readable = true;
  const read = (): string => {
    if (!readable) {
      throw new Error('planted');
    }
    return 'S1';
  };
  const { lock, state } = rule(read, formatRecord({ stamp: 'S1', usedAt: Date.now(), minutes: 720 }));
  await lock.start();
  assert.equal(state.isLocked(), false, 'the fixture: open under S1');
  readable = false;
  lock.lock();
  readable = true;
  await lock.recordChanged();
  assert.equal(state.isLocked(), true);
});

test('auto-lock turned off while VS Code was closed revives no old record', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 9) });
  const pc = computer(t);
  const { A, B } = await twoOpen(pc);
  A.close();
  B.close();
  t.mock.timers.tick(722 * MINUTE);
  pc.idleMinutes = 0;
  assert.equal((await pc.open()).keys.isLocked(), true);
});

test('a PIN that nothing checks opens no locked window', async (t) => {
  const pc = computer(t);
  const wrong = await pc.open(types('made-up-1'));
  const PIN_KEY = 'credSshManager.syncPin.' + ACCOUNT.accountId;

  assert.equal(await wrong.keys.unlock(ACCOUNT, undefined, OWN), undefined, 'no file, and another account may have a vault');
  assert.equal(wrong.asked(), 0);
  let looks = 0;
  wrong.keys.noVaultAnywhere = () => Promise.resolve((looks += 1) === 1);
  assert.equal(await wrong.keys.unlock(ACCOUNT, undefined, OWN), undefined, 'a vault appeared while the PIN was typed');
  await assert.rejects(wrong.keys.unlock(ACCOUNT, legacy(), OWN));
  await assert.rejects(wrong.keys.unlock(ACCOUNT, 'not a vault', OWN));
  assert.equal(wrong.keys.isLocked(), true);

  const right = await pc.open(types(PIN));
  assert.ok(await right.keys.unlock(ACCOUNT, legacy(), OWN));
  await settled();
  assert.deepEqual([right.keys.isLocked(), wrong.keys.isLocked()], [false, false], 'the PIN that opens the old vault proves as much as any');
  assert.equal(pc.stored.has(PIN_KEY), false);
});

test('a file the person chose gives its key, and leaves a locked window locked, without its key and PIN', async (t) => {
  const pc = computer(t);
  const A = await pc.open(types(PIN));
  for (const file of [vaultWithTwoWraps().content, legacy()]) {
    assert.ok(await A.keys.unlock(ACCOUNT, file, { interactive: true }));
    assert.deepEqual([A.keys.isLocked(), A.cache.size, pc.stored.size], [true, 0, 0]);
  }
});
