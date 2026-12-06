import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { beforeEach, test } from 'node:test';
import { evictAndLock } from '../corpBindingWiring';
import { forgetPinsOnLockOrSignOut, makeLockNow } from '../lockNow';
import { forgetAllAttempts } from '../pinAttempts';
import { openStored, type PinGate } from '../pinGate';
import { forgetAllPins, grantCount, grantPin, grantedPin, pinEpoch } from '../pinSession';
import { lockSecret } from '../secretEnvelope';
import type { StorageManager } from '../storageManager';
import { stored } from '../storedSecret';
import type { TreeNode } from '../types';
import { twoWindows } from './twoWindowsWorld';
import { ACCOUNT, PIN, keysHolding, vaultWithTwoWraps } from './vaultKeysWorld';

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

/** A storage that never changes: the lock tests do not remove an account. */
const QUIET_STORAGE = { onDidChangeProfile: () => () => undefined };

beforeEach(() => {
  forgetAllPins();
  forgetAllAttempts();
  faults.length = 0;
});

/** A real `VaultKeys` whose interactive unlock is answered with `PIN`, and the subscription `extension.ts` makes. */
async function lockRig() {
  const { keys } = await keysHolding(undefined, PIN);
  const subscription = forgetPinsOnLockOrSignOut(keys, QUIET_STORAGE, LOG);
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

/** Every road to a lock, as the product reaches it. */
const LOCK_KINDS: readonly { readonly kind: string; readonly lock: (keys: Awaited<ReturnType<typeof lockRig>>['keys']) => void }[] = [
  {
    kind: 'Lock Vaults (the command)',
    lock: (keys) => makeLockNow({ vaultKeys: keys, openForms: () => 0, say: () => undefined })('Vaults locked.'),
  },
  {
    kind: 'the idle timer',
    lock: (keys) => makeLockNow({ vaultKeys: keys, openForms: () => 0, say: () => undefined })('Vaults locked after 15 minutes idle.'),
  },
  { kind: 'a corporate deactivation (evictAndLock)', lock: (keys) => evictAndLock(keys)(ACCOUNT) },
  { kind: 'a bare VaultKeys.lock() no road announces', lock: (keys) => keys.lock() },
];

for (const { kind, lock } of LOCK_KINDS) {
  test(`${kind} forgets every entry-PIN grant, of every account`, async () => {
    const { keys } = await lockRig();
    grantPin(ACCOUNT.accountId, ENTITY, PIN);
    grantPin(OTHER_ACCOUNT, 'e2', 'another-pin');
    assert.equal(grantCount(), 2, 'the rig holds two grants');

    lock(keys);

    assert.equal(grantCount(), 0, `${kind} left an entry-PIN grant in the window`);
  });
}

test('disposing the subscription stops it: a lock after the extension ended leaves the grants alone', async () => {
  // The positive half of the tests above: the grants they see cleared are cleared by THIS subscription, not by
  // something the lock does on its own.
  const { keys, subscription } = await lockRig();
  grantPin(ACCOUNT.accountId, ENTITY, PIN);

  subscription.dispose();
  keys.lock();

  assert.equal(grantedPin(ACCOUNT.accountId, ENTITY), PIN);
});

/** Two real windows of one profile, each with the subscription, and an account holding one entry. */
async function signOutRig() {
  const { a, b } = twoWindows<StorageManager>();
  const { keys } = await keysHolding(undefined);
  const subscriptions = [a, b].map((storage) => forgetPinsOnLockOrSignOut(keys, storage, LOG));
  const node: TreeNode = { id: ENTITY, name: 'prod-db', type: 'entity', parentId: null, details: { id: ENTITY, name: 'prod-db', isSshEnabled: false, kind: 'credential' } };
  await a.upsertAccount(ACCOUNT);
  await a.addNode(ACCOUNT.accountId, node);
  a.catchUpWithOtherWindows(); // the first look is behind us: what it finds afterwards is news
  b.catchUpWithOtherWindows();
  return { a, b, node, subscriptions };
}

test('Sign Out / Remove Account forgets the grants, though it locks nothing', async () => {
  const { a } = await signOutRig();
  grantPin(ACCOUNT.accountId, ENTITY, PIN);
  grantPin(OTHER_ACCOUNT, 'e2', 'another-pin');

  await a.removeAccount(ACCOUNT.accountId); // what the command does after its confirmations

  assert.equal(grantCount(), 0, 'a removed account left an entry-PIN grant behind it');
  assert.deepEqual(faults, []);
});

test('an account another window removed forgets the grants when this window looks', async () => {
  const { a, b } = await signOutRig();
  await b.removeAccount(ACCOUNT.accountId);
  grantPin(ACCOUNT.accountId, ENTITY, PIN); // as window A holds it: it never heard of the removal

  a.catchUpWithOtherWindows();

  assert.equal(grantCount(), 0, "another window's sign-out left this window's grant in place");
});

test('an ordinary write is not a sign-out: editing the tree keeps the grants', async () => {
  // The companion of the sign-out tests: a listener that forgot on EVERY profile change would pass them, and ask for
  // the PIN again after every rename and every sync.
  const { a, node } = await signOutRig();
  grantPin(ACCOUNT.accountId, ENTITY, PIN);

  await a.addNode(ACCOUNT.accountId, { ...node, id: 'e2', name: 'another', details: { id: 'e2', name: 'another', isSshEnabled: false, kind: 'credential' } });
  await a.setPassword(ACCOUNT.accountId, ENTITY, stored('a new value'));

  assert.equal(grantedPin(ACCOUNT.accountId, ENTITY), PIN);
});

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

  await openStored(value, gateAnsweringAfter(() => keys.lock()));

  assert.equal(grantCount(), 0, 'a PIN box open across the lock stored a grant after the lock forgot them all');
});

test('a PIN typed into a box that was open when the account was removed stores no grant', async () => {
  const { a } = await signOutRig();
  const value = stored(await protectedValue());

  await openStored(value, gateAnsweringAfter(() => a.removeAccount(ACCOUNT.accountId)));

  assert.equal(grantCount(), 0, 'a PIN box open across Sign Out / Remove Account stored a grant after the removal forgot them all');
  assert.deepEqual(faults, []);
});

test('the control: a box that nothing interrupts still stores its grant', async () => {
  // Without this the two tests above would pass for a gate that never stores anything.
  await lockRig();

  await openStored(stored(await protectedValue()), gateAnsweringAfter(() => undefined));

  assert.equal(grantedPin(ACCOUNT.accountId, ENTITY), PIN);
});

test('a grant whose question began before everything was forgotten is refused, and one after it is stored', () => {
  const before = pinEpoch();
  forgetAllPins();

  assert.equal(grantPin(ACCOUNT.accountId, ENTITY, PIN, before), false);
  assert.equal(grantCount(), 0);
  assert.equal(grantPin(ACCOUNT.accountId, ENTITY, PIN, pinEpoch()), true);
  assert.equal(grantedPin(ACCOUNT.accountId, ENTITY), PIN);
});

/** Every `grantPin(…)` call in a non-test source, with its arguments, matched across lines. */
function productionGrants(): { file: string; args: string }[] {
  const src = path.join(__dirname, '..', '..', 'src');
  const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !file.startsWith('test'));
  return files.flatMap((file) =>
    [...fs.readFileSync(path.join(src, file), 'utf8').matchAll(/\bgrantPin\(([^()]*)\)/g)].map((match) => ({ file, args: match[1] })),
  );
}

test('every production grant names the epoch its question began in', () => {
  // A grant without it is stored whatever happened while the box was open — the hole this closes. The definition
  // in pinSession.ts is not a call and has a typed parameter list; it is left out by its `: string`.
  const calls = productionGrants().filter(({ args }) => !args.includes(': string'));
  const bare = calls.filter(({ args }) => args.split(',').length !== 4).map(({ file, args }) => `${file}: grantPin(${args})`);

  assert.deepEqual(bare, [], 'a production grantPin call does not pass the epoch (pinEpoch) its question started in');
});

test('the grant scan can see a call: it finds the gate and the first-PIN grants', () => {
  const files = productionGrants().filter(({ args }) => !args.includes(': string')).map(({ file }) => file).sort();

  assert.deepEqual(files, ['pinGate.ts', 'pinOnCreate.ts'], 'the scan no longer finds the known grant sites; its pattern or the layout moved');
});

/** The code lines of a source file: comments and blank lines are not wiring. */
function codeLines(file: string): string[] {
  return fs
    .readFileSync(path.join(__dirname, '..', '..', 'src', file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
}

test('the window hangs the grants on the lock event and on sign-out, rather than the tests doing it', () => {
  // Every test above subscribes by hand. Delete the call from `extension.ts` and they all stay green while no real
  // window forgets a PIN on a lock — the defect of #446 — so this reads the wiring.
  const wired = codeLines('extension.ts').filter((line) => /forgetPinsOnLockOrSignOut\(vaultKeys, storage, log\)/.test(line));

  assert.equal(wired.length, 1, 'extension.ts does not subscribe forgetAllPins to VaultKeys.onDidLock and to sign-out');
});

test('the wiring scan can see a call: the same scan finds a lock hook the window already makes', () => {
  // The companion of the scan above: a pattern that matches nothing would pass forever.
  const known = codeLines('extension.ts').filter((line) => /closeFormsOnLock\(vaultKeys, formPanels\)/.test(line));

  assert.equal(known.length, 1, 'the scan no longer finds a known lock hook; its pattern or the file layout moved');
});
