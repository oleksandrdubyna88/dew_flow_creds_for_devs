import * as assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import {
  envelopeWithAddedKey,
  envelopeWithMigratedKey,
  envelopeWithRecoveryCode,
  envelopeWithRemovedKey,
  envelopeWithoutRecoveryCode,
  hasRecoveryCode,
  vaultKeyWraps,
  isSecurityKeyRefusal,
} from '../securityKeyOps';
import {
  newMasterKey,
  recoveryWrap,
  unwrapWithPinAsync,
  unwrapWithPrf,
  unwrapWithRecoveryCode,
  webauthnWraps,
  wrapWithPinAsync,
  wrapWithPrf,
} from '../keyWrap';
import { generateRecoveryCode } from '../recoveryCode';
import { decryptJsonWithMasterKey, encryptJsonWrapped, resignEnvelopeWraps } from '../cryptoUtils';
import type { VaultKey } from '../vaultKeys';
import { StoredAccount } from '../types';
import { CURRENT_RP_ID, isLegacyKeyWrap } from '../webauthnRp';

/**
 * The four regimes of Add/Remove Security Key (audit 2026-08-25, A1), against the REAL
 * envelope crypto. What each must guarantee:
 *
 *  - add-to-wrapped: one more slot around the SAME master — the PIN still opens it;
 *  - add-to-legacy: refuses without a PIN (a key-only vault bricks when the key is lost);
 *  - remove-last-key: a FRESH master — the removed key's wrap opens nothing written after;
 *  - remove-one-of-many: same master (the absent keys could not re-wrap a new one), and the
 *    caller is told `rekeyed: false` so it can say backups stay openable.
 */

const ACCOUNT: StoredAccount = { accountId: 'acc-1', email: 'me@corp.com', provider: 'google' };
const PIN = 'a-vault-pin-123';
const NOW = 1_756_000_000_000;
const PAYLOAD = { nodes: [], marker: 'the-vault-payload' };

function prf(id: string): { credentialId: string; prfSalt: string; secret: Buffer } {
  return {
    credentialId: id,
    prfSalt: crypto.randomBytes(32).toString('base64'),
    secret: crypto.randomBytes(32),
  };
}

/** A real wrapped vault: payload sealed under `master`, one PIN wrap. */
async function wrappedVault(master: Buffer): Promise<string> {
  return encryptJsonWrapped(
    PAYLOAD,
    master.toString('base64'),
    [await wrapWithPinAsync(master, ACCOUNT.accountId, PIN, NOW)],
    ACCOUNT,
  );
}

function argsFor(raw: string, key: VaultKey, storedPin: string = PIN) {
  return {
    raw,
    key,
    account: ACCOUNT,
    storedPin,
    now: NOW,
    pendingShares: undefined,
    decrypt: (): Promise<unknown> => Promise.resolve(PAYLOAD),
  };
}

function wrappedKey(raw: string, master: Buffer): VaultKey {
  return { version: 2, masterKey: master, wraps: vaultKeyWraps(raw) };
}

test('adding a key to a wrapped vault adds a slot around the SAME master', async () => {
  const master = newMasterKey();
  const raw = await wrappedVault(master);

  const next = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), prf('cred-a'), '  YubiKey  ');

  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, false);
  const wraps = vaultKeyWraps(next.content);
  assert.equal(webauthnWraps(wraps).length, 1);
  assert.equal(webauthnWraps(wraps)[0].label, 'YubiKey', 'the label is trimmed');
  const pinWrap = wraps.find((w) => w.kind === 'pin');
  assert.ok(pinWrap);
  const unwrapped = await unwrapWithPinAsync(pinWrap, ACCOUNT.accountId, PIN);
  assert.deepEqual(unwrapped, master, 'the PIN still opens the very same master key');
  assert.deepEqual(decryptJsonWithMasterKey(next.content, master), PAYLOAD, 'payload untouched');
});

test('adding a key to a legacy (v1) unlock refuses without a stored PIN', async () => {
  const key: VaultKey = { version: 1, passphrase: 'acc-1oldpin', pin: 'oldpin' };

  // Spread-override rather than a third argument: passing `undefined` to a defaulted
  // parameter takes the default, and this test would silently test the wrong thing.
  const next = await envelopeWithAddedKey(
    { ...argsFor('irrelevant-v1-bytes', key), storedPin: undefined },
    prf('cred-a'),
    'K',
  );

  assert.equal(next, 'pin-required');
});

test('adding a key to a legacy unlock upgrades: fresh master, PIN wrap + key wrap, payload carried', async () => {
  const key: VaultKey = { version: 1, passphrase: 'acc-1oldpin', pin: 'oldpin' };

  const next = await envelopeWithAddedKey(argsFor('irrelevant-v1-bytes', key), prf('cred-a'), 'K');

  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, true);
  const wraps = vaultKeyWraps(next.content);
  assert.equal(wraps.length, 2);
  const pinWrap = wraps.find((w) => w.kind === 'pin');
  assert.ok(pinWrap);
  const master = await unwrapWithPinAsync(pinWrap, ACCOUNT.accountId, PIN);
  assert.deepEqual(decryptJsonWithMasterKey(next.content, master), PAYLOAD);
});

test('removing the LAST key with a PIN re-keys: the old master opens nothing written after', async () => {
  const master = newMasterKey();
  let raw = await wrappedVault(master);
  const added = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), prf('cred-a'), 'K');
  assert.ok(!isSecurityKeyRefusal(added));
  raw = added.content;
  const keyWrapId = webauthnWraps(vaultKeyWraps(raw))[0].id;

  const next = await envelopeWithRemovedKey(argsFor(raw, wrappedKey(raw, master)), keyWrapId);

  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, true);
  const wraps = vaultKeyWraps(next.content);
  assert.equal(webauthnWraps(wraps).length, 0, 'the key slot is gone');
  assert.equal(wraps.length, 1, 'only the PIN remains');
  assert.throws(
    () => decryptJsonWithMasterKey(next.content, master),
    'the OLD master must not open the re-keyed vault',
  );
  const fresh = await unwrapWithPinAsync(wraps[0], ACCOUNT.accountId, PIN);
  assert.deepEqual(decryptJsonWithMasterKey(next.content, fresh), PAYLOAD);
});

test('removing one of TWO keys drops the slot and keeps the master — and says rekeyed: false', async () => {
  const master = newMasterKey();
  let raw = await wrappedVault(master);
  for (const id of ['cred-a', 'cred-b']) {
    const added = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), prf(id), id);
    assert.ok(!isSecurityKeyRefusal(added));
    raw = added.content;
  }
  const [first, second] = webauthnWraps(vaultKeyWraps(raw));

  const next = await envelopeWithRemovedKey(argsFor(raw, wrappedKey(raw, master)), first.id);

  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, false, 'the caller must warn that old copies stay openable');
  const left = webauthnWraps(vaultKeyWraps(next.content));
  assert.deepEqual(left.map((w) => w.id), [second.id]);
  assert.deepEqual(decryptJsonWithMasterKey(next.content, master), PAYLOAD, 'same master');
});

test('setting a recovery code adds a slot around the SAME master, beside the key', async () => {
  const master = newMasterKey();
  let raw = await wrappedVault(master);
  const added = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), prf('cred-a'), 'K');
  assert.ok(!isSecurityKeyRefusal(added));
  raw = added.content;
  const code = generateRecoveryCode();

  const next = await envelopeWithRecoveryCode(argsFor(raw, wrappedKey(raw, master)), code.secret);

  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, false, 'a printed code must not re-encrypt the payload');
  assert.equal(hasRecoveryCode(next.content), true);
  const wraps = vaultKeyWraps(next.content);
  assert.equal(webauthnWraps(wraps).length, 1, 'the security key is untouched');
  assert.deepEqual(unwrapWithRecoveryCode(recoveryWrap(wraps)!, code.secret), master);
  assert.deepEqual(decryptJsonWithMasterKey(next.content, master), PAYLOAD, 'payload untouched');
});

test('removing the recovery code drops the slot, keeps the master, and refuses a legacy key', async () => {
  const master = newMasterKey();
  const raw = await wrappedVault(master);
  const code = generateRecoveryCode();
  const withCode = await envelopeWithRecoveryCode(argsFor(raw, wrappedKey(raw, master)), code.secret);
  assert.ok(!isSecurityKeyRefusal(withCode));

  const next = envelopeWithoutRecoveryCode(withCode.content, wrappedKey(withCode.content, master));
  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(hasRecoveryCode(next), false);
  assert.deepEqual(decryptJsonWithMasterKey(next, master), PAYLOAD, 'no re-key, same master');

  const legacy: VaultKey = { version: 1, passphrase: 'x', pin: 'x' };
  assert.equal(envelopeWithoutRecoveryCode(withCode.content, legacy), 'not-wrapped');
});

test('re-keying after the last key is removed retires the printed code, and SAYS so', async () => {
  // The defect the recovery code introduced into an older path: the re-key branch writes a
  // brand-new master under a single PIN wrap, so a registered recovery code is discarded with
  // it — necessarily, because re-wrapping the new master under that code would need the code,
  // and it is deliberately stored nowhere. The vault is still openable, so nothing fails; what
  // breaks is the person's belief that the paper in their drawer still works.
  //
  // The behaviour is therefore correct and the SILENCE is the bug: the result has to carry the
  // fact so the caller can say it and offer a fresh code.
  const master = newMasterKey();
  let raw = await wrappedVault(master);
  const added = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), prf('cred-a'), 'K');
  assert.ok(!isSecurityKeyRefusal(added));
  raw = added.content;
  const code = generateRecoveryCode();
  const withCode = await envelopeWithRecoveryCode(argsFor(raw, wrappedKey(raw, master)), code.secret);
  assert.ok(!isSecurityKeyRefusal(withCode));
  raw = withCode.content;
  const keyWrapId = webauthnWraps(vaultKeyWraps(raw))[0].id;

  const next = await envelopeWithRemovedKey(argsFor(raw, wrappedKey(raw, master)), keyWrapId);

  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, true);
  assert.equal(
    next.recoveryCodeRetired,
    true,
    'the caller cannot warn about a printed code it was never told died',
  );
  // And the fact behind the flag: that code opens nothing written from here on.
  assert.equal(hasRecoveryCode(next.content), false);
});

// ---- security-tail item 1: re-registering a legacy key under the current RP ID ----

/** A vault with one security key as 0.80 wrote it: a wrap carrying no `rpId`. */
async function vaultWithLegacyKey(master: Buffer, legacy: ReturnType<typeof prf>): Promise<string> {
  const raw = await wrappedVault(master);
  const added = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), legacy, 'YubiKey');
  assert.ok(!isSecurityKeyRefusal(added));
  const stripped = vaultKeyWraps(added.content).map((w) => (w.kind === 'webauthn' ? { ...w, rpId: undefined } : w));
  return resignEnvelopeWraps(added.content, stripped, master);
}

test('re-registering puts the new wrap IN and the legacy wrap OUT, in one envelope, around the SAME master', async () => {
  const master = newMasterKey();
  const legacy = prf('cred-old');
  const raw = await vaultWithLegacyKey(master, legacy);
  assert.ok(isLegacyKeyWrap(webauthnWraps(vaultKeyWraps(raw))[0]), 'the fixture is a pre-0.81 wrap');

  const fresh = prf('cred-new');
  const next = envelopeWithMigratedKey(argsFor(raw, wrappedKey(raw, master)), 'cred-old', fresh, 'YubiKey');
  assert.ok(!isSecurityKeyRefusal(next));
  assert.equal(next.rekeyed, false, 'no rotation: the master is the same');

  const keys = webauthnWraps(vaultKeyWraps(next.content));
  assert.deepEqual(keys.map((k) => [k.id, k.rpId]), [['cred-new', CURRENT_RP_ID]], 'exactly the new one, under the current RP');
  assert.ok(unwrapWithPrf(keys[0], fresh.secret).equals(master), 'and it opens the same master');
  const pinWrap = vaultKeyWraps(next.content).find((w) => w.kind === 'pin');
  assert.ok(pinWrap, 'the PIN wrap is untouched');
  assert.ok((await unwrapWithPinAsync(pinWrap, ACCOUNT.accountId, PIN)).equals(master));
  assert.deepEqual(await decryptJsonWithMasterKey(next.content, master), PAYLOAD, 'the payload was never re-encrypted');
});

test('a second, not-yet-migrated key is left alone when the first one is re-registered', async () => {
  const master = newMasterKey();
  const raw = await vaultWithLegacyKey(master, prf('cred-a'));
  const withB = await envelopeWithAddedKey(argsFor(raw, wrappedKey(raw, master)), prf('cred-b'), 'second');
  assert.ok(!isSecurityKeyRefusal(withB));
  const bothLegacy = resignEnvelopeWraps(
    withB.content,
    vaultKeyWraps(withB.content).map((w) => (w.kind === 'webauthn' ? { ...w, rpId: undefined } : w)),
    master,
  );
  const next = envelopeWithMigratedKey(argsFor(bothLegacy, wrappedKey(bothLegacy, master)), 'cred-a', prf('cred-a2'), 'first');
  assert.ok(!isSecurityKeyRefusal(next));
  const keys = webauthnWraps(vaultKeyWraps(next.content));
  assert.deepEqual(keys.map((k) => [k.id, isLegacyKeyWrap(k)]).sort(), [['cred-a2', false], ['cred-b', true]]);
});

test('a key of a sealed vault is registered again sealed, or refused without the key of the server (#611)', async () => {
  const seal = { key: Buffer.alloc(32, 9), fingerprint: 'aaaabbbbccccdddd' };
  const master = newMasterKey();
  const old = wrapWithPrf(master, 'old', prf('old').prfSalt, prf('old').secret, 'YubiKey', NOW, undefined, seal);
  const raw = encryptJsonWrapped(PAYLOAD, master.toString('base64'), [await wrapWithPinAsync(master, ACCOUNT.accountId, PIN, NOW, seal), old], ACCOUNT);
  const args = argsFor(raw, wrappedKey(raw, master));
  const again = prf('again');

  assert.ok(isSecurityKeyRefusal(envelopeWithMigratedKey(args, 'old', again, 'YubiKey')));
  const next = envelopeWithMigratedKey({ ...args, binding: seal }, 'old', again, 'YubiKey');
  assert.ok(!isSecurityKeyRefusal(next));
  assert.deepEqual(webauthnWraps(vaultKeyWraps(next.content)).map((w) => [w.id, w.loginKeyFingerprint]), [['again', seal.fingerprint]]);
});
