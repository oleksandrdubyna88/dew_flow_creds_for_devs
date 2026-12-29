import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import {
  EscrowShareMeta,
  openShareWithPin,
  openShareWithPrf,
  sealShareWithPin,
  sealShareWithPrf,
} from '../orgEscrowShareWrap';
import { generateOrgRecoveryKeypair, openWithPrivateKey, sealToPublicKey, ESCROW_WRAP_INFO } from '../orgEscrowCrypto';
import { combineShares, mintShareSet, verifyRecombined } from '../shamir';
import { newPrfSalt } from '../keyWrap';

/**
 * An officer's share, sealed under the officer's own factors and carried in the officer's own
 * vault — so accepting once on one machine is enough to contribute from any of them.
 */

const ACCOUNT = 'acc-officer';
const PIN = 'officer-vault-pin-1';
const NOW = 1_756_000_000_000;

function meta(overrides: Partial<EscrowShareMeta> = {}): EscrowShareMeta {
  return {
    setupId: '3f1c0f0e-0000-4000-8000-000000000001',
    shareIndex: 2,
    threshold: 2,
    totalShares: 3,
    integrityTag: 'tag',
    orgPublicKeyFingerprint: 'AAAA BBBB',
    ...overrides,
  };
}

test('the whole officer path: accept two shares, recover the key, open a vault escrow wrap', async () => {
  // What the feature is for, exercised end to end through the real modules: the org key is
  // split, two officers seal their shares under DIFFERENT factors, and later those two shares
  // — opened the way each officer would open theirs — rebuild the key that opens an escrow
  // wrap sealed while nobody held the private half at all.
  const org = generateOrgRecoveryKeypair();
  const set = mintShareSet(org.privateKey, 3, 2);
  const vaultMaster = crypto.randomBytes(32);
  const escrow = sealToPublicKey(vaultMaster, org.publicKey, ESCROW_WRAP_INFO);

  const shared = {
    setupId: meta().setupId,
    threshold: 2,
    totalShares: 3,
    integrityTag: set.integrityTag,
    orgPublicKeyFingerprint: 'AAAA BBBB',
  };
  const ctoSecret = crypto.randomBytes(32);
  const ctoWrap = sealShareWithPrf(
    set.shares[0].bytes, { ...shared, shareIndex: set.shares[0].index },
    'cto-key', newPrfSalt(), ctoSecret, 'CTO YubiKey', NOW);
  const leadWrap = await sealShareWithPin(
    set.shares[1].bytes, { ...shared, shareIndex: set.shares[1].index }, ACCOUNT, PIN, NOW);

  const recovered = combineShares([
    openShareWithPrf(ctoWrap, ctoSecret),
    await openShareWithPin(leadWrap, ACCOUNT, PIN),
  ]);

  assert.equal(
    verifyRecombined(recovered, 3, 2, set.integrityTag),
    true,
    'the quorum proves it rebuilt the real key BEFORE anything is decrypted',
  );
  assert.deepEqual(openWithPrivateKey(escrow, recovered, ESCROW_WRAP_INFO), vaultMaster);
});
