import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import {
  ESCROW_WRAP_INFO,
  generateOrgRecoveryKeypair,
  openWithPrivateKey,
  publicKeyForPrivate,
  sealToPublicKey,
} from '../orgEscrowCrypto';
import { combineShares, mintShareSet, verifyRecombined } from '../shamir';

/**
 * The asymmetric half of corporate escrow: seal to a public key whose private half exists
 * only as Shamir shares in other people's vaults.
 */

const MASTER = crypto.randomBytes(32);

// ---------------------------------------------------------------- the two halves together

test('the whole escrow shape: split the org key, seal a vault to it, recover with a quorum', () => {
  // The end-to-end claim of PLAN_org_recovery.md, in miniature: a vault seals its master key
  // to the org public key while nobody holds the private half assembled; later, two of three
  // officers' shares reconstruct that half and open the wrap.
  const org = generateOrgRecoveryKeypair();
  const escrowWrap = sealToPublicKey(MASTER, org.publicKey, ESCROW_WRAP_INFO);

  const set = mintShareSet(org.privateKey, 3, 2);
  // The assembled private key is destroyed here — from now on only shares exist.
  const officerB = set.shares[1];
  const officerC = set.shares[2];

  const recovered = combineShares([officerB, officerC]);
  assert.equal(
    verifyRecombined(recovered, 3, 2, set.integrityTag),
    true,
    'the quorum must prove it rebuilt the real key before anything is decrypted',
  );
  assert.deepEqual(publicKeyForPrivate(recovered), org.publicKey, 'and it matches the published half');
  assert.deepEqual(openWithPrivateKey(escrowWrap, recovered, ESCROW_WRAP_INFO), MASTER);

  // One officer alone reconstructs a well-formed key that opens nothing — the failure mode
  // the integrity tag exists to name before it reaches a decrypt.
  const alone = combineShares([officerB, { index: 200, bytes: crypto.randomBytes(32) }]);
  assert.equal(verifyRecombined(alone, 3, 2, set.integrityTag), false);
  assert.throws(() => openWithPrivateKey(escrowWrap, alone, ESCROW_WRAP_INFO));
});
