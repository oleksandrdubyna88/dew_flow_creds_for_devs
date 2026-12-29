import * as crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { encodeString } from '../sshAgentProtocol';

/**
 * A writer of `openssh-key-v1` files for the tests of the agent's reader (#440), with every field replaceable.
 *
 * <p>The keys are made by Node when the test runs: no key material is committed. The writer is test code and is
 * not the reader's mirror by trust: `sshKeyOpenSshReal.test.ts` hands a file it wrote to the real `ssh-keygen`
 * and compares the public key that tool prints (row R8).</p>
 */

export type RigType = 'ed25519' | 'rsa' | 'p256' | 'p384' | 'p521';

export const RIG_TYPES: readonly RigType[] = ['ed25519', 'rsa', 'p256', 'p384', 'p521'];

interface TypeFacts {
  readonly sshName: string;
  readonly curve?: string;
  readonly curveId?: string;
}

const FACTS: Record<RigType, TypeFacts> = {
  ed25519: { sshName: 'ssh-ed25519' },
  rsa: { sshName: 'ssh-rsa' },
  p256: { sshName: 'ecdsa-sha2-nistp256', curve: 'prime256v1', curveId: 'nistp256' },
  p384: { sshName: 'ecdsa-sha2-nistp384', curve: 'secp384r1', curveId: 'nistp384' },
  p521: { sshName: 'ecdsa-sha2-nistp521', curve: 'secp521r1', curveId: 'nistp521' },
};

export interface PrivateJwk {
  n?: string;
  e?: string;
  d?: string;
  p?: string;
  q?: string;
  qi?: string;
  x?: string;
  y?: string;
}

/** One generated key: its PKCS#8 PEM (the road that was always read), its numbers, and its SSH public blob. */
export interface RigKey {
  readonly type: RigType;
  readonly sshName: string;
  readonly pem: string;
  readonly jwk: PrivateJwk;
  readonly publicBlob: Buffer;
}

export const bytes = (value: string | undefined): Buffer => Buffer.from(value ?? '', 'base64url');

/** An SSH mpint: no surplus zero, one zero in front of a set high bit, and the empty string for zero. */
export function mpint(value: Buffer): Buffer {
  const trimmed = withoutLeadingZeros(value);
  // An empty buffer has no first byte: `undefined & 0x80` is 0, so zero stays the empty string.
  return encodeString((trimmed[0] & 0x80) !== 0 ? Buffer.concat([Buffer.from([0]), trimmed]) : trimmed);
}

function withoutLeadingZeros(value: Buffer): Buffer {
  let start = 0;
  while (start < value.length && value[start] === 0) {
    start += 1;
  }
  return value.subarray(start);
}

export function uint32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0);
  return out;
}

function generated(type: RigType): crypto.KeyObject {
  if (type === 'ed25519') {
    return crypto.generateKeyPairSync('ed25519').privateKey;
  }
  if (type === 'rsa') {
    return crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  }
  return crypto.generateKeyPairSync('ec', { namedCurve: FACTS[type].curve as string }).privateKey;
}

/** The uncompressed point `0x04 || X || Y`. */
export function ecPoint(jwk: PrivateJwk): Buffer {
  return Buffer.concat([Buffer.from([4]), bytes(jwk.x), bytes(jwk.y)]);
}

function publicBlobOf(type: RigType, jwk: PrivateJwk): Buffer {
  const name = encodeString(FACTS[type].sshName);
  if (type === 'ed25519') {
    return Buffer.concat([name, encodeString(bytes(jwk.x))]);
  }
  if (type === 'rsa') {
    return Buffer.concat([name, mpint(bytes(jwk.e)), mpint(bytes(jwk.n))]);
  }
  return Buffer.concat([name, encodeString(FACTS[type].curveId as string), encodeString(ecPoint(jwk))]);
}

export function rigKey(type: RigType): RigKey {
  const key = generated(type);
  const jwk = key.export({ format: 'jwk' }) as PrivateJwk;
  return {
    type,
    sshName: FACTS[type].sshName,
    pem: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
    jwk,
    publicBlob: publicBlobOf(type, jwk),
  };
}

/** The group order of each curve, as hex. `sshKeyOpenSsh.test.ts` checks them against the library before it uses them. */
export const CURVE_ORDERS: Record<'p256' | 'p384' | 'p521', string> = {
  p256: 'ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551',
  p384: 'ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973',
  p521: `01${'ff'.repeat(32)}fa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409`,
};

export const curveOf = (type: RigType): string => FACTS[type].curve as string;

/** A big number as its bytes, with no leading zero. */
export function bigBytes(value: bigint): Buffer {
  const hex = value.toString(16);
  return Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, 'hex');
}

/**
 * An ECDSA key with a chosen private number and the point `claimed` says belongs to it — by default the point the
 * library's own ECDH computes for `scalar`. For the edges of the range, where no key can be generated.
 */
export function ecKeyWithScalar(type: 'p256' | 'p384' | 'p521', scalar: bigint, claimed: bigint = scalar): RigKey {
  const ecdh = crypto.createECDH(curveOf(type));
  ecdh.setPrivateKey(bigBytes(claimed));
  const point = ecdh.getPublicKey();
  const half = (point.length - 1) / 2;
  const jwk: PrivateJwk = {
    d: bigBytes(scalar).toString('base64url'),
    x: point.subarray(1, 1 + half).toString('base64url'),
    y: point.subarray(1 + half).toString('base64url'),
  };
  return { type, sshName: FACTS[type].sshName, pem: '', jwk, publicBlob: publicBlobOf(type, jwk) };
}

export const bigOf = (value: string | undefined): bigint => BigInt(`0x${bytes(value).toString('hex') || '0'}`);

function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [a, b];
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x;
}

/** `a⁻¹ mod m` by the extended Euclidean algorithm, or `undefined` when the two share a factor. */
export function inverseMod(a: bigint, m: bigint): bigint | undefined {
  let [r0, r1, s0, s1] = [a % m, m, 1n, 0n];
  while (r1 !== 0n) {
    const quotient = r0 / r1;
    [r0, r1, s0, s1] = [r1, r0 - quotient * r1, s1, s0 - quotient * s1];
  }
  return r0 === 1n ? ((s0 % m) + m) % m : undefined;
}

/** The six numbers of an RSA key as the OpenSSH format stores them. */
export interface RsaNumbers {
  readonly n: bigint;
  readonly e: bigint;
  readonly d: bigint;
  readonly iqmp: bigint;
  readonly p: bigint;
  readonly q: bigint;
}

/** `lcm(p − 1, q − 1)`: the private exponent is the public one's inverse modulo this. */
export const rsaLambda = (p: bigint, q: bigint): bigint => ((p - 1n) * (q - 1n)) / gcd(p - 1n, q - 1n);

/** The numbers that belong to `p`, `q` and `e`, or `undefined` when `e` has no inverse (it shares a factor with `p − 1` or `q − 1`). */
export function rsaNumbersFor(p: bigint, q: bigint, e: bigint): RsaNumbers | undefined {
  const d = inverseMod(e, rsaLambda(p, q));
  const iqmp = inverseMod(q, p);
  return d === undefined || iqmp === undefined ? undefined : { n: p * q, e, d, iqmp, p, q };
}

export function rsaNumbersOf(j: PrivateJwk): RsaNumbers {
  return { n: bigOf(j.n), e: bigOf(j.e), d: bigOf(j.d), iqmp: bigOf(j.qi), p: bigOf(j.p), q: bigOf(j.q) };
}

/** An RSA key file's subject with chosen numbers, right or wrong — for the edges, where no key can be generated. */
export function rsaKeyWithNumbers(numbers: RsaNumbers): RigKey {
  const text = (value: bigint): string => bigBytes(value).toString('base64url');
  const jwk: PrivateJwk = { n: text(numbers.n), e: text(numbers.e), d: text(numbers.d), qi: text(numbers.iqmp), p: text(numbers.p), q: text(numbers.q) };
  return { type: 'rsa', sshName: FACTS.rsa.sshName, pem: '', jwk, publicBlob: publicBlobOf('rsa', jwk) };
}

const bitLength = (value: bigint): number => value.toString(2).length;

/** A prime of `bits` bits, generated now. */
export const primeOf = (bits: number): bigint => crypto.generatePrimeSync(bits, { bigint: true });

/** The numbers of an RSA key Node generates now. */
export const generatedNumbers = (options: { modulusLength: number; publicExponent?: number }): RsaNumbers =>
  rsaNumbersOf(crypto.generateKeyPairSync('rsa', options).privateKey.export({ format: 'jwk' }) as PrivateJwk);

/** The numbers of the nearest odd exponent, from `from` in steps of `step`, that has an inverse for these primes. */
export function numbersNear(p: bigint, q: bigint, from: bigint, step: bigint): RsaNumbers {
  for (let e = from; ; e += step) {
    const numbers = rsaNumbersFor(p, q, e);
    if (numbers !== undefined) {
      return numbers;
    }
  }
}

/**
 * A generated key with another private exponent of its own: the first one past the modulus, `d + k·lcm(p−1, q−1)`.
 * Only a key where that exponent is no longer than the modulus is taken — OpenSSL signs with such a one, and refuses a
 * longer one by itself, so only this case shows the reader's rule.
 */
export function exponentPastModulus(): RsaNumbers {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const key = generatedNumbers({ modulusLength: 1024 });
    const lambda = rsaLambda(key.p, key.q);
    const beyond = key.d + ((key.n - key.d) / lambda + 1n) * lambda;
    if (bitLength(beyond) === bitLength(key.n)) {
      return { ...key, d: beyond };
    }
  }
  throw new Error('no generated key in 40 had a further private exponent as long as its modulus');
}

/** The private fields of one key as the format orders them, each replaceable by `over`. */
export function privateFields(key: RigKey, over: Record<string, Buffer> = {}): Buffer {
  const j = key.jwk;
  const named: Record<RigType, () => [string, Buffer][]> = {
    ed25519: () => [
      ['public', encodeString(bytes(j.x))],
      ['private', encodeString(Buffer.concat([bytes(j.d), bytes(j.x)]))],
    ],
    rsa: () => [
      ['n', mpint(bytes(j.n))],
      ['e', mpint(bytes(j.e))],
      ['d', mpint(bytes(j.d))],
      ['iqmp', mpint(bytes(j.qi))],
      ['p', mpint(bytes(j.p))],
      ['q', mpint(bytes(j.q))],
    ],
    p256: () => ecFields(key),
    p384: () => ecFields(key),
    p521: () => ecFields(key),
  };
  const fields = named[key.type]();
  const unknown = Object.keys(over).filter((name) => !fields.some(([known]) => known === name));
  if (unknown.length > 0) {
    throw new Error(`the rig has no field ${unknown.join(', ')} for ${key.type}: ${fields.map(([known]) => known).join(', ')}`);
  }
  return Buffer.concat(fields.map(([name, value]) => over[name] ?? value));
}

function ecFields(key: RigKey): [string, Buffer][] {
  return [
    ['curve', encodeString(FACTS[key.type].curveId as string)],
    ['point', encodeString(ecPoint(key.jwk))],
    ['d', mpint(bytes(key.jwk.d))],
  ];
}

export interface SectionParts {
  readonly check1?: number;
  readonly check2?: number;
  readonly typeName?: string | Buffer;
  /** Replaces single private fields by name (`privateFields`). */
  readonly fields?: Record<string, Buffer>;
  readonly comment?: string | Buffer;
  /** The padding bytes; by default 1, 2, 3 … up to the next multiple of 8. */
  readonly padding?: Buffer;
  /** Bytes put between the comment and the padding: a second key, for one. */
  readonly afterComment?: Buffer;
}

export function countingBytes(length: number): Buffer {
  return Buffer.from(Array.from({ length }, (_unused, index) => (index + 1) & 0xff));
}

/** `type || fields || comment` of one key, as it stands inside the private section. */
export function keyRecord(key: RigKey, parts: SectionParts = {}): Buffer {
  return Buffer.concat([
    encodeString(parts.typeName ?? key.sshName),
    privateFields(key, parts.fields),
    encodeString(parts.comment ?? 'rig@example'),
  ]);
}

const SECTION_DEFAULTS = { check1: 0x5eed5eed, afterComment: Buffer.alloc(0) };

export function section(key: RigKey, parts: SectionParts = {}): Buffer {
  const p = { ...SECTION_DEFAULTS, ...parts };
  const head = Buffer.concat([uint32(p.check1), uint32(p.check2 ?? p.check1), keyRecord(key, parts), p.afterComment]);
  return Buffer.concat([head, p.padding ?? countingBytes((8 - (head.length % 8)) % 8)]);
}

export interface ContainerParts extends SectionParts {
  readonly magic?: Buffer;
  readonly cipher?: string;
  readonly kdf?: string;
  readonly kdfOptions?: Buffer;
  readonly count?: number;
  /** The public blobs of the header, one string each; by default the key's own, once. */
  readonly publicBlobs?: readonly Buffer[];
  /** The whole private section, in place of the one built from the parts above. */
  readonly section?: Buffer;
  readonly trailing?: Buffer;
}

/** What an honest writer puts around the private section. */
const honestContainer = (key: RigKey) => ({
  magic: Buffer.from('openssh-key-v1\0', 'latin1'),
  cipher: 'none',
  kdf: 'none',
  kdfOptions: Buffer.alloc(0),
  count: 1,
  publicBlobs: [key.publicBlob] as readonly Buffer[],
  trailing: Buffer.alloc(0),
});

/** The bytes of one `openssh-key-v1` file, before the armour. */
export function container(key: RigKey, parts: ContainerParts = {}): Buffer {
  const p = { ...honestContainer(key), ...parts };
  return Buffer.concat([
    p.magic,
    encodeString(p.cipher),
    encodeString(p.kdf),
    encodeString(p.kdfOptions),
    uint32(p.count),
    ...p.publicBlobs.map((blob) => encodeString(blob)),
    encodeString(p.section ?? section(key, parts)),
    p.trailing,
  ]);
}

export const BEGIN = '-----BEGIN OPENSSH PRIVATE KEY-----';
export const END = '-----END OPENSSH PRIVATE KEY-----';

/** The armour `ssh-keygen` writes: the body in lines of 70 characters. */
export function armour(raw: Buffer): string {
  const lines = raw.toString('base64').match(/.{1,70}/g) ?? [];
  return `${BEGIN}\n${lines.join('\n')}\n${END}\n`;
}

export function rigFile(key: RigKey, parts: ContainerParts = {}): string {
  return armour(container(key, parts));
}

/** The base64 body of an armoured text — OpenSSH or PEM — without its armour lines and whitespace. */
export function bodyOf(text: string): string {
  return text.replace(/-----(?:BEGIN|END) [A-Z ]+-----/g, '').replace(/\s+/g, '');
}

// The PATH lookup is on purpose: the PATH's ssh-keygen is the tool a person's key came from. `more` is added to the environment.
export function sshKeygen(
  args: readonly string[],
  input?: string,
  more: Readonly<Record<string, string>> = {},
): { status: number | null; stdout: string; stderr: string; missing: boolean } {
  const env = { ...process.env, ...more };
  const ran = spawnSync('ssh-keygen', [...args], { encoding: 'utf8', timeout: 30_000, input, env }); // NOSONAR: the PATH's ssh-keygen is the subject
  return { status: ran.status, stdout: ran.stdout ?? '', stderr: ran.stderr ?? '', missing: ran.error !== undefined };
}

/** Whether a real `ssh-keygen` answers here: asked once, with a harmless question (the fingerprint of nothing is an error, not a hang). */
export const HAS_SSH_KEYGEN = !sshKeygen(['-l', '-f', '/nonexistent-creds-rig']).missing;

/** Locally a machine with no ssh-keygen skips, with the reason; where CI=true nothing skips, so a missing ssh-keygen fails. */
export const NEEDS_SSH_KEYGEN = { skip: HAS_SSH_KEYGEN || process.env.CI === 'true' ? false : 'no ssh-keygen on the PATH' };
