import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCKED_PREFIX, BlockedAccounts } from '../blockedAccounts';
import { bridgeStanding, evictAndLock, wireDevBinding } from '../corpBindingWiring';
import { LoginKeySession } from '../devLoginKeySession';
import type { LoginKeyOutcome } from '../orgLoginKeyClient';
import type { StoredAccount } from '../types';
import { secretStorage } from './vaultKeysWorld';

/**
 * An organisation deactivates an account (#464): the first window that hears it locks every window, once; after that the account is only
 * refused, in every window, until an answer says that it is active again. The real session, wiring and mark, over one storage.
 */
const WORK: StoredAccount = { accountId: 'work', email: 'me@corp.test', provider: 'google' };

function windowOver(stored: Map<string, string>): { answer: LoginKeyOutcome; locks: number; blocked: BlockedAccounts; session: LoginKeySession; keys: { standingOf: ((account: StoredAccount) => string) | undefined; loginKeys: never } } {
  const blocked = new BlockedAccounts(secretStorage(stored));
  const keys = { standingOf: undefined, loginKeys: undefined as never };
  const self = { answer: { kind: 'blocked' } as LoginKeyOutcome, locks: 0, blocked, keys, session: undefined as unknown as LoginKeySession };
  self.session = new LoginKeySession(() => ({ fetchLoginKey: () => Promise.resolve(self.answer) }) as never, evictAndLock({ clearCache: () => undefined, lock: () => void (self.locks += 1) }, blocked));
  wireDevBinding({ session: self.session, keys, sync: { resolveBinding: undefined }, blocked, policyOf: () => undefined, storedPin: () => Promise.resolve(undefined), heartbeatOf: () => undefined });
  return self;
}

/** Why this window refuses the account now; empty when it does not. */
const said = (window: ReturnType<typeof windowOver>): string => window.keys.standingOf?.(WORK) ?? 'not wired';

test('a deactivated account locks every window once, is refused in all of them, and comes back when the server says it is active', async () => {
  const stored = new Map<string, string>();
  const [A, B] = [windowOver(stored), windowOver(stored)];

  await A.session.resolve(WORK);
  await A.session.resolve(WORK);
  await B.blocked.changed(BLOCKED_PREFIX + WORK.accountId); // the storage tells B
  await B.session.resolve(WORK);

  assert.deepEqual([A.locks, B.locks], [1, 0], 'one lock; a personal account can be opened again after it');
  for (const window of [A, B]) {
    assert.match(said(window), /deactivated by an administrator/);
  }
  const C = windowOver(stored);
  await C.blocked.load([WORK.accountId]);
  assert.match(said(C), /deactivated/, 'a window started later knows it too');

  B.answer = { kind: 'unavailable', why: 'offline' };
  await B.session.resolve(WORK);
  assert.match(said(B), /deactivated/, 'a server that does not answer changes nothing');

  B.answer = { kind: 'none' };
  await B.session.resolve(WORK);
  assert.equal(said(B), '');
  assert.equal(stored.size, 0, 'and the other windows hear it from the storage');
});

test('a bridge asks the server about its account before it connects', async () => {
  const window = windowOver(new Map());
  const standing = bridgeStanding({ getAccount: (id) => (id === WORK.accountId ? WORK : undefined) }, window.session, window.keys);

  assert.match(await standing(WORK.accountId), /deactivated/);
  window.answer = { kind: 'none' };
  assert.equal(await standing(WORK.accountId), '');
  assert.notEqual(await standing('gone'), '');
});
