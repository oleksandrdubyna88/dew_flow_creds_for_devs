import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import { SharePayload, openSharePayload, openWaitingInvite, sealSharePayload } from '../orgShareEnvelope';

/**
 * The envelope one officer's Shamir share travels in: sealed under a one-time PIN told out of
 * band, because two people who have never shared anything have no key to exchange.
 */

const RECIPIENT = 'lead@corp.com';
const PIN = 'told-out-of-band-8421';

function payload(overrides: Partial<SharePayload> = {}): SharePayload {
  return {
    shareIndex: 2,
    share: crypto.randomBytes(32).toString('base64'),
    threshold: 2,
    totalShares: 3,
    integrityTag: 'dGFn',
    ...overrides,
  };
}

test('a sealed payload round-trips with the right PIN', () => {
  const original = payload();
  const opened = openSharePayload(sealSharePayload(original, RECIPIENT, PIN), RECIPIENT, PIN);
  assert.deepEqual(opened, original);
});

test('a wrong PIN answers undefined rather than throwing', () => {
  // The caller has to SAY "that PIN does not open the share". An exception here would reach a
  // person as a stack trace about a KDF, which is not something anybody can act on.
  const blob = sealSharePayload(payload(), RECIPIENT, PIN);
  assert.equal(openSharePayload(blob, RECIPIENT, 'not-the-pin'), undefined);
});

test('the RECIPIENT is bound in, so the same PIN does not open somebody else’s share', () => {
  // The seal is scrypt(recipient + PIN). One ceremony tells every officer the SAME one-time PIN,
  // so without the address in the derivation each officer's blob would open with any other's —
  // and a quorum could then be assembled from one person's inbox.
  const blob = sealSharePayload(payload(), RECIPIENT, PIN);
  assert.equal(openSharePayload(blob, 'devops@corp.com', PIN), undefined);
});

test('the sealed blob carries no plaintext of the share', () => {
  // The server relays this. A field that leaked the bytes would put a share in a place the
  // server can read, which is the one thing this whole design forbids.
  const original = payload();
  const blob = sealSharePayload(original, RECIPIENT, PIN);
  const wire = JSON.stringify(blob);
  assert.equal(wire.includes(original.share), false);
  assert.equal(wire.includes(String(original.shareIndex)) && wire.includes('shareIndex'), false);
});

test('of several waiting invites the PIN chooses: its own, and the newest when it opens more than one', () => {
  const sent = (id: string, createdAt: number, pin: string) => ({ ...sealSharePayload(payload(), RECIPIENT, pin), id, createdAt });
  const [older, newer, again] = [sent('older', 1, 'pin-a'), sent('newer', 2, 'pin-b'), sent('again', 3, 'pin-b')];
  const opens = (pin: string): string | undefined => openWaitingInvite([older, newer, again], RECIPIENT, pin)?.invite.id;

  assert.equal(opens('pin-a'), 'older');
  assert.equal(opens('pin-b'), 'again');
  assert.equal(opens('pin-c'), undefined);
});
