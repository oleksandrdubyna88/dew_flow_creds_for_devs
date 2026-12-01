import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { SyncLocationChangeHost, changeSyncLocation } from '../syncLocationChange';

/**
 * A new sync location forgets the cached key of the old vault (the owner, 2026-12-01): a key cached from a vault
 * just made in a folder was checked against the server's older vault, failed its signature, and the sync said the
 * file was tampered with. Not tampered: another vault, another master key.
 */

function host(
  current: string | undefined,
  sameEmail: readonly string[] = [],
): SyncLocationChangeHost & { saved: string[]; forgotten: string[] } {
  const h = {
    saved: [] as string[],
    forgotten: [] as string[],
    current: (): string | undefined => current,
    accountIdsOf: (): readonly string[] => sameEmail,
    save: (email: string, location: string): Promise<void> => {
      h.saved.push(`${email}=${location}`);
      return Promise.resolve();
    },
    forgetKey: (accountId: string): void => {
      h.forgotten.push(accountId);
    },
  };
  return h;
}

const ACCOUNT = { accountId: 'acc-1', email: 'me@corp.com' };

test('SL1 a different location is saved and the cached key of the old vault is forgotten', async () => {
  const h = host('C:\\sync');
  assert.equal(await changeSyncLocation(ACCOUNT, 'https://vault.example.com', h), true);
  assert.deepEqual(h.saved, ['me@corp.com=https://vault.example.com']);
  assert.deepEqual(h.forgotten, ['acc-1']);
});

test('SL2 a first location forgets the key too: a vault may already be there', async () => {
  const h = host(undefined);
  await changeSyncLocation(ACCOUNT, 'C:\\sync', h);
  assert.deepEqual(h.forgotten, ['acc-1']);
});

test('SL3 the same location again (a trailing slash or other case of a URL is the same) keeps the key', async () => {
  for (const same of ['https://vault.example.com', 'https://vault.example.com/', 'HTTPS://Vault.Example.com']) {
    const h = host('https://vault.example.com');
    assert.equal(await changeSyncLocation(ACCOUNT, same, h), false, same);
    assert.deepEqual(h.forgotten, [], same);
    assert.equal(h.saved.length, 1, 'it is still saved, as the person typed it');
  }
});

test('SL4 the saved location is read when the change is made: a second dialog saved another place meanwhile', async () => {
  // CodeRabbit, #400: the command read the location before its dialogs and compared the choice with that stale value.
  let saved = 'C:\\sync';
  const h = { ...host(undefined), current: (): string | undefined => saved };
  saved = 'https://vault.example.com'; // the hourly warning's Set Sync Location… ran and synced there meanwhile
  assert.equal(await changeSyncLocation(ACCOUNT, 'C:\\sync', h), true, 'back to the first place is a move');
  assert.deepEqual(h.forgotten, ['acc-1']);
});

test('SL5 every account with the email forgets its key: the location is kept per email', async () => {
  // CodeRabbit, #400: a Google and a Microsoft account with one email share one location, and one cache each.
  const h = host('C:\\sync', ['acc-1', 'acc-2']);
  await changeSyncLocation(ACCOUNT, 'https://vault.example.com', h);
  assert.deepEqual(h.forgotten, ['acc-1', 'acc-2'], 'each once');
});
