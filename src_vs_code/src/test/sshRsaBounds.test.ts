import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import { test, TestContext } from 'node:test';
import * as bounds from '../sshRsaBounds';
import { parsedKey } from '../sshAgentKeys';
import { parseSshPrivateKey } from '../sshKeyParse';
import { PrivateJwk, exponentPastModulus, generatedNumbers, numbersNear, primeOf, rigFile, rigKey, rsaKeyWithNumbers, rsaNumbersOf } from './openSshKeyRig';
import { PEM_FORMS, pemOf } from './pemRsaRig';

/**
 * The one RSA-bounds check every road to a served key goes through (#443), seen from outside: which road calls it,
 * what it answers, and what a person is told about a weak key their vault already holds.
 */

const HONEST = rsaNumbersOf(nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' }) as PrivateJwk);

/** The closed list of refusals: three fixed sentences, and the length sentence with a counted number. */
const FIXED = [bounds.RSA_EXPONENT_REASON, bounds.RSA_PRIMES_REASON, bounds.RSA_NUMBERS_REASON];
const isListed = (reason: string): boolean =>
  FIXED.includes(reason) || reason === bounds.rsaSizeReason(Number(/^the RSA key is (\d+) bits long/.exec(reason)?.[1] ?? NaN));

test('B1 every key the one road reads, in every format, goes through rsaKeyRefusal, and the key it returns is the key that was checked', (t: TestContext) => {
  const check = t.mock.method(bounds, 'rsaKeyRefusal');
  const rsa = rigKey('rsa');
  const texts: Record<string, string> = {
    'RSA, PKCS#8': rsa.pem,
    'RSA, PKCS#1': pemOf(rsaNumbersOf(rsa.jwk), 'pkcs1'),
    'RSA, OpenSSH format': rigFile(rsa),
    'Ed25519, PKCS#8': rigKey('ed25519').pem,
    'Ed25519, OpenSSH format': rigFile(rigKey('ed25519')),
    'ECDSA P-256, PKCS#8': rigKey('p256').pem,
    'ECDSA P-384, OpenSSH format': rigFile(rigKey('p384')),
  };
  for (const [road, text] of Object.entries(texts)) {
    check.mock.resetCalls();
    const result = parseSshPrivateKey(text, 'entry');
    assert.equal(result.ok, true, `${road}: ${result.ok ? '' : result.reason}`);
    assert.equal(check.mock.callCount(), 1, `${road}: the key went through the check once`);
    assert.equal(check.mock.calls[0].arguments[0], result.ok ? result.key.key : undefined, `${road}: the key served is the key checked`);
  }
});

test('B1 a refusal of the check is the answer of the road: the key is not served, whatever the format', (t: TestContext) => {
  t.mock.method(bounds, 'rsaKeyRefusal', () => bounds.RSA_NUMBERS_REASON);
  for (const text of [rigKey('rsa').pem, rigFile(rigKey('rsa')), rigKey('ed25519').pem]) {
    assert.deepEqual(parseSshPrivateKey(text, 'entry'), { ok: false, reason: bounds.RSA_NUMBERS_REASON });
  }
});

test('B2 a key that is not RSA passes the check; an RSA-PSS key, whose numbers the check cannot read, is not served at all', () => {
  for (const type of ['ed25519', 'p256', 'p384', 'p521'] as const) {
    assert.equal(bounds.rsaKeyRefusal(nodeCrypto.createPrivateKey(rigKey(type).pem)), undefined, type);
  }
  const pss = nodeCrypto.generateKeyPairSync('rsa-pss', { modulusLength: 512 }).privateKey;
  const pem = pss.export({ type: 'pkcs8', format: 'pem' }).toString();
  // If the agent ever serves this type, this row goes red: extend rsaKeyRefusal to it first (its JWK export throws).
  assert.deepEqual(parseSshPrivateKey(pem, 'entry'), { ok: false, reason: 'rsa-pss keys are not supported by this agent (Ed25519, RSA and ECDSA P-256/384/521 are)' });
});

test('B3 every refusal is from the closed list, and holds no number of the key', () => {
  const weak = [
    { ...HONEST, e: 1n, d: 1n },
    { ...HONEST, e: HONEST.e + 1n },
    { ...HONEST, e: 1n << 33n },
    generatedNumbers({ modulusLength: 512 }),
    exponentPastModulus(),
    numbersNear(primeOf(1034), primeOf(1014), 65537n, 2n),
    { ...HONEST, n: HONEST.n + 2n },
    { ...HONEST, iqmp: HONEST.iqmp + HONEST.p },
  ];
  for (const numbers of weak) {
    const reason = bounds.rsaNumbersRefusal(numbers);
    assert.ok(reason !== undefined && isListed(reason), `a sentence of the closed list: ${reason}`);
    const digits = [numbers.n, numbers.d, numbers.p, numbers.q].flatMap((value) => [value.toString(10), value.toString(16)]);
    assert.equal(digits.some((text) => text.length >= 8 && reason.includes(text.slice(0, 8))), false, 'no number of the key in the sentence');
  }
  assert.equal(bounds.rsaNumbersRefusal(HONEST), undefined, 'and the honest numbers pass');
});

test('B4 a weak key the vault already holds is refused with a sentence that names the entry, and nothing throws', () => {
  for (const form of PEM_FORMS) {
    let answer: ReturnType<typeof parsedKey> | undefined;
    assert.doesNotThrow(() => {
      answer = parsedKey(pemOf({ ...HONEST, e: 1n, d: 1n }, form), 'deploy key');
    });
    assert.deepEqual(answer, { ok: false, reason: `"deploy key" cannot be served: ${bounds.RSA_EXPONENT_REASON}` }, form);
  }
  const openSsh = parsedKey(rigFile(rsaKeyWithNumbers(generatedNumbers({ modulusLength: 512 }))), 'old key');
  assert.deepEqual(openSsh, { ok: false, reason: `"old key" cannot be served: ${bounds.rsaSizeReason(512)}` });
});
