import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupWriteMode } from '../backupPlan';
import {
  encryptJsonWrapped,
  readVaultVersion,
  CURRENT_WRAPPED_VERSION,
} from '../cryptoUtils';
import {
  newMasterKey,
  wrapPinVault,
  wrapWithPin,
  wrapWithRecoveryCode,
} from '../keyWrap';
import { generateRecoveryCode } from '../recoveryCode';

const account = { accountId: 'a1', email: 'me@x.dev', provider: 'microsoft' as const };

// A backup opened by the vault's own key slots carries a SECURITY-KEY wrap — that is what
// makes it vault-keyed (its master is the sync vault's master).

test('a v3 backup with ONLY a pin-wrap is opened by its own PIN, not the vault key', () => {
  // The self-contained backup: a PIN-only user's backup is v3 now, but keyed by its
  // standalone backup PIN. It must NOT route through vaultKeys.unlock, whose per-account
  // cache would shadow the sync vault's master with this backup's freshly-minted one.
  const v3PinOnly = wrapPinVault({ nodes: [] }, account.accountId, 'backup-pin', 1_700_000_000_000);
  assert.equal(readVaultVersion(v3PinOnly.content), CURRENT_WRAPPED_VERSION);
  assert.deepEqual(backupWriteMode(v3PinOnly.content), { kind: 'pin' });
});

test('a vault whose only non-PIN slot is a RECOVERY CODE is still vault-keyed', () => {
  // The routing was "has a webauthn wrap", written when webauthn was the only other kind.
  // A vault with PIN + recovery code has no webauthn wrap, so it read as a self-contained
  // PIN backup — and that write path replaces the wraps wholesale, silently destroying the
  // printed code's slot. Exactly the class of defect backupWriteMode's doc comment exists
  // to prevent, one kind later.
  const master = newMasterKey();
  const wraps = [
    wrapWithPin(master, account.accountId, '123456', 1_700_000_000_000),
    wrapWithRecoveryCode(master, generateRecoveryCode().secret, 1_700_000_000_000),
  ];
  const file = encryptJsonWrapped({ nodes: [] }, master.toString('base64'), wraps, account, undefined);

  assert.deepEqual(backupWriteMode(file), { kind: 'wrapped' });
});

test('unreadable content is treated as a vault to protect, not as a blank slate', () => {
  // Guessing "no wraps" from a parse failure is how the wraps get overwritten. When it
  // cannot be read, the safe answer is the one that refuses to downgrade it.
  assert.deepEqual(backupWriteMode('{ not json'), { kind: 'wrapped' });
  assert.deepEqual(backupWriteMode('garbage'), { kind: 'wrapped' });
});
