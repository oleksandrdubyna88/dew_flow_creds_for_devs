import assert from 'node:assert/strict';
import { stored as mint } from '../storedSecret';
import { test } from 'node:test';
import {
  isCorruptSecret,
  isLockedSecret,
  isWovenSecret,
  lockSecret,
  plainSecret,
  readSecret,
  unlockSecret,
} from '../secretEnvelope';

/**
 * The self-describing secret. Two features need it — a woven password and a PIN-protected entry —
 * and both need the same thing: the value and the fact of its protection written in ONE operation,
 * because the keychain and `globalState` are not one transaction and a mark that can exist without
 * its value is unreadable data.
 */

const ACCOUNT = 'account-1';
const PIN = 'correct-horse-battery';

test('a string this build never wrote is a plaintext secret, which is what it is', () => {
  // The whole migration: no pass over existing vaults, and a rolled-back build reads its own writes.
  assert.deepEqual(readSecret(mint('hunter2')), { kind: 'value', value: 'hunter2', woven: false });
  assert.deepEqual(readSecret(mint('{ not json')), { kind: 'value', value: '{ not json', woven: false });
  // NOT `{"v":99}` — that is an envelope from a NEWER build, and handing a future version back as
  // a password is precisely the defect the review found. It is refused, not read.
  assert.equal(readSecret(mint('{"v":99}')).kind, 'corrupt');
  assert.deepEqual(readSecret(undefined), { kind: 'absent' });
});

test('an ordinary secret is still stored as the bare string, byte for byte', () => {
  // Nothing is gained by wrapping the ordinary case, and everything already written stays as it is.
  assert.equal(plainSecret('hunter2'), 'hunter2');
});

test('a woven mark travels with its value and comes back with it', () => {
  const stored = plainSecret('AaBbCc', true);

  assert.notEqual(stored, 'AaBbCc', 'the mark has to be somewhere, and it is inside');
  assert.deepEqual(readSecret(mint(stored)), { kind: 'value', value: 'AaBbCc', woven: true });
  assert.ok(isWovenSecret(mint(stored)));
});

test('a locked envelope holds the plaintext NOWHERE', async () => {
  // The finding this test exists for: an envelope that stores the value beside `pinWrapped: true`
  // reads as protection and is none. Blunt on purpose, like the card's "no value reaches the page".
  const stored = await lockSecret('hunter2', ACCOUNT, PIN);

  assert.ok(!stored.includes('hunter2'), 'the secret must not appear in what is written');
  assert.ok(isLockedSecret(mint(stored)));
});

test('the value comes back with the PIN, and only with it', async () => {
  const stored = await lockSecret('hunter2', ACCOUNT, PIN);
  const read = readSecret(mint(stored));
  assert.equal(read.kind, 'locked');

  if (read.kind === 'locked') {
    assert.equal(await unlockSecret(read.envelope, ACCOUNT, PIN), 'hunter2');
    await assert.rejects(unlockSecret(read.envelope, ACCOUNT, 'the-wrong-pin'));
    await assert.rejects(unlockSecret(read.envelope, 'another-account', PIN), 'the account is bound in too');
  }
});

test('woven and locked are independent — a woven password inside a protected entry stays both', async () => {
  const stored = await lockSecret('AaBbCc', ACCOUNT, PIN, true);
  const read = readSecret(mint(stored));

  assert.equal(read.kind, 'locked');
  assert.equal(read.kind === 'locked' && read.woven, true, 'both marks survive');
  if (read.kind === 'locked') {
    assert.equal(await unlockSecret(read.envelope, ACCOUNT, PIN), 'AaBbCc');
  }
});

test('two locks of one value differ, so nothing about the plaintext leaks through the envelope', async () => {
  const one = await lockSecret('hunter2', ACCOUNT, PIN);
  const two = await lockSecret('hunter2', ACCOUNT, PIN);

  assert.notEqual(one, two, 'a fresh data key and fresh salts every time');
});

test('a truncated envelope is refused rather than served as somebody old password', async () => {
  // An interrupted keychain write leaves envelope-shaped text that will not parse. Reading it as a
  // plain value hands CIPHERTEXT to whatever asked for a password — and lets the next save
  // overwrite the original with it.
  const whole = await lockSecret('hunter2', ACCOUNT, PIN);
  const truncated = whole.slice(0, Math.floor(whole.length / 2));

  const read = readSecret(mint(truncated));

  assert.equal(read.kind, 'corrupt');
  assert.ok(isCorruptSecret(mint(truncated)));
  assert.equal(readSecret(mint('hunter2')).kind, 'value', 'and a genuine legacy password is still a value');
});

/** #579: `mergeProfiles` reads every value of an account, so one text that throws here stops the sync of all of them. */
test('no stored text makes the reader throw, and an envelope with a null, primitive or gutted lock is damaged', async () => {
  const whole = JSON.parse(await lockSecret('v', 'a1', '1234')) as { lock: { wrap: object; sealed: object } };
  const odd: unknown[] = [null, 0, 1, '', 'x', true, [], {}];
  const locks = [
    ...odd,
    ...odd.flatMap((one) => [{ ...whole.lock, sealed: one }, { ...whole.lock, wrap: one }]),
    ...['salt', 'iv', 'tag', 'data'].flatMap((field) => [
      { ...whole.lock, sealed: { ...whole.lock.sealed, [field]: null } },
      { ...whole.lock, wrap: { ...whole.lock.wrap, [field]: null } },
    ]),
  ];
  for (const lock of locks) {
    assert.equal(readSecret(mint(JSON.stringify({ v: 1, lock }))).kind, 'corrupt', JSON.stringify(lock));
  }
  for (const text of ['null', '1', '[]', '{}', '"v"', '{"v":1', '{"v":1,', '{"v":null}', '{"v":1}', '{"v":1,"value":null}']) {
    assert.doesNotThrow(() => readSecret(mint(text)), text);
  }
});
