import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import { test } from 'node:test';
import { RSA_EXPONENT, RSA_NUMBERS, RSA_PRIMES, RSA_SIZE, accepted, refused } from './openSshKeyAsserts';
import {
  PrivateJwk,
  RsaNumbers,
  exponentPastModulus,
  generatedNumbers,
  numbersNear,
  primeOf,
  rigFile,
  rsaKeyWithNumbers,
  rsaNumbersOf,
} from './openSshKeyRig';
import { PEM_FORMS, PemForm, PemRsaNumbers, pemOf, withCrtExponents } from './pemRsaRig';

/**
 * The RSA bounds on the PEM road (#443): a key in PKCS#1 (`-----BEGIN RSA PRIVATE KEY-----`) or PKCS#8
 * (`-----BEGIN PRIVATE KEY-----`) gets the same answer as the same numbers in the OpenSSH format. Before #443 the PEM
 * road was `createPrivateKey` and nothing more, and on Node (OpenSSL) it read and signed with a key whose exponents
 * are 1 — its signature is the bare padded hash, which anyone can make — and with a key of 512 bits.
 *
 * <p>Every number is generated when the test runs; the DER is written by `pemRsaRig.ts`. Every row goes through
 * `parseSshPrivateKey`, the road every caller takes. What this file does not prove: the extension host (BoringSSL),
 * which refuses some of these keys at import, before the bounds run, in its own words.</p>
 */

const generated = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const HONEST = rsaNumbersOf(generated.export({ format: 'jwk' }) as PrivateJwk);
const LIMIT = 1n << 33n;

const eachForm = (numbers: RsaNumbers | PemRsaNumbers, family: RegExp, why: string): void => {
  for (const form of PEM_FORMS) {
    refused(pemOf(numbers, form), family, `${form}: ${why}`);
  }
};

test('the fixture: the rig writes, in both PEM forms, the key the library itself exports, and the PEM road reads it', () => {
  const library: Record<PemForm, string> = {
    pkcs1: generated.export({ type: 'pkcs1', format: 'pem' }).toString(),
    pkcs8: generated.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
  const print = accepted(library.pkcs8, 'the library PKCS#8 export').fingerprint;
  for (const form of PEM_FORMS) {
    assert.equal(pemOf(HONEST, form).trim(), library[form].trim(), `${form}: the rig's text is the library's, byte for byte`);
    assert.equal(accepted(library[form], `a generated 2048-bit key, ${form}`).fingerprint, print);
  }
  assert.equal(accepted(rigFile(rsaKeyWithNumbers(HONEST)), 'the same numbers in the OpenSSH format').fingerprint, print);
});

test('P1 exponents of 1 are refused in both PEM forms: such a key signs with the bare padded hash, which anyone can make', () => {
  eachForm({ ...HONEST, e: 1n, d: 1n }, RSA_EXPONENT, 'e = 1 and d = 1 over real primes');
});

test('P1 the public exponent is odd, at least 3 and below 2^33, in both PEM forms', () => {
  eachForm({ ...HONEST, e: HONEST.e + 1n }, RSA_EXPONENT, 'an even exponent');
  eachForm({ ...HONEST, e: LIMIT }, RSA_EXPONENT, 'e = 2^33');
  eachForm(numbersNear(HONEST.p, HONEST.q, LIMIT + 1n, 2n), RSA_EXPONENT, 'the first odd exponent past 2^33 these primes allow');
  const three = generatedNumbers({ modulusLength: 2048, publicExponent: 3 });
  const largest = numbersNear(HONEST.p, HONEST.q, LIMIT - 1n, -2n);
  for (const form of PEM_FORMS) {
    accepted(pemOf(three, form), `${form}: e = 3, the smallest`);
    accepted(pemOf(largest, form), `${form}: an exponent of 33 bits, the largest`);
  }
});

test('P1 an RSA key of 512 bits is refused in both PEM forms and told its length', () => {
  for (const form of PEM_FORMS) {
    const reason = refused(pemOf(generatedNumbers({ modulusLength: 512 }), form), RSA_SIZE, `${form}: a real key of 512 bits`);
    assert.match(reason, /^the RSA key is 512 bits long, and this agent serves RSA keys of 1024 to 16384 bits/);
    accepted(pemOf(generatedNumbers({ modulusLength: 1024 }), form), `${form}: a real key of 1024 bits`);
  }
});

test('P1 the private exponent is below the modulus, in both PEM forms', () => {
  eachForm(exponentPastModulus(), RSA_NUMBERS, 'another private exponent of the same key, past the modulus');
});

test('P1 each prime is about half of the modulus, in both PEM forms', () => {
  const far = numbersNear(primeOf(1034), primeOf(1014), 65537n, 2n);
  eachForm(far, RSA_PRIMES, 'primes of 1034 and 1014 bits: every congruence holds');
  const near = numbersNear(primeOf(1028), primeOf(1020), 65537n, 2n);
  for (const form of PEM_FORMS) {
    accepted(pemOf(near, form), `${form}: primes of 1028 and 1020 bits`);
  }
});

test('P2 every relation between the numbers is checked, each one alone, in both PEM forms', () => {
  const other = generatedNumbers({ modulusLength: 2048 });
  const crt = withCrtExponents(HONEST);
  eachForm({ ...HONEST, n: other.n }, RSA_NUMBERS, 'n is not p·q (another modulus of the same length)');
  eachForm({ ...HONEST, d: HONEST.d - 2n }, RSA_NUMBERS, 'd·e is not 1 modulo p − 1 and q − 1');
  eachForm({ ...HONEST, iqmp: HONEST.iqmp + HONEST.p }, RSA_NUMBERS, 'iqmp is past p');
  eachForm({ ...HONEST, iqmp: HONEST.iqmp === 1n ? 2n : HONEST.iqmp - 1n }, RSA_NUMBERS, 'iqmp·q is not 1 modulo p');
  eachForm({ ...crt, dp: crt.dp ^ 1n }, RSA_NUMBERS, 'dp is not d mod (p − 1)');
  eachForm({ ...crt, dq: crt.dq ^ 1n }, RSA_NUMBERS, 'dq is not d mod (q − 1)');
  eachForm({ ...HONEST, p: HONEST.q, q: HONEST.p }, RSA_NUMBERS, 'p and q swapped: iqmp is the inverse of the wrong prime');
});

test('P3 the two formats give one answer: the same weak numbers get the same sentence as PEM and in the OpenSSH format', () => {
  const rows: Array<[RsaNumbers, RegExp]> = [
    [{ ...HONEST, e: 1n, d: 1n }, RSA_EXPONENT],
    [numbersNear(primeOf(1034), primeOf(1014), 65537n, 2n), RSA_PRIMES],
    [exponentPastModulus(), RSA_NUMBERS],
    [generatedNumbers({ modulusLength: 512 }), RSA_SIZE],
  ];
  for (const [numbers, family] of rows) {
    const openSsh = refused(rigFile(rsaKeyWithNumbers(numbers)), family, 'the OpenSSH format');
    for (const form of PEM_FORMS) {
      assert.equal(refused(pemOf(numbers, form), family, form), openSsh, `${form} says what the OpenSSH format says`);
    }
  }
});
