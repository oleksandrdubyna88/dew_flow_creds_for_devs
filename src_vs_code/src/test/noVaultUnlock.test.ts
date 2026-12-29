import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoVaultUnlockFacts, NoVaultUnlockHost, noVaultAnswer, unlockWithNoVault } from '../noVaultUnlock';

/**
 * *Unlock Vault…* on an account with no vault (the owner's pilot check, 2026-11-27): on a computer where no
 * account syncs, the lock had no way back but closing every window. The decision, the person's two answers, and
 * the look again after the modal are all here.
 */

const EMAIL = 'me@corp.com';
const noSync: NoVaultUnlockFacts = { locked: true, pickedLocation: undefined, pickedVault: 'absent', vaultEmails: [], unreadEmails: [] };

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
