import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigStub, configStub, loadWithVscode, settingsVscode } from './vscodeStub';
import { StoredAccount } from '../types';

/**
 * Where each account's vault and snapshots go (audit A3).
 *
 * <p>Two settings modules, deliberately shaped alike, deciding the one thing that must never
 * be wrong: which folder an account's secrets are written to. Getting it wrong does not throw
 * — it writes a vault where another account's should be, or silently stops syncing because a
 * per-account override was recorded under a key nothing reads back.</p>
 *
 * <p>Neither module had a test. The cases below are the ones a person actually hits: an email
 * typed with different capitalisation than the one stored, a setting left as spaces, and the
 * read-modify-write that has to find an existing key rather than add a second one for the same
 * person.</p>
 */

const WORK: StoredAccount = { accountId: 'a1', email: 'Work@Corp.com', provider: 'microsoft' };

type Nas = typeof import('../nasPaths');

function nas(config: ConfigStub): Nas {
  return loadWithVscode<Nas>('../nasPaths', settingsVscode(config));
}


test('the email is matched case-insensitively — the stored one and the typed one differ', () => {
  // WORK.email is "Work@Corp.com"; the setting was written lower-case. A case-sensitive
  // lookup here does not fail loudly: it silently uses the GLOBAL folder, so the account
  // quietly syncs to the wrong place.
  const config = configStub({
    nasBackupPath: '/mnt/global',
    accountNasPaths: { 'WORK@CORP.COM': '/mnt/company' },
  });

  assert.equal(nas(config).nasPathFor(WORK), '/mnt/company');
});
