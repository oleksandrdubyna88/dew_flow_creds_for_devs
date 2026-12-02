import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoVaultUnlockFacts, NoVaultUnlockHost, noVaultAnswer, unlockWithNoVault } from '../noVaultUnlock';
import { ACCOUNT, VaultKeysModule, secretStorage } from './vaultKeysWorld';
import { loadWithVscode, StubEventEmitter } from './vscodeStub';

/**
 * *Unlock Vault…* on an account with no vault (the owner's pilot check, 2026-11-27): on a computer where no
 * account syncs, the lock had no way back but closing every window. The decision, the person's two answers, and
 * the look again after the modal are all here.
 */

const EMAIL = 'me@corp.com';
const noSync: NoVaultUnlockFacts = { locked: true, pickedLocation: undefined, pickedVault: 'absent', vaultEmails: [], unreadEmails: [] };

test('NV1 locked, and no account of the window has a vault: the person is asked', () => {
  assert.deepEqual(noVaultAnswer(noSync), { kind: 'confirm' });
});

test('NV1b a location with no vault file in it is no vault (the owner, 2026-12-01: only dated backups there)', () => {
  assert.deepEqual(noVaultAnswer({ ...noSync, pickedLocation: 'C:\\sync' }), { kind: 'confirm' });
});

test('NV2 another account has a vault: that one opens the lock, never the account with nothing to check', () => {
  assert.deepEqual(noVaultAnswer({ ...noSync, vaultEmails: ['b@corp.com'] }), {
    kind: 'use-vault',
    withVault: ['b@corp.com'],
  });
});

test('NV3 not locked: nothing is opened, whatever else is true', () => {
  assert.deepEqual(noVaultAnswer({ ...noSync, locked: false }), { kind: 'nothing-stored' });
  assert.deepEqual(noVaultAnswer({ ...noSync, locked: false, pickedLocation: 'C:\\sync', vaultEmails: ['b@corp.com'] }), {
    kind: 'nothing-stored',
  });
});

/** A host that records what the command did, with the facts and the person's answer in hand. */
function host(
  answer: boolean,
  facts: NoVaultUnlockFacts[],
): NoVaultUnlockHost & { unlocked: number; refreshed: number; asked: number; said: string[] } {
  let read = 0;
  const h = {
    unlocked: 0,
    refreshed: 0,
    asked: 0,
    said: [] as string[],
    facts: (): Promise<NoVaultUnlockFacts> => Promise.resolve(facts[Math.min(read++, facts.length - 1)]),
    confirm: (): Promise<boolean> => {
      h.asked += 1;
      return Promise.resolve(answer);
    },
    unlock: (): void => {
      h.unlocked += 1;
    },
    refresh: (): Promise<void> => {
      h.refreshed += 1;
      return Promise.resolve();
    },
    say: (kind: 'info' | 'error', text: string): void => {
      h.said.push(`${kind}: ${text}`);
    },
  };
  return h;
}

test('NV4 Unlock: the lock opens, the tree repaints, and the person is told', async () => {
  const h = host(true, [noSync]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 1);
  assert.equal(h.unlocked, 1);
  assert.equal(h.refreshed, 1);
  assert.match(h.said.join('\n'), /^info: Vaults unlocked/m);
});

test('NV5 Cancel: nothing opens and nothing is said', async () => {
  const h = host(false, [noSync]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 1);
  assert.equal(h.unlocked, 0);
  assert.equal(h.refreshed, 0);
  assert.deepEqual(h.said, []);
});

test('NV6 an account with a vault: no modal, no unlock, and the sentence names the account to unlock', async () => {
  const h = host(true, [{ ...noSync, vaultEmails: ['b@corp.com'] }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 0);
  assert.equal(h.unlocked, 0);
  assert.match(h.said.join('\n'), /^error: .*has no vault yet.*b@corp\.com/m);
});

test('NV7 an account gains a location while the modal is open: the look again refuses', async () => {
  const h = host(true, [noSync, { ...noSync, vaultEmails: ['b@corp.com'] }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 1);
  assert.equal(h.unlocked, 0);
  assert.equal(h.refreshed, 0);
  assert.match(h.said.join('\n'), /b@corp\.com/);
});

test('NV8 not locked: no modal, and the sentence names the missing step — a location, or a first Sync Now', async () => {
  const h = host(true, [{ ...noSync, locked: false }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 0);
  assert.deepEqual(h.said, [`error: No vault stored for ${EMAIL} yet: it has no sync location. Set one, then run Sync Now (NAS).`]);
  const there = host(true, [{ ...noSync, locked: false, pickedLocation: 'C:\\sync' }]);
  await unlockWithNoVault(EMAIL, there);
  assert.deepEqual(there.said, [`error: No vault stored for ${EMAIL} in C:\\sync yet. Run Sync Now (NAS) to make it.`]);
});

test('NV11 another vault that cannot be read now is not "no vault": no modal, no unlock, and the account is named (coai, 2026-12-01)', async () => {
  assert.deepEqual(noVaultAnswer({ ...noSync, unreadEmails: ['b@corp.com'] }), { kind: 'unread', unread: ['b@corp.com'] });
  const h = host(true, [{ ...noSync, unreadEmails: ['b@corp.com'] }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 0);
  assert.equal(h.unlocked, 0);
  assert.match(h.said.join('\n'), /^error: The vault of b@corp\.com could not be read now/m);
});

test('NV12 the picked account\'s own vault appears (or cannot be read) while the modal is open: the look again refuses', async () => {
  for (const pickedVault of ['present', 'unknown'] as const) {
    const h = host(true, [noSync, { ...noSync, pickedVault }]);
    await unlockWithNoVault(EMAIL, h);
    assert.equal(h.asked, 1);
    assert.equal(h.unlocked, 0, pickedVault);
    assert.match(h.said.join('\n'), /changed while you were asked/);
  }
});

test('NV9 on a real VaultKeys: the unlock with nothing to check clears the lock and makes no key', () => {
  const mod = loadWithVscode<VaultKeysModule>('../vaultKeys', { EventEmitter: StubEventEmitter });
  const keys = new mod.VaultKeys(secretStorage(new Map()));
  keys.lock();
  assert.equal(keys.isLocked(), true);
  keys.unlockWithNothingToCheck();
  assert.equal(keys.isLocked(), false);
  const cache = (keys as unknown as { cache: Map<string, unknown> }).cache;
  assert.equal(cache.has(ACCOUNT.accountId), false);
  assert.equal(cache.size, 0);
});

test('NV10 the unlock with nothing to check says so: a bridge that the lock closed comes back', () => {
  // The owner's pilot check 7 (2026-12-01): the bridges listen to `onDidUnlock` (extension.ts), and an unlock with
  // nothing to check is still an unlock. A window that was not locked fires nothing.
  const mod = loadWithVscode<VaultKeysModule>('../vaultKeys', { EventEmitter: StubEventEmitter });
  const keys = new mod.VaultKeys(secretStorage(new Map()));
  let unlocks = 0;
  keys.onDidUnlock(() => {
    unlocks += 1;
  });
  keys.lock();
  keys.unlockWithNothingToCheck();
  assert.equal(unlocks, 1, 'the bridge closed by the lock stayed closed');
  keys.unlockWithNothingToCheck();
  assert.equal(unlocks, 1, 'an unlock of a window that was not locked fired the event');
});
