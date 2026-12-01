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
const noSync: NoVaultUnlockFacts = { locked: true, pickedHasLocation: false, syncedEmails: [] };

test('NV1 locked, and no account of the window syncs: the person is asked', () => {
  assert.deepEqual(noVaultAnswer(noSync), { kind: 'confirm' });
});

test('NV2 another account syncs: that one opens the lock, never the account with nothing to check', () => {
  assert.deepEqual(noVaultAnswer({ ...noSync, syncedEmails: ['b@corp.com'] }), {
    kind: 'use-synced',
    synced: ['b@corp.com'],
  });
});

test('NV3 not locked, or the picked account has a location: the old answer, nothing is opened', () => {
  assert.deepEqual(noVaultAnswer({ ...noSync, locked: false }), { kind: 'nothing-stored' });
  assert.deepEqual(noVaultAnswer({ ...noSync, pickedHasLocation: true }), { kind: 'nothing-stored' });
  assert.deepEqual(noVaultAnswer({ ...noSync, pickedHasLocation: true, syncedEmails: ['b@corp.com'] }), {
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
    facts: (): NoVaultUnlockFacts => facts[Math.min(read++, facts.length - 1)],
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

test('NV6 an account that syncs: no modal, no unlock, and the sentence names the account to unlock', async () => {
  const h = host(true, [{ ...noSync, syncedEmails: ['b@corp.com'] }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 0);
  assert.equal(h.unlocked, 0);
  assert.match(h.said.join('\n'), /^error: .*no sync location.*b@corp\.com/m);
});

test('NV7 an account gains a location while the modal is open: the look again refuses', async () => {
  const h = host(true, [noSync, { ...noSync, syncedEmails: ['b@corp.com'] }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 1);
  assert.equal(h.unlocked, 0);
  assert.equal(h.refreshed, 0);
  assert.match(h.said.join('\n'), /b@corp\.com/);
});

test('NV8 not locked: the old sentence, word for word, and no modal', async () => {
  const h = host(true, [{ ...noSync, locked: false }]);
  await unlockWithNoVault(EMAIL, h);
  assert.equal(h.asked, 0);
  assert.deepEqual(h.said, [`error: No vault stored for ${EMAIL} yet.`]);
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

test('NV10 the unlock with nothing to check says the vault opened, so a Remote Bridge that the lock closed comes back; not when it was open', () => {
  const mod = loadWithVscode<VaultKeysModule>('../vaultKeys', { EventEmitter: StubEventEmitter });
  const keys = new mod.VaultKeys(secretStorage(new Map()));
  let opened = 0;
  keys.onDidUnlock(() => {
    opened += 1;
  });
  keys.unlockWithNothingToCheck();
  assert.equal(opened, 0, 'a vault that was not locked does not say it opened');
  keys.lock();
  keys.unlockWithNothingToCheck();
  assert.equal(opened, 1);
});
