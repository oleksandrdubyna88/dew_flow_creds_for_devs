import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { beforeEach, test } from 'node:test';
import * as ts from 'typescript';
import { openRevision } from '../historyPin';
import type { Revision } from '../revisionHistory';
import { forgetPinsOnLockOrSignOut } from '../lockNow';
import { forgetAllAttempts } from '../pinAttempts';
import { openStored, type PinGate } from '../pinGate';
import { forgetAllPins, grantCount, grantPin, grantedOpener, pinEpoch } from '../pinSession';
import { lockSecret } from '../secretEnvelope';
import type { StorageManager } from '../storageManager';
import { stored } from '../storedSecret';
import type { TreeNode } from '../types';
import { ACCOUNT as WORLD_ACCOUNT, PIN as WORLD_PIN, clickVscode, memoryStorage, seedEntry, sinks } from './pinWorld';
import { sharedMemento, sharedSecrets, storageManagerOver, twoWindows } from './twoWindowsWorld';
import { ACCOUNT, PIN, keysHolding, vaultWithTwoWraps } from './vaultKeysWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * A vault lock forgets every entry-PIN grant, and so does a sign-out (#446).
 *
 * <p>`pinSession` promised it — "the vault's own lock is the timer that matters" — but `forgetAllPins` had no caller
 * outside the tests: after a lock and an unlock, a PIN-protected entry opened again without asking for its PIN. The
 * forgetting hangs on `VaultKeys.onDidLock`, which every lock road fires (the SSH windows and the open forms hang on
 * it too), and on the storage's account-removal change, because *Sign Out / Remove Account* removes an account
 * without locking anything. Every test below runs a REAL `VaultKeys`; the sign-out tests a real `StorageManager`.</p>
 */

const ENTITY = 'e1';
const OTHER_ACCOUNT = 'acct-2';
const SECRET = 'hunter2';

/** Nothing this file subscribed may fail; a fault logged by it fails the test that caused it. */
const faults: string[] = [];
const LOG = { warn: (source: string, message: string): void => void faults.push(`${source}: ${message}`) };

/** A storage that never changes, and finds nothing when it looks at other windows: the lock tests remove no account. */
const QUIET_STORAGE = { onDidChangeProfile: () => () => undefined, catchUpWithOtherWindows: () => undefined };

/** Every subscription a test made, ended before the next test — the look a subscription installs is module state. */
const live: { dispose(): void }[] = [];
const subscribed = <T extends { dispose(): void }>(subscription: T): T => {
  live.push(subscription);
  return subscription;
};

beforeEach(() => {
  live.splice(0).forEach((subscription) => subscription.dispose());
  forgetAllPins();
  forgetAllAttempts();
  faults.length = 0;
});

/** A real `VaultKeys` whose interactive unlock is answered with `PIN`, and the subscription `extension.ts` makes. */
async function lockRig() {
  const { keys } = await keysHolding(undefined, PIN);
  const subscription = subscribed(forgetPinsOnLockOrSignOut(keys, QUIET_STORAGE, LOG));
  return { keys, subscription };
}

/** One PIN-protected value under `PIN`, sealed once per process: scrypt costs about a second. */
let sealed: Promise<string> | undefined;
const protectedValue = (): Promise<string> => (sealed ??= lockSecret(SECRET, ACCOUNT.accountId, PIN));

/** A door that counts its boxes and answers each with the right PIN. */
function countingGate(): { gate: PinGate; boxes: () => number } {
  let boxes = 0;
  const gate: PinGate = {
    accountId: ACCOUNT.accountId,
    entityId: ENTITY,
    entryName: 'prod-db',
    ask: () => {
      boxes += 1;
      return Promise.resolve(PIN);
    },
  };
  return { gate, boxes: () => boxes };
}

test('grant, lock, unlock: the entry asks for its PIN again', async () => {
  const { keys } = await lockRig();
  const { gate, boxes } = countingGate();
  const value = stored(await protectedValue());

  assert.deepEqual(await openStored(value, gate), { kind: 'value', value: SECRET });
  assert.deepEqual(await openStored(value, gate), { kind: 'value', value: SECRET });
  assert.equal(boxes(), 1, 'the control: an unlocked window asks once and then uses the grant');

  keys.lock();
  const unlocked = await keys.unlock(ACCOUNT, vaultWithTwoWraps().content, { interactive: true });
  assert.notEqual(unlocked, undefined, 'the fixture really unlocks the vault');

  assert.deepEqual(await openStored(value, gate), { kind: 'value', value: SECRET });
  assert.equal(boxes(), 2, 'after a lock and an unlock the entry opened with the PIN the window remembered from before the lock');
  assert.deepEqual(faults, []);
});


/**
 * Two real windows of one profile and an account holding one entry. The subscription is window A's — this window's
 * `pinSession`; window B is another extension host, whose own grants this process does not hold.
 */
async function signOutRig() {
  const { a, b } = twoWindows<StorageManager>();
  const { keys } = await keysHolding(undefined);
  const subscriptions = [subscribed(forgetPinsOnLockOrSignOut(keys, a, LOG))];
  const node: TreeNode = { id: ENTITY, name: 'prod-db', type: 'entity', parentId: null, details: { id: ENTITY, name: 'prod-db', isSshEnabled: false, kind: 'credential' } };
  await a.upsertAccount(ACCOUNT);
  await a.addNode(ACCOUNT.accountId, node);
  a.catchUpWithOtherWindows(); // the first look is behind us: what it finds afterwards is news
  b.catchUpWithOtherWindows();
  return { a, b, node, subscriptions };
}

test('Sign Out / Remove Account forgets the grants, though it locks nothing', async () => {
  const { a } = await signOutRig();
  grantPin(ACCOUNT.accountId, ENTITY, PIN, pinEpoch());
  grantPin(OTHER_ACCOUNT, 'e2', 'another-pin', pinEpoch());

  await a.removeAccount(ACCOUNT.accountId); // what the command does after its confirmations

  assert.equal(grantCount(), 0, 'a removed account left an entry-PIN grant behind it');
  assert.deepEqual(faults, []);
});

test('an entry of an account another window removed never opens with a remembered PIN: reading the grant looks first', async () => {
  // CodeRabbit on #448: until this window looked (Refresh, a sync cycle), the grant of an account removed elsewhere
  // was still handed out. Reading it now takes the same look the SSH agent takes before a listing.
  const { b } = await signOutRig();
  grantPin(ACCOUNT.accountId, ENTITY, PIN, pinEpoch()); // window A's grant, from before the removal

  await b.removeAccount(ACCOUNT.accountId); // nothing in window A has looked since

  assert.equal(grantedOpener(ACCOUNT.accountId, ENTITY), undefined, "the grant of an account another window removed was handed out before this window looked");
  assert.equal(grantCount(), 0, 'the look forgot every grant, as a removal heard any other way does');
});

test('a look at other windows that throws fails closed: the grant is not handed out, and the fault is logged', async () => {
  const blind = { ...QUIET_STORAGE, catchUpWithOtherWindows: () => assert.fail('the memento could not be read') };
  subscribed(forgetPinsOnLockOrSignOut((await keysHolding(undefined)).keys, blind, LOG));
  grantPin(ACCOUNT.accountId, ENTITY, PIN, pinEpoch());

  assert.equal(grantedOpener(ACCOUNT.accountId, ENTITY), undefined, 'a grant was handed out though nobody could tell whether its account still exists');
  assert.equal(faults.length, 1);
  assert.match(faults[0], /^pin: other windows' changes could not be read.*the memento could not be read/);
});

/** A keychain whose deletes refuse — a removal that fails part-way, before its last change is told. */
function refusingDeletes(): object {
  const { api } = sharedSecrets();
  return { ...api, delete: () => Promise.reject(new Error('the keychain refused the delete')) };
}

test('a removal that fails part-way forgets every grant before its error reaches the caller: it fails closed', async () => {
  const storage = storageManagerOver<StorageManager>(sharedMemento().api, refusingDeletes());
  subscribed(forgetPinsOnLockOrSignOut((await keysHolding(undefined)).keys, storage, LOG));
  await storage.upsertAccount(ACCOUNT);
  await storage.addNode(ACCOUNT.accountId, { id: ENTITY, name: 'prod-db', type: 'entity', parentId: null, details: { id: ENTITY, name: 'prod-db', isSshEnabled: false, kind: 'credential' } });
  await storage.setPassword(ACCOUNT.accountId, ENTITY, stored('a value the wipe must delete'));
  grantPin(ACCOUNT.accountId, ENTITY, PIN, pinEpoch());
  const before = pinEpoch();

  await assert.rejects(() => storage.removeAccount(ACCOUNT.accountId), /the keychain refused the delete/);

  assert.equal(grantCount(), 0, 'a removal that failed part-way left the grants in place');
  assert.notEqual(pinEpoch(), before, 'and a PIN box open across it could still store its grant');
});

test('a first PIN typed into a box open across a lock is not used: firstPinFor answers undefined, as for a cancelled PIN', async () => {
  // CodeRabbit on #448: the grant was refused, but the PIN was still returned, and Edit, a share update and a
  // version restore sealed the new value with it after the lock.
  assert.equal(await firstPinTyped(() => (require('../pinSession') as typeof import('../pinSession')).forgetAllPins()), undefined);
});

test('the control: a first PIN nothing interrupts is returned', async () => {
  assert.equal(await firstPinTyped(() => undefined), WORLD_PIN);
});

/** `firstPinFor` on an empty entry at the root, its box answered with `WORLD_PIN` after `meanwhile` ran. */
async function firstPinTyped(meanwhile: () => void): Promise<string | undefined> {
  const s = sinks();
  const stub = clickVscode([], s);
  (stub.window as Record<string, unknown>).showInputBox = () => {
    meanwhile(); // the pinSession the loaded module holds: required at the moment the box is answered
    return Promise.resolve(WORLD_PIN);
  };
  const storage = memoryStorage(stub);
  await seedEntry(storage, { id: 'empty', name: 'empty', isSshEnabled: false, kind: 'credential' }, {});
  const { firstPinFor } = loadWithVscode<typeof import('../pinOnCreate')>('../pinOnCreate', stub);
  return firstPinFor(storage, WORLD_ACCOUNT, { id: 'empty', name: 'empty', parentId: null });
}

/**
 * A PIN box that is open when the vault locks or the account goes (coai plan gate, #446).
 *
 * <p>The person types the PIN AFTER the event that forgot every grant. Without a check the right PIN stored a fresh
 * grant, and the next opening after the unlock asked nothing — the defect of #446 again, through a box left open.
 * The box below answers only after the event, the way a person finishing their typing does.</p>
 */
function gateAnsweringAfter(event: () => Promise<void> | void): PinGate {
  return {
    accountId: ACCOUNT.accountId,
    entityId: ENTITY,
    entryName: 'prod-db',
    ask: async () => {
      await event();
      return PIN;
    },
  };
}

test('a PIN typed into a box that was open when the vault locked opens nothing for later: no grant is stored', async () => {
  const { keys } = await lockRig();
  const value = stored(await protectedValue());

  const opened = await openStored(value, gateAnsweringAfter(() => void keys.lock()));

  assert.equal(grantCount(), 0, 'a PIN box open across the lock stored a grant after the lock forgot them all');
  assert.equal(opened.kind, 'interrupted', 'the value was handed to the operation the lock was meant to stop');
  assert.match(opened.kind === 'interrupted' ? opened.reason : '', /"prod-db" was not opened: the vaults were locked/);
});

test('a PIN typed into a box that was open when the account was removed stores no grant and opens nothing', async () => {
  const { a } = await signOutRig();
  const value = stored(await protectedValue());

  const opened = await openStored(value, gateAnsweringAfter(() => a.removeAccount(ACCOUNT.accountId)));

  assert.equal(grantCount(), 0, 'a PIN box open across Sign Out / Remove Account stored a grant after the removal forgot them all');
  assert.equal(opened.kind, 'interrupted', 'the value was handed out after the account was removed');
  assert.deepEqual(faults, []);
});

/** A kept version whose password is sealed under the entry's OLD PIN: no grant opens it, so its own box asks. */
async function keptUnderOldPin(): Promise<Revision> {
  const password = stored(await lockSecret('old password', ACCOUNT.accountId, 'old-pin'));
  return { at: 1, name: 'prod-db', details: { id: ENTITY, name: 'prod-db', isSshEnabled: false, kind: 'credential' }, secrets: { password } };
}

test("a kept version's own PIN box open across a lock opens nothing: the same road, the version's box", async () => {
  // The sweep for the class: the version's box never grants, but it opened the version after a lock all the same.
  const { gate } = countingGate();

  const opened = await openRevision(await keptUnderOldPin(), gate, async () => {
    forgetAllPins(); // what every lock runs
    return 'old-pin';
  }, 'view it');

  assert.equal(opened.kind, 'refused', 'a kept version opened after the vault locked');
  assert.match(opened.kind === 'refused' ? opened.reason : '', /"prod-db" was not opened: the vaults were locked/);
});

test("the control: a kept version's box that nothing interrupts opens the version", async () => {
  const { gate } = countingGate();

  const opened = await openRevision(await keptUnderOldPin(), gate, () => Promise.resolve('old-pin'), 'view it');

  assert.equal(opened.kind, 'open');
});

test('a removal whose listener failed forgets every grant before it logs: an uncertain removal fails closed', () => {
  let reportFault: ((error: unknown) => void) | undefined;
  const failing = {
    onDidChangeProfile: (_listener: unknown, onFault: (error: unknown) => void) => {
      reportFault = onFault;
      return () => undefined;
    },
    catchUpWithOtherWindows: () => undefined,
  };
  subscribed(forgetPinsOnLockOrSignOut({ onDidLock: () => ({ dispose: () => undefined }) }, failing, LOG));
  grantPin(ACCOUNT.accountId, ENTITY, PIN, pinEpoch());
  assert.ok(reportFault !== undefined, 'the subscription gave the storage a fault reporter');

  reportFault(new Error('the listener broke'));

  assert.equal(grantCount(), 0, 'a removal nobody could confirm left the grants in place');
  assert.equal(faults.length, 1);
  assert.match(faults[0], /^pin: .*the listener broke/);
});

/** The calls the wiring scans look for; whitespace and line breaks may stand between any two tokens. */
const FORGET_WIRING = /\bforgetPinsOnLockOrSignOut\s*\(\s*vaultKeys\s*,\s*storage\s*,\s*log\s*,?\s*\)/g;

/**
 * How many times `pattern` occurs in `source` outside its comments — over the WHOLE source, so a call a formatter
 * wrapped over several lines still counts. The comments are removed by the TypeScript printer, not by a regex: a
 * `//` inside a string or a URL is not a comment.
 */
function callsIn(source: string, pattern: RegExp): number {
  const tree = ts.createSourceFile('scanned.ts', source, ts.ScriptTarget.ES2022, true);
  const code = ts.createPrinter({ removeComments: true }).printFile(tree);
  return [...code.matchAll(pattern)].length;
}

const extensionSource = (): string => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');

test('the window hangs the grants on the lock event and on sign-out, rather than the tests doing it', () => {
  // Every test above subscribes by hand. Delete the call from `extension.ts` and they all stay green while no real
  // window forgets a PIN on a lock — the defect of #446 — so this reads the wiring.
  assert.equal(callsIn(extensionSource(), FORGET_WIRING), 1, 'extension.ts does not subscribe forgetAllPins to VaultKeys.onDidLock and to sign-out');
});
