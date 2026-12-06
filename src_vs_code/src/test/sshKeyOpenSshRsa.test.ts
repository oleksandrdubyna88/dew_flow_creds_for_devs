import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import { test, TestContext } from 'node:test';
import { DAMAGED, RSA_SIZE, accepted, refused } from './openSshKeyAsserts';
import { PrivateJwk, RsaNumbers, rigFile, rigKey, rsaKeyWithNumbers, rsaLambda, rsaNumbersFor, rsaNumbersOf } from './openSshKeyRig';

/**
 * The bounds the agent's reader of the OpenSSH key format puts on the numbers of an RSA key (#440, the security
 * review of the reader). The numbers of a file can belong together — `n = p·q`, `d·e ≡ 1`, `iqmp·q ≡ 1` — and still
 * be no key anyone should sign with: exponents of 1, a modulus anyone can factor, a file made to keep the library
 * busy. One library refuses some of these at import and another refuses none, so the reader refuses them itself,
 * before it builds a key.
 *
 * <p>Every number is generated here, when the test runs. Numbers no generator gives are computed from generated
 * primes. What this file does not prove: what the PEM road does with the same numbers (it is not changed here).</p>
 *
 * <p>Row W1 is here because it needs the same numbers: the bytes the reader makes from a private number of an RSA
 * key are overwritten when the read ends.</p>
 */

const RSA = rigKey('rsa');
const HONEST = rsaNumbersOf(RSA.jwk);
const { p: P, q: Q } = HONEST;

const fileOf = (numbers: RsaNumbers): string => rigFile(rsaKeyWithNumbers(numbers));
const bitsOf = (value: bigint): number => value.toString(2).length;
const prime = (bits: number): bigint => nodeCrypto.generatePrimeSync(bits, { bigint: true });
const generatedNumbers = (options: { modulusLength: number; publicExponent?: number }): RsaNumbers =>
  rsaNumbersOf(nodeCrypto.generateKeyPairSync('rsa', options).privateKey.export({ format: 'jwk' }) as PrivateJwk);

/** The numbers of the nearest odd exponent, from `from` in steps of `step`, that has an inverse for these primes. */
function numbersNear(p: bigint, q: bigint, from: bigint, step: bigint): RsaNumbers {
  for (let e = from; ; e += step) {
    const numbers = rsaNumbersFor(p, q, e);
    if (numbers !== undefined) {
      return numbers;
    }
  }
}

test('the fixture: the numbers of a generated RSA key, written by the rig from numbers, are the key the PEM road reads', () => {
  assert.equal(accepted(fileOf(HONEST), 'the honest numbers').fingerprint, accepted(RSA.pem, 'the same key as PEM').fingerprint);
  assert.deepEqual(rsaNumbersFor(P, Q, HONEST.e), HONEST, 'and the rig computes the numbers the library generated');
});

test('S1 exponents of 1 are refused: such a key signs with the bare padded hash, which anyone can make', () => {
  refused(fileOf({ ...HONEST, e: 1n, d: 1n }), DAMAGED, 'e = 1 and d = 1 over real primes: every congruence holds');
});

test('S1 the public exponent is odd, at least 3 and below 2^33', () => {
  const limit = 1n << 33n;
  const three = generatedNumbers({ modulusLength: 2048, publicExponent: 3 });
  assert.equal(three.e, 3n);
  accepted(fileOf(three), 'e = 3, the smallest');
  const largest = numbersNear(P, Q, limit - 1n, -2n);
  assert.ok(largest.e < limit && bitsOf(largest.e) === 33, 'an exponent of 33 bits');
  accepted(fileOf(largest), 'the largest exponents: 33 bits');
  refused(fileOf(numbersNear(P, Q, limit + 1n, 2n)), DAMAGED, 'the first exponent of 34 bits that these primes allow');
  refused(fileOf(numbersNear(P, Q, (1n << 2047n) + 1n, 2n)), DAMAGED, 'an exponent as long as the modulus');
  // An even exponent has no inverse modulo the even p − 1, so no private exponent can belong to it: refused before this rule too.
  refused(fileOf({ ...HONEST, e: HONEST.e + 1n }), DAMAGED, 'an even exponent');
});

test('S1 an RSA key is 1024 to 16384 bits long, and a key outside that is told its length', () => {
  for (const bits of [512, 768]) {
    const reason = refused(fileOf(generatedNumbers({ modulusLength: bits })), RSA_SIZE, `a real key of ${bits} bits`);
    assert.match(reason, new RegExp(`^the RSA key is ${bits} bits long, and this agent serves RSA keys of 1024 to 16384 bits`));
  }
  accepted(fileOf(generatedNumbers({ modulusLength: 1024 })), 'a real key of 1024 bits, the shortest OpenSSH itself takes');
  const tooLong = refused(fileOf({ ...HONEST, n: (1n << 16384n) + 1n }), RSA_SIZE, 'a modulus of 16385 bits');
  assert.match(tooLong, /^the RSA key is 16385 bits long/);
  refused(fileOf({ ...HONEST, n: (1n << 16383n) + 1n }), DAMAGED, 'a modulus of 16384 bits passes the length rule, and is not the product of the primes');
});

/**
 * A generated key with another private exponent of its own: the first one past the modulus, `d + k·lcm(p−1, q−1)`.
 * Only a key where that exponent is no longer than the modulus is taken — OpenSSL signs with such a one, and refuses a
 * longer one by itself, so only this case shows the reader's rule.
 */
function exponentPastModulus(): RsaNumbers {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const key = generatedNumbers({ modulusLength: 1024 });
    const lambda = rsaLambda(key.p, key.q);
    const beyond = key.d + ((key.n - key.d) / lambda + 1n) * lambda;
    if (bitsOf(beyond) === bitsOf(key.n)) {
      return { ...key, d: beyond };
    }
  }
  throw new Error('no generated key in 40 had a further private exponent as long as its modulus');
}

test('S1 the private exponent is below the modulus', () => {
  const key = exponentPastModulus();
  assert.ok(key.d >= key.n && (key.d * key.e) % rsaLambda(key.p, key.q) === 1n, 'another exponent of the same key, past the modulus');
  refused(fileOf(key), DAMAGED, 'd + k·lcm(p−1, q−1) ≥ n');
});

test('S1 the CRT coefficient is below its prime', () => {
  // Never red on Node: OpenSSL imports this key and then refuses to sign with it, so the reader's self-test already said
  // damage. The rule is the reader's own all the same: the answer must not depend on which library runs.
  const beyond = HONEST.iqmp + P;
  assert.equal((beyond * Q) % P, 1n, 'another inverse of q modulo p, past p');
  refused(fileOf({ ...HONEST, iqmp: beyond }), DAMAGED, 'iqmp + p');
});

test('S1 each prime is about half of the modulus: at most 8 bits shorter than half its length', () => {
  const near = numbersNear(prime(1028), prime(1020), 65537n, 2n);
  assert.equal(2 * (bitsOf(near.q) + 8) >= bitsOf(near.n), true, 'the shorter prime is within 8 bits of half');
  accepted(fileOf(near), 'primes of 1028 and 1020 bits');
  const far = numbersNear(prime(1034), prime(1014), 65537n, 2n);
  assert.equal(2 * (bitsOf(far.q) + 8) >= bitsOf(far.n), false, 'the shorter prime is more than 8 bits short of half');
  refused(fileOf(far), DAMAGED, 'primes of 1034 and 1014 bits: every congruence holds');
});

const evenHex = (value: bigint): string => {
  const hex = value.toString(16);
  return hex.length % 2 === 0 ? hex : `0${hex}`;
};

/** `d mod (prime − 1)` as the hex the reader turns into bytes, for both primes of a key. */
const crtExponents = (numbers: RsaNumbers): Array<{ numbers: RsaNumbers; hex: string }> =>
  [numbers.p, numbers.q].map((one) => ({ numbers, hex: evenHex(numbers.d % (one - 1n)) }));

/**
 * A generated key and one of its CRT exponents whose first byte has the high bit set, or has it clear. A DER INTEGER
 * with the high bit set gets a zero in front, which is a second buffer; so the two cases are two roads in the reader.
 */
function crtExponent(highBit: boolean): { numbers: RsaNumbers; hex: string } {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const found = crtExponents(generatedNumbers({ modulusLength: 1024 })).find(({ hex }) => parseInt(hex.slice(0, 2), 16) >= 0x80 === highBit);
    if (found !== undefined) {
      return found;
    }
  }
  throw new Error(`no generated key in 40 had a CRT exponent with the high bit ${highBit ? 'set' : 'clear'}`);
}

/**
 * Every buffer that held the bytes made from `hex` during the read that just ended: the result of `Buffer.from(hex, 'hex')`,
 * and each result of a `Buffer.concat` that took such a buffer — the copy with a zero in front, the DER INTEGER, the whole DER.
 */
function buffersThatHeld(hex: string, from: readonly { arguments: readonly unknown[]; result?: unknown }[], concat: typeof from): Buffer[] {
  const held = from.filter((call) => call.arguments[0] === hex && call.arguments[1] === 'hex').map((call) => call.result);
  for (const call of concat) {
    const parts = call.arguments[0];
    if (Array.isArray(parts) && parts.some((part) => held.includes(part))) {
      held.push(call.result);
    }
  }
  return held.filter((one): one is Buffer => Buffer.isBuffer(one));
}

test('W1 the bytes of d mod (p − 1) are overwritten when the read ends: the buffer made from the number, and the copy with a zero in front', (t: TestContext) => {
  const from = t.mock.method(Buffer, 'from');
  const concat = t.mock.method(Buffer, 'concat');
  for (const highBit of [true, false]) {
    const { numbers, hex } = crtExponent(highBit);
    const file = fileOf(numbers);
    from.mock.resetCalls();
    concat.mock.resetCalls();
    accepted(file, `a key whose CRT exponent has the high bit ${highBit ? 'set' : 'clear'}`);
    const held = buffersThatHeld(hex, from.mock.calls, concat.mock.calls);
    // The number's own bytes, the DER INTEGER and the whole DER; with the high bit set, also the copy with a zero in front.
    const own = 1 + Number(highBit);
    assert.equal(held.length, own + 2, 'the test saw every buffer the bytes went through');
    assert.deepEqual(held.slice(0, own).map((one) => one.length), [hex.length / 2, hex.length / 2 + 1].slice(0, own), 'first the number, at its own length');
    const left = held.filter((one) => one.some((byte) => byte !== 0)).map((one) => `${one.length} bytes`);
    assert.deepEqual(left, [], `high bit ${highBit ? 'set' : 'clear'}: buffers that still hold the number after the read`);
  }
});

test('S2 a file made to keep the library busy is refused before any key is built or any signature is made', (t: TestContext) => {
  // n = 3·q with a q of 16381 bits (not a prime; nothing here asks) and an exponent of 16001 bits. Every congruence
  // holds, and signing with it takes seconds.
  const slow = numbersNear(3n, (1n << 16380n) + 1n, (1n << 16000n) + 1n, 2n);
  assert.equal((slow.d * slow.e) % rsaLambda(slow.p, slow.q), 1n, 'the numbers belong together');
  assert.ok(bitsOf(slow.n) <= 16384, 'and the modulus is not too long');
  // The same modulus with an ordinary exponent: only the size of the primes is wrong.
  const lopsided = numbersNear(3n, slow.q, 65537n, 2n);
  // And real primes with an exponent as long as the modulus: only the exponent is wrong.
  const longExponent = numbersNear(P, Q, (1n << 2047n) + 1n, 2n);
  const files = [fileOf(slow), fileOf(lopsided), fileOf(longExponent)];
  const built = t.mock.method(nodeCrypto, 'createPrivateKey');
  const signed = t.mock.method(nodeCrypto, 'sign');
  refused(files[0], DAMAGED, 'an exponent of 16001 bits over a prime of 2 bits');
  refused(files[1], DAMAGED, 'a prime of 2 bits');
  refused(files[2], DAMAGED, 'an exponent of 2048 bits');
  assert.equal(built.mock.callCount(), 0, 'no key was built from any of the three files');
  assert.equal(signed.mock.callCount(), 0, 'and nothing was signed');
});
