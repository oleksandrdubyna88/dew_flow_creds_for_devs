import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attachmentSecretKey,
  configSecretKey,
  dbConnSecretKey,
  entitySecretKeys,
  fieldsSecretKey,
  historySecretKey,
  imageSecretKey,
  notesSecretKey,
  secondSecretKey,
  orgEscrowSetupShareSecretKey,
  orgEscrowShareSecretKey,
  paymentSecretKey,
  privateKeySecretKey,
  rotationQuarantineSecretKey,
  secretKey,
  signingKeySecretKey,
  totpSecretKey,
  vpnConfigSecretKey,
} from '../secretKeys';

/**
 * GOLDEN STRINGS. Every one of these is the literal key an installed build already wrote.
 *
 * <p>Accepted from the code review of S1.2, twice and by both reviewers, and it is the finding that
 * mattered most in that round. These builders were moved out of `storageManager.ts` because the size
 * ratchet forbade growing that file, and they were rewritten through a new `suffixed()` helper on the
 * way. Nothing checked that the STRINGS survived.</p>
 *
 * <p>The failure that would have followed is the worst available: a separator or an escaping order
 * changed by one character, build green, typecheck green, every payment test green — and every secret
 * a person already had orphaned in the OS keychain, reported as simply missing. A refactor performed
 * for line count would have destroyed data it never mentioned.</p>
 *
 * <p>So these are hardcoded literals, deliberately NOT built from the same helper they check. A test
 * that composes its expectation the way the code does cannot fail; it agrees with itself. If a change
 * to `suffixed()` reddens this file, the change is wrong — the keys are a storage format, and the
 * only correct edit to a stored key is a migration.</p>
 */

const A = 'acct-7';
const E = 'ent-42';

test('every per-entity key is byte for byte what it was before the extraction', () => {
  assert.equal(secretKey(A, E), 'acct-7_ent-42');
  assert.equal(privateKeySecretKey(A, E), 'acct-7_ent-42:sshPrivateKey');
  assert.equal(vpnConfigSecretKey(A, E), 'acct-7_ent-42:vpnConfig');
  assert.equal(notesSecretKey(A, E), 'acct-7_ent-42:notes');
  assert.equal(fieldsSecretKey(A, E), 'acct-7_ent-42:fields');
  assert.equal(configSecretKey(A, E), 'acct-7_ent-42:config');
  assert.equal(paymentSecretKey(A, E), 'acct-7_ent-42:payment');
  assert.equal(historySecretKey(A, E), 'acct-7_ent-42:history');
  assert.equal(attachmentSecretKey(A, E), 'acct-7_ent-42:attachment');
  assert.equal(imageSecretKey(A, E), 'acct-7_ent-42:image');
  assert.equal(dbConnSecretKey(A, E), 'acct-7_ent-42:dbConn');
  assert.equal(totpSecretKey(A, E), 'acct-7_ent-42:totp');
});

test('the account-scoped keys are unchanged, and carry no entity part', () => {
  assert.equal(signingKeySecretKey(A), 'acct-7:shareSigningKey');
  assert.equal(orgEscrowShareSecretKey(A), 'acct-7:orgEscrowShare');
  assert.equal(orgEscrowSetupShareSecretKey(A, 'set-1'), 'acct-7:orgEscrowShare:set-1');
});

/**
 * Every per-entity builder, so a NEW one added without a golden string cannot slip through.
 *
 * <p>Accepted from the review, whose premise was inaccurate and whose fix was right anyway. The
 * premise: that the escape is new and so an id like `team:west` was previously stored unescaped.
 * It is not — `keyPart(entityId)` was applied inside every original builder at `fbdf6bb`
 * (`storageManager.ts:83` for the private key), and the extraction preserved it verbatim, which is
 * what the byte-for-byte test above proves.</p>
 *
 * <p>The real gap the fix closes is narrower and worth closing: the golden strings above use a clean
 * `ent-42`, so a builder written LATER that composed its key by hand — bypassing `suffixed()` and
 * therefore `keyPart` — would pass them. Driving the list here means every builder is exercised with
 * an id carrying all three reserved characters, and a bypass shows up as an unescaped separator.</p>
 */
const PER_ENTITY_BUILDERS: ReadonlyArray<[string, (a: string, e: string) => string]> = [
  ['password', secretKey],
  ['sshPrivateKey', privateKeySecretKey],
  ['vpnConfig', vpnConfigSecretKey],
  ['notes', notesSecretKey],
  ['second', secondSecretKey],
  ['fields', fieldsSecretKey],
  ['config', configSecretKey],
  ['payment', paymentSecretKey],
  ['history', historySecretKey],
  ['attachment', attachmentSecretKey],
  ['image', imageSecretKey],
  ['dbConn', dbConnSecretKey],
  ['totp', totpSecretKey],
  ['rotationQuarantine', rotationQuarantineSecretKey],
];

test('every per-entity builder escapes an id carrying all three reserved characters', () => {
  const hostile = 'a%b:c_d';
  const escaped = 'a%25b%3Ac%5Fd';
  for (const [name, build] of PER_ENTITY_BUILDERS) {
    const key = build('acct-7', hostile);
    assert.ok(
      key.startsWith(`acct-7_${escaped}`),
      `${name} did not escape the id — got ${key}. A builder that composes its key by hand bypasses keyPart.`,
    );
    assert.ok(!key.includes(':c_d'), `${name} left a raw separator in the id part: ${key}`);
  }
});

test('entitySecretKeys still names every key it did before it moved modules', () => {
  // The one risk in moving it out of `storageManager.ts`: a key dropped from the list is a secret
  // that survives its entry's deletion FOREVER, in the OS keychain, where nothing will look for it
  // again. That is the failure the list was extracted to prevent in the first place.
  //
  // Hardcoded literals rather than composed from the builders, for the same reason the golden strings
  // above are: a test that builds its expectation the way the code does agrees with itself.
  assert.deepEqual(
    [...entitySecretKeys('acct-7', 'ent-42')].sort(),
    [
      'acct-7_ent-42',
      'acct-7_ent-42:attachment',
      'acct-7_ent-42:config',
      'acct-7_ent-42:dbConn',
      'acct-7_ent-42:fields',
      'acct-7_ent-42:history',
      'acct-7_ent-42:image',
      'acct-7_ent-42:notes',
      'acct-7_ent-42:payment',
      'acct-7_ent-42:rotationQuarantine',
      'acct-7_ent-42:second',
      'acct-7_ent-42:sshPrivateKey',
      'acct-7_ent-42:totp',
      'acct-7_ent-42:vpnConfig',
    ],
    'fourteen keys — twelve secret kinds, the revision history (past versions are secrets) and the rotation held value',
  );
});
