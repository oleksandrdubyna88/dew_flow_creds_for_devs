import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT, VaultKeysModule, secretStorage } from './vaultKeysWorld';
import { loadWithVscode, StubEventEmitter } from './vscodeStub';

/**
 * Issue #160, the thread about a refused account: a policy refusal or an expired offline period is said once per
 * account and reason, so a background cycle does not nag. A person who then presses Sync Now asked, and gets the cause
 * again — the same rule `warnOnce`, `warnTampered` and `warnMetadataFault` follow with their `always`.
 */

const STANDING = 'This account is deactivated by your administrator; one successful sync restores it.';

function keysWithStanding(): { keys: InstanceType<VaultKeysModule['VaultKeys']>; warnings: string[] } {
  const warnings: string[] = [];
  const mod = loadWithVscode<VaultKeysModule>('../vaultKeys', {
    EventEmitter: StubEventEmitter,
    window: { showWarningMessage: (m: string): Promise<undefined> => { warnings.push(m); return Promise.resolve(undefined); } },
  });
  const keys = new mod.VaultKeys(secretStorage(new Map()));
  keys.standingOf = (): string => STANDING;
  return { keys, warnings };
}

test('a refused account is said once to background sync, and again to a person who presses Sync Now', async () => {
  const { keys, warnings } = keysWithStanding();

  assert.equal(await keys.unlock(ACCOUNT, undefined, { interactive: false }), undefined);
  assert.equal(await keys.unlock(ACCOUNT, undefined, { interactive: false }), undefined);
  assert.deepEqual(warnings, [STANDING], 'a background run says it once');

  assert.equal(await keys.unlock(ACCOUNT, undefined, { interactive: true }), undefined);
  assert.deepEqual(warnings, [STANDING, STANDING], 'the person asked, so the cause is shown again');

  assert.equal(await keys.unlock(ACCOUNT, undefined, { interactive: false }), undefined);
  assert.equal(warnings.length, 2, 'and background goes back to quiet');
});
