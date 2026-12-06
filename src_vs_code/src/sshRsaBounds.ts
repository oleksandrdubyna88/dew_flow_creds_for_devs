import * as crypto from 'node:crypto';

/**
 * What an RSA key must be for the SSH agent to sign with it, whatever format it was stored in (#443). One check, on
 * the one road: `readPrivateKey` in `sshKeyParse.ts` runs `rsaKeyRefusal` on every key any reader gives it — PEM
 * (PKCS#1, PKCS#8), the OpenSSH format, and any reader added later — and the OpenSSH reader also runs
 * `rsaNumbersRefusal` before it builds a key from its numbers. `sshKeyRoadScan.test.ts` keeps it so.
 *
 * <p><b>Why the agent checks and not the library.</b> Plain Node (OpenSSL) imports, and signs with, an RSA key whose
 * exponents are both 1 — its signature is the bare padded hash, which anyone can make, so anyone could sign as the
 * key's owner — and keys of 512 bits, short enough to factor. The extension host (BoringSSL) refuses some of those at
 * import and not others. The bounds below give one answer on both, as far as the key reaches this check: a key the
 * library refuses at import is refused there, in the library's words.</p>
 *
 * <p><b>The bounds.</b> The modulus is 1024 to 16384 bits long (what `ssh-keygen` itself makes); the public exponent is
 * odd, at least 3 and below 2^33; the private exponent is below the modulus, the CRT coefficient below its prime; each
 * prime is at most 8 bits shorter than half of the modulus. Then the numbers must belong together: `n = p·q`,
 * `d·e ≡ 1` modulo `p−1` and `q−1`, `iqmp·q ≡ 1` modulo `p`, and the CRT exponents, when the key stores them, are
 * `d mod (p−1)` and `d mod (q−1)`. The bounds come first: they are cheap, they keep a number made to be slow away from
 * any multiplication, and they leave every prime hundreds of bits long, so nothing below divides by zero.</p>
 *
 * <p><b>The refusals are a closed list</b>: the length (with the number of bits counted), the exponent, the primes, the
 * numbers. No sentence holds a byte of the key. The JavaScript big integers are not constant-time: the check runs once
 * per load, on the person's own machine, on a value no caller chooses or repeats.</p>
 *
 * <p>Pure and `vscode`-free.</p>
 */

/** The shortest and the longest RSA key `ssh-keygen` makes (it says so itself: "minimum is 1024 bits", "maximum is 16384 bits"). */
export const RSA_MIN_BITS = 1024;
export const RSA_MAX_BITS = 16384;
/** The public exponent is below this. BoringSSL imports one of 33 bits and refuses one of 34 (measured); real keys use 65537. */
const RSA_EXPONENT_LIMIT = 1n << 33n;
/** A prime may be this many bits shorter than half of the modulus. Generators make the two primes the same length. */
const RSA_PRIME_SLACK_BITS = 8;

/** The numbers of an RSA key. `dp` and `dq` are there when the format stores them (PKCS#1 does, the OpenSSH format does not). */
export interface RsaKeyNumbers {
  readonly n: bigint;
  readonly e: bigint;
  readonly d: bigint;
  readonly p: bigint;
  readonly q: bigint;
  readonly iqmp: bigint;
  readonly dp?: bigint;
  readonly dq?: bigint;
}

export const rsaSizeReason = (bits: number): string =>
  `the RSA key is ${bits} bits long, and this agent serves RSA keys of ${RSA_MIN_BITS} to ${RSA_MAX_BITS} bits. ` +
  'Use a key of a length in that range, or an Ed25519 key';
export const RSA_EXPONENT_REASON =
  'the public exponent of the RSA key is not one this agent serves: it must be odd, at least 3 and below 2^33 ' +
  '(keys made by ssh-keygen and OpenSSL use 65537). Make a new key, or use an Ed25519 key';
export const RSA_PRIMES_REASON =
  'the two primes of the RSA key are not each about half of its length, which can make the key easy to break. ' +
  'Make a new key, or use an Ed25519 key';
export const RSA_NUMBERS_REASON =
  'the numbers of the RSA key do not belong together, so this agent does not sign with it. Do not use this key — ' +
  'export it again where it was made, or make a new key';

const bitsOf = (value: bigint): number => value.toString(2).length;

/** Odd, at least 3, below `RSA_EXPONENT_LIMIT`. An exponent of 1 makes the signature the bare padded hash; a long one makes signing slow. */
const exponentServed = (e: bigint): boolean => (e & 1n) === 1n && e >= 3n && e < RSA_EXPONENT_LIMIT;

/** Each prime is at most `RSA_PRIME_SLACK_BITS` shorter than half of the modulus: no prime small enough to be found. */
const primesBalanced = ({ n, p, q }: RsaKeyNumbers): boolean =>
  2 * (Math.min(bitsOf(p), bitsOf(q)) + RSA_PRIME_SLACK_BITS) >= bitsOf(n);

/** The stored CRT exponent, when there is one, is the one `d` gives. */
const crtExponentAgrees = (stored: bigint | undefined, d: bigint, prime: bigint): boolean =>
  stored === undefined || stored === d % (prime - 1n);

/** `n = p·q`, `d·e ≡ 1` modulo `p−1` and `q−1`, `iqmp·q ≡ 1` modulo `p`. After the bounds only. */
function congruencesHold({ n, e, d, p, q, iqmp }: RsaKeyNumbers): boolean {
  const de = d * e;
  return n === p * q && de % (p - 1n) === 1n && de % (q - 1n) === 1n && (iqmp * q) % p === 1n;
}

const lengthServed = ({ n }: RsaKeyNumbers): boolean => bitsOf(n) >= RSA_MIN_BITS && bitsOf(n) <= RSA_MAX_BITS;
const privateNumbersBelow = ({ n, d, p, iqmp }: RsaKeyNumbers): boolean => d < n && iqmp < p;
const crtExponentsAgree = ({ d, p, q, dp, dq }: RsaKeyNumbers): boolean => crtExponentAgrees(dp, d, p) && crtExponentAgrees(dq, d, q);

/**
 * The rules in the order they run, each with its refusal: the length, then the exponent, so a number made to be slow is
 * never multiplied; then the bounds that keep every prime hundreds of bits long; then the arithmetic.
 */
const RULES: ReadonlyArray<{ readonly holds: (numbers: RsaKeyNumbers) => boolean; readonly reason: (numbers: RsaKeyNumbers) => string }> = [
  { holds: lengthServed, reason: ({ n }) => rsaSizeReason(bitsOf(n)) },
  { holds: ({ e }) => exponentServed(e), reason: () => RSA_EXPONENT_REASON },
  { holds: privateNumbersBelow, reason: () => RSA_NUMBERS_REASON },
  { holds: primesBalanced, reason: () => RSA_PRIMES_REASON },
  { holds: congruencesHold, reason: () => RSA_NUMBERS_REASON },
  { holds: crtExponentsAgree, reason: () => RSA_NUMBERS_REASON },
];

/** Why the agent does not sign with an RSA key of these numbers, or `undefined` when it does: the first rule that fails. */
export function rsaNumbersRefusal(numbers: RsaKeyNumbers): string | undefined {
  const failed = RULES.find((rule) => !rule.holds(numbers));
  return failed?.reason(numbers);
}

interface RsaPrivateJwk {
  readonly n?: string;
  readonly e?: string;
  readonly d?: string;
  readonly p?: string;
  readonly q?: string;
  readonly qi?: string;
  readonly dp?: string;
  readonly dq?: string;
}

/** A JWK number; an absent one is zero, which no bound lets through. */
const jwkNumber = (value: string | undefined): bigint => {
  const hex = Buffer.from(value ?? '', 'base64url').toString('hex');
  return hex.length === 0 ? 0n : BigInt(`0x${hex}`);
};

/** The numbers of a private RSA key as the library holds them: the key's own JWK, whatever format it was read from. */
function numbersOf(key: crypto.KeyObject): RsaKeyNumbers {
  const jwk = key.export({ format: 'jwk' }) as RsaPrivateJwk;
  const [n, e, d, p, q, iqmp, dp, dq] = [jwk.n, jwk.e, jwk.d, jwk.p, jwk.q, jwk.qi, jwk.dp, jwk.dq].map(jwkNumber);
  return { n, e, d, p, q, iqmp, dp, dq };
}

/**
 * An RSA key the agent may serve. An `rsa-pss` key is not one: the agent does not serve that type (`sshKeyParse.ts`
 * refuses it by name), and the library cannot export its numbers as a JWK. `sshRsaBounds.test.ts` row B2 pins that
 * refusal, so serving the type later turns that row red here first.
 */
const isRsa = (key: crypto.KeyObject): boolean => key.asymmetricKeyType === 'rsa';

/**
 * Why the agent does not sign with this private key, or `undefined` when it may: a key that is not RSA passes, an RSA
 * key is held to the bounds above. Never throws: a key whose numbers cannot be read is refused as numbers that do not
 * belong together.
 */
export function rsaKeyRefusal(key: crypto.KeyObject): string | undefined {
  if (!isRsa(key)) {
    return undefined;
  }
  try {
    return rsaNumbersRefusal(numbersOf(key));
  } catch {
    return RSA_NUMBERS_REASON;
  }
}
