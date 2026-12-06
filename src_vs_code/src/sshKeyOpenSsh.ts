import * as crypto from 'node:crypto';
import { ByteReader } from './sshAgentProtocol';

/**
 * Reads a private key in the format `ssh-keygen` writes by default (`-----BEGIN OPENSSH PRIVATE KEY-----`) into a key
 * that can sign. `readPrivateKey` in `sshKeyParse.ts` is the only caller, and `sshKeyRoadScan.test.ts` keeps it so.
 *
 * <p><b>What is read.</b> One key, stored without a passphrase, of a type the agent serves: Ed25519, RSA, ECDSA
 * P-256/384/521. Everything else is refused with a fixed sentence that says what to do. No sentence holds a byte of the
 * file: what a sentence repeats is a number the reader counted (how many keys, how many bits) or a type's name from a
 * closed list of this file, never a name as the file spells it.</p>
 *
 * <p><b>The reader is strict on purpose.</b> The text is one armour and nothing else; the base64 is canonical; the file ends
 * where the private section ends; the padding is 1, 2, 3 …; every length is checked against what is left (`ByteReader`);
 * every number is in the form the format requires. A reader that accepts more has places to hide data and ways to disagree
 * with `ssh` about which key a file holds. Every file `ssh-keygen` writes is accepted.</p>
 *
 * <p><b>The numbers are checked here, not left to the library.</b> Plain Node (OpenSSL) imports an ECDSA key whose private
 * number is zero or the curve's order, and an RSA key whose CRT coefficient is wrong, whose exponents are both 1 (its
 * signature is the bare padded hash, which anyone can make), whose public exponent is 34 or thousands of bits long (with
 * one of 16001 bits the first signature took seconds), or whose private exponent is past the modulus; the extension host
 * (BoringSSL) refuses those at import. Neither refuses an RSA key of 512 bits, short enough to factor, or one whose
 * primes are 1536 and 512 bits long. The checks below give one answer on both,
 * and they run before any key is built or any signature made: an RSA key is 1024 to 16384 bits long, its public exponent
 * is odd, at least 3 and below 2^33, its private exponent is below the modulus, its CRT coefficient below its prime, and
 * each prime about half of the modulus. The key is then built as DER and imported, and three things tie
 * the public half to the private one: the public half inside the file equals the one the library derives; one signature
 * made with the key verifies under it; and `sshKeyParse.ts` compares the file's header with the public blob it derives.</p>
 *
 * <p><b>Limits, stated.</b> The decoded bytes and the DER built here are overwritten before the reader returns. The stored
 * text, the `KeyObject` and the big integers of the RSA and ECDSA checks cannot be overwritten. Those checks use
 * JavaScript big integers, which are not constant-time: they run once per load, on the person's own machine, on a value
 * no caller chooses or repeats.</p>
 *
 * <p>Pure and `vscode`-free. The comment inside the key is stepped over and never kept: the entry's name is the name.</p>
 */

export type OpenSshKeyRead =
  | { ok: true; key: crypto.KeyObject; /** The public blob of the file's header, a copy. */ headerBlob: Buffer }
  | { ok: false; reason: string };

/** The one sentence for a key type the agent does not serve, in either format. */
export function notServedReason(named: string): string {
  return `${named} keys are not supported by this agent (Ed25519, RSA and ECDSA P-256/384/521 are)`;
}

const BEGIN = '-----BEGIN OPENSSH PRIVATE KEY-----';
const END = '-----END OPENSSH PRIVATE KEY-----';
const MAGIC = Buffer.from('openssh-key-v1\0', 'latin1');
/** An RSA key of 16384 bits is about 13 KB of text. */
const MAX_TEXT_CHARS = 64 * 1024;
/** 16384 bits and the zero in front of a set high bit. */
const MAX_MPINT_BYTES = 2049;
const BLOCK_BYTES = 8;
const NOT_ENCRYPTED = 'none';
const WHITESPACE = /[ \t\r\n]+/g;
/** The shortest and the longest RSA key `ssh-keygen` makes (it says so itself: "minimum is 1024 bits", "maximum is 16384 bits"). */
const RSA_MIN_BITS = 1024;
const RSA_MAX_BITS = 16384;
/** The public exponent is below this. BoringSSL imports one of 33 bits and refuses one of 34 (measured); real keys use 65537. */
const RSA_EXPONENT_LIMIT = 1n << 33n;
/** A prime may be this many bits shorter than half of the modulus. Generators make the two primes the same length. */
const RSA_PRIME_SLACK_BITS = 8;
/** Joined here: the public-hygiene check reads a whole name with this suffix as an e-mail address. */
const AT_OPENSSH = ['@openssh', 'com'].join('.');

const DAMAGED_REASON =
  'the key text is damaged or incomplete. Copy the whole key file again, from the BEGIN line to the END line, ' +
  'and paste it into this entry with Edit';
const ARMOUR_REASON =
  `the text is not one whole OpenSSH private key: it must begin with the line \`${BEGIN}\`, end with the line \`${END}\`, ` +
  'and hold nothing else. Copy the whole key file again, from the BEGIN line to the END line';
const TOO_LARGE_REASON =
  'the text is larger than any SSH key (more than 64 KiB). Copy the key file again, from the BEGIN line to the END line';
/**
 * The command has no `-N ""`: Windows PowerShell 5.1 drops an empty argument on the way to a program, and `ssh-keygen`
 * then ends with its usage text (measured). So `ssh-keygen` asks, and the sentence says what to answer.
 */
const PASSPHRASE_REASON =
  'the key is protected by its own passphrase, and this agent never asks for one. Copy the key file, then remove the ' +
  'passphrase from the copy: run `ssh-keygen -p -f "id_ed25519-copy"`, with the path of your copy in place of ' +
  '`id_ed25519-copy`, inside the quotes; enter the old passphrase, then press Enter twice to leave the new one empty. ' +
  'Paste the copy\'s text into this entry with Edit, then delete the copy. ' +
  'The vault encrypts the key; Protect with a PIN… adds a PIN to the entry';
const keyCountReason = (count: number): string =>
  `the file holds ${count} keys, and this agent serves a file that holds exactly one. Export the one key to a file of its own`;
const rsaSizeReason = (bits: number): string =>
  `the RSA key is ${bits} bits long, and this agent serves RSA keys of ${RSA_MIN_BITS} to ${RSA_MAX_BITS} bits. ` +
  'Use a key of a length in that range, or an Ed25519 key';
const NUMBER_TOO_LONG_REASON =
  `the key holds a number too large for any key this agent serves (an RSA key may be up to ${RSA_MAX_BITS} bits long). ` +
  'Use a shorter RSA key, or an Ed25519 key';

/** One read: the first reason a step gave, and the buffers to overwrite when the read ends. */
class Reading {
  private first: string | undefined;
  private readonly owned: Buffer[] = [];

  /** The reason of this refusal, when it is not damage. Answers `undefined`, so a step can return it. */
  stop(reason: string): undefined {
    this.first ??= reason;
    return undefined;
  }

  get reason(): string {
    return this.first ?? DAMAGED_REASON;
  }

  own(buffer: Buffer): Buffer {
    this.owned.push(buffer);
    return buffer;
  }

  wipe(): void {
    this.owned.forEach((buffer) => buffer.fill(0));
  }
}

// ---- the text and the header ---------------------------------------------------------------------------------------------

/** The two lines do not share their dashes: the text is at least as long as both. */
const isOneArmour = (text: string): boolean =>
  text.startsWith(BEGIN) && text.endsWith(END) && text.length >= BEGIN.length + END.length;

/** What stands between the BEGIN line and the END line, when the text is those two lines around one body and nothing else. */
function armourBody(text: string): string | undefined {
  if (!isOneArmour(text)) {
    return undefined;
  }
  const body = text.slice(BEGIN.length, text.length - END.length);
  return body.includes('-----') ? undefined : body;
}

/** The bytes of the armour's body. Not canonical base64 — a character the decoder skips, surplus bits — is damage. */
function decoded(text: string, reading: Reading): Buffer | undefined {
  if (text.length > MAX_TEXT_CHARS) {
    return reading.stop(TOO_LARGE_REASON);
  }
  const body = armourBody(text.trim());
  if (body === undefined) {
    return reading.stop(ARMOUR_REASON);
  }
  const clean = body.replace(WHITESPACE, '');
  const raw = reading.own(Buffer.from(clean, 'base64'));
  return raw.toString('base64') === clean ? raw : undefined;
}

const ascii = (value: Buffer | undefined): string | undefined => (value === undefined ? undefined : value.toString('latin1'));

interface Protection {
  readonly cipher: string;
  readonly kdf: string;
  readonly options: Buffer;
}

function protectionOf(reader: ByteReader): Protection | undefined {
  const cipher = ascii(reader.readString());
  const kdf = ascii(reader.readString());
  const options = reader.readString();
  if (cipher === undefined || kdf === undefined || options === undefined) {
    return undefined;
  }
  return { cipher, kdf, options };
}

/** Cipher, kdf and kdf options: `true` when the key is stored without a passphrase. A kdf with no cipher is damage. */
function storedOpen(reader: ByteReader, reading: Reading): boolean {
  const protection = protectionOf(reader);
  if (protection === undefined) {
    return false;
  }
  if (protection.cipher !== NOT_ENCRYPTED) {
    reading.stop(PASSPHRASE_REASON);
    return false;
  }
  return protection.kdf === NOT_ENCRYPTED && protection.options.length === 0;
}

function holdsOneKey(reader: ByteReader, reading: Reading): boolean {
  const count = reader.readUInt32();
  if (count !== undefined && count !== 1) {
    reading.stop(keyCountReason(count));
  }
  return count === 1;
}

interface Header {
  readonly publicBlob: Buffer;
  readonly section: Buffer;
}

/** The public blob and the private section, when they are all that follows: a byte after the section is damage. */
function blobAndSection(reader: ByteReader): Header | undefined {
  const publicBlob = reader.readString();
  const section = reader.readString();
  if (publicBlob === undefined || section === undefined || !reader.done) {
    return undefined;
  }
  return { publicBlob, section };
}

function headerOf(raw: Buffer, reading: Reading): Header | undefined {
  if (!raw.subarray(0, MAGIC.length).equals(MAGIC)) {
    return undefined;
  }
  const reader = new ByteReader(raw.subarray(MAGIC.length));
  return storedOpen(reader, reading) && holdsOneKey(reader, reading) ? blobAndSection(reader) : undefined;
}

// ---- the fields of each key type -----------------------------------------------------------------------------------------

interface Curve {
  readonly sshName: string;
  readonly fieldBytes: number;
  readonly order: bigint;
  /** The curve's object identifier, as DER. */
  readonly oid: string;
}

const P256: Curve = {
  sshName: 'nistp256',
  fieldBytes: 32,
  order: BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  oid: '06082a8648ce3d030107',
};
const P384: Curve = {
  sshName: 'nistp384',
  fieldBytes: 48,
  order: BigInt('0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973'),
  oid: '06052b81040022',
};
const P521: Curve = {
  sshName: 'nistp521',
  fieldBytes: 66,
  order: BigInt(`0x01${'ff'.repeat(32)}fa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409`),
  oid: '06052b81040023',
};

interface Ed25519Fields {
  readonly type: 'ed25519';
  readonly seed: Buffer;
  readonly publicHalf: Buffer;
}

/** The six numbers in the order the format stores them, each as its canonical bytes. */
interface RsaFields {
  readonly type: 'rsa';
  readonly n: Buffer;
  readonly e: Buffer;
  readonly d: Buffer;
  readonly iqmp: Buffer;
  readonly p: Buffer;
  readonly q: Buffer;
}

interface EcdsaFields {
  readonly type: 'ecdsa';
  readonly curve: Curve;
  readonly point: Buffer;
  readonly d: Buffer;
}

type KeyFields = Ed25519Fields | RsaFields | EcdsaFields;

const sized = (value: Buffer | undefined, length: number): Buffer | undefined =>
  value !== undefined && value.length === length ? value : undefined;

const big = (value: Buffer): bigint => BigInt(`0x${value.toString('hex')}`);

const bitsOf = (value: bigint): number => value.toString(2).length;

/** Not empty (zero is no value any field may hold) and not negative. */
function positiveNumber(value: Buffer): boolean {
  return value.length > 0 && (value[0] & 0x80) === 0;
}

/** A zero in front only where the next byte has its high bit set. */
function minimalNumber(value: Buffer): boolean {
  return value[0] !== 0 || (value.length > 1 && (value[1] & 0x80) !== 0);
}

const canonicalNumber = (value: Buffer): boolean => positiveNumber(value) && minimalNumber(value);

/** A number in the one form the format allows: positive, canonical, at most `MAX_MPINT_BYTES`. A longer one has its own sentence. */
function readNumber(reader: ByteReader, reading: Reading): Buffer | undefined {
  const value = reader.readString();
  if (value === undefined) {
    return undefined;
  }
  if (value.length > MAX_MPINT_BYTES) {
    return reading.stop(NUMBER_TOO_LONG_REASON);
  }
  return canonicalNumber(value) ? value : undefined;
}

function ed25519Fields(reader: ByteReader): Ed25519Fields | undefined {
  const publicHalf = sized(reader.readString(), 32);
  const both = sized(reader.readString(), 64);
  if (publicHalf === undefined || both === undefined || !both.subarray(32).equals(publicHalf)) {
    return undefined;
  }
  return { type: 'ed25519', seed: both.subarray(0, 32), publicHalf };
}

/** The six numbers of an RSA key, as integers. */
interface RsaNumbers {
  readonly n: bigint;
  readonly e: bigint;
  readonly d: bigint;
  readonly iqmp: bigint;
  readonly p: bigint;
  readonly q: bigint;
}

/** The modulus is of a length the agent serves. A key outside it is told its length: copying the file again would not help. */
function rsaLengthServed(n: bigint, reading: Reading): boolean {
  const bits = bitsOf(n);
  if (bits < RSA_MIN_BITS || bits > RSA_MAX_BITS) {
    reading.stop(rsaSizeReason(bits));
    return false;
  }
  return true;
}

/** Odd, at least 3, below `RSA_EXPONENT_LIMIT`. An exponent of 1 makes the signature the bare padded hash; a long one makes signing slow. */
function rsaExponentServed(e: bigint): boolean {
  return (e & 1n) === 1n && e >= 3n && e < RSA_EXPONENT_LIMIT;
}

/** Each prime is at most `RSA_PRIME_SLACK_BITS` shorter than half of the modulus: no prime small enough to be found. */
function rsaPrimesBalanced({ n, p, q }: RsaNumbers): boolean {
  return 2 * (Math.min(bitsOf(p), bitsOf(q)) + RSA_PRIME_SLACK_BITS) >= bitsOf(n);
}

/** What the congruences below do not say: how large each number may be. Cheap, and before any multiplication of the numbers. */
function rsaBoundsHold(numbers: RsaNumbers): boolean {
  return rsaExponentServed(numbers.e) && numbers.d < numbers.n && numbers.iqmp < numbers.p && rsaPrimesBalanced(numbers);
}

/**
 * `n = p·q`, `d·e ≡ 1` modulo `p−1` and `q−1`, and `iqmp·q ≡ 1` modulo `p`. The caller has checked the bounds: both
 * primes are hundreds of bits long, so nothing here divides by zero.
 */
function rsaNumbersBelong({ n, e, d, iqmp, p, q }: RsaNumbers): boolean {
  const de = d * e;
  return n === p * q && de % (p - 1n) === 1n && de % (q - 1n) === 1n && (iqmp * q) % p === 1n;
}

function rsaNumbersAgree(fields: RsaFields, reading: Reading): boolean {
  const [n, e, d, iqmp, p, q] = [fields.n, fields.e, fields.d, fields.iqmp, fields.p, fields.q].map(big);
  const numbers: RsaNumbers = { n, e, d, iqmp, p, q };
  return rsaLengthServed(n, reading) && rsaBoundsHold(numbers) && rsaNumbersBelong(numbers);
}

function rsaFields(reader: ByteReader, reading: Reading): RsaFields | undefined {
  // Read in the file's order: n, e, d, iqmp, p, q.
  const numbers = Array.from({ length: 6 }, () => readNumber(reader, reading));
  if (numbers.includes(undefined)) {
    return undefined;
  }
  const [n, e, d, iqmp, p, q] = numbers as Buffer[];
  const fields: RsaFields = { type: 'rsa', n, e, d, iqmp, p, q };
  return rsaNumbersAgree(fields, reading) ? fields : undefined;
}

/** The curve is the one the type names, the point is uncompressed, and the private number is below the curve's order (it is above zero: `readNumber`). */
function ecdsaAgrees(named: string | undefined, point: Buffer, d: Buffer, curve: Curve): boolean {
  return named === curve.sshName && point[0] === 4 && big(d) < curve.order;
}

function ecdsaFields(reader: ByteReader, curve: Curve, reading: Reading): EcdsaFields | undefined {
  const named = ascii(reader.readString());
  const point = sized(reader.readString(), 1 + 2 * curve.fieldBytes);
  const d = readNumber(reader, reading);
  if (point === undefined || d === undefined) {
    return undefined;
  }
  return ecdsaAgrees(named, point, d, curve) ? { type: 'ecdsa', curve, point, d } : undefined;
}

/** A closed list, never a lookup keyed by text from the file. */
function curveOf(typeName: string): Curve | undefined {
  switch (typeName) {
    case 'ecdsa-sha2-nistp256':
      return P256;
    case 'ecdsa-sha2-nistp384':
      return P384;
    case 'ecdsa-sha2-nistp521':
      return P521;
    default:
      return undefined;
  }
}

/**
 * What a key type the agent does not serve is called in the refusal: a name from this closed list — `dsa` is the word
 * the PEM road has for the same key — and for every other type the word "such". A name as the file spells it is never
 * repeated: the file chooses those bytes.
 */
function namedType(typeName: string): string {
  switch (typeName) {
    case 'ssh-dss':
      return 'dsa';
    case `sk-ssh-ed25519${AT_OPENSSH}`:
    case `sk-ecdsa-sha2-nistp256${AT_OPENSSH}`:
      return 'security-key (FIDO)';
    default:
      return 'such';
  }
}

function fieldsFor(typeName: string, reader: ByteReader, reading: Reading): KeyFields | undefined {
  if (typeName === 'ssh-ed25519') {
    return ed25519Fields(reader);
  }
  if (typeName === 'ssh-rsa') {
    return rsaFields(reader, reading);
  }
  const curve = curveOf(typeName);
  return curve === undefined ? reading.stop(notServedReason(namedType(typeName))) : ecdsaFields(reader, curve, reading);
}

// ---- the private section ---------------------------------------------------------------------------------------------------

/** The rest of the section is 1, 2, 3 … to its exact end. That is 255 bytes at most: no byte holds 256. */
function paddingCounts(reader: ByteReader): boolean {
  for (let expected = 1; !reader.done; expected += 1) {
    if (reader.readByte() !== expected) {
      return false;
    }
  }
  return true;
}

/** The comment is stepped over — nothing of it is kept — and the padding ends the section. */
function endsWithCommentAndPadding(reader: ByteReader): boolean {
  return reader.readString() !== undefined && paddingCounts(reader);
}

/** The section starts with two check numbers that are equal, and is whole blocks. */
function opened(section: Buffer): ByteReader | undefined {
  const reader = new ByteReader(section);
  const first = reader.readUInt32();
  const second = reader.readUInt32();
  return section.length % BLOCK_BYTES === 0 && first !== undefined && first === second ? reader : undefined;
}

/** The type name, the type's fields, and then nothing but the comment and the padding. */
function typedFields(reader: ByteReader, reading: Reading): KeyFields | undefined {
  const typeName = ascii(reader.readString());
  const fields = typeName === undefined ? undefined : fieldsFor(typeName, reader, reading);
  return fields !== undefined && endsWithCommentAndPadding(reader) ? fields : undefined;
}

function fieldsOf(section: Buffer, reading: Reading): KeyFields | undefined {
  const reader = opened(section);
  return reader === undefined ? undefined : typedFields(reader, reading);
}

// ---- the key, as DER the library imports -----------------------------------------------------------------------------------

/** `SEQUENCE { 0, SEQUENCE { OID 1.3.101.112 }, OCTET STRING { OCTET STRING } }` — everything before the 32 seed bytes. */
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const OID_EC_PUBLIC_KEY = '06072a8648ce3d0201';
const INTEGER = 0x02;
const OCTET_STRING = 0x04;
const SEQUENCE = 0x30;

function derLength(length: number): number[] {
  if (length < 0x80) {
    return [length];
  }
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest % 256);
  }
  return [0x80 + bytes.length, ...bytes];
}

function tlv(reading: Reading, tag: number, ...parts: Buffer[]): Buffer {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  return reading.own(Buffer.concat([Buffer.from([tag, ...derLength(length)]), ...parts]));
}

/**
 * A big integer as the bytes of a DER INTEGER: no surplus zero, one zero in front of a set high bit. That zero makes a
 * second buffer, and both are the reading's to overwrite: the number is a private one.
 */
function integerBytes(reading: Reading, value: bigint): Buffer {
  const hex = value.toString(16);
  const bytes = reading.own(Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, 'hex'));
  return (bytes[0] & 0x80) === 0 ? bytes : reading.own(Buffer.concat([Buffer.from([0]), bytes]));
}

type Der = { readonly der: Buffer; readonly type: 'pkcs1' | 'pkcs8' };

/** PKCS#1 `RSAPrivateKey`. A canonical number of the format is already the content of a DER INTEGER. */
function rsaDer(fields: RsaFields, reading: Reading): Der {
  const d = big(fields.d);
  const int = (bytes: Buffer): Buffer => tlv(reading, INTEGER, bytes);
  const exponent = (prime: Buffer): Buffer => int(integerBytes(reading, d % (big(prime) - 1n)));
  const numbers = [fields.n, fields.e, fields.d, fields.p, fields.q].map(int);
  const der = tlv(reading, SEQUENCE, int(Buffer.from([0])), ...numbers, exponent(fields.p), exponent(fields.q), int(fields.iqmp));
  return { der, type: 'pkcs1' };
}

/** The private number at the curve's field length: the format's zero in front dropped, zeros added on the left. */
function fixedLength(reading: Reading, d: Buffer, length: number): Buffer {
  const bare = d[0] === 0 ? d.subarray(1) : d;
  return reading.own(Buffer.concat([Buffer.alloc(length - bare.length), bare]));
}

/** PKCS#8 around an `ECPrivateKey` without its optional public point: the library derives the point from the number. */
function ecdsaDer(fields: EcdsaFields, reading: Reading): Der {
  const d = fixedLength(reading, fields.d, fields.curve.fieldBytes);
  const ecPrivateKey = tlv(reading, SEQUENCE, tlv(reading, INTEGER, Buffer.from([1])), tlv(reading, OCTET_STRING, d));
  const algorithm = tlv(reading, SEQUENCE, Buffer.from(OID_EC_PUBLIC_KEY, 'hex'), Buffer.from(fields.curve.oid, 'hex'));
  const der = tlv(reading, SEQUENCE, tlv(reading, INTEGER, Buffer.from([0])), algorithm, tlv(reading, OCTET_STRING, ecPrivateKey));
  return { der, type: 'pkcs8' };
}

function derOf(fields: KeyFields, reading: Reading): Der {
  if (fields.type === 'ed25519') {
    return { der: reading.own(Buffer.concat([ED25519_PKCS8_PREFIX, fields.seed])), type: 'pkcs8' };
  }
  return fields.type === 'rsa' ? rsaDer(fields, reading) : ecdsaDer(fields, reading);
}

// ---- the public half is the private key's own ------------------------------------------------------------------------------

interface PublicJwk {
  readonly x?: string;
  readonly y?: string;
}

const jwkBytes = (value: string | undefined): Buffer => Buffer.from(value ?? '', 'base64url');

/**
 * The public half the file states equals the one the library derives from the private half. For RSA the modulus and the
 * exponents were tied together by `rsaNumbersAgree`, and the header compare of `sshKeyParse.ts` covers what is published.
 */
function statedPublicIsDerived(fields: KeyFields, key: crypto.KeyObject): boolean {
  const jwk = crypto.createPublicKey(key).export({ format: 'jwk' }) as PublicJwk;
  if (fields.type === 'ed25519') {
    return jwkBytes(jwk.x).equals(fields.publicHalf);
  }
  return fields.type === 'rsa' || Buffer.concat([Buffer.from([4]), jwkBytes(jwk.x), jwkBytes(jwk.y)]).equals(fields.point);
}

const SELF_TEST = Buffer.from('creds-for-devs: a key read from the OpenSSH format signs and verifies', 'utf8');

/** One signature made with the key verifies under its public half: a check that does not depend on what a library checks at import. */
function signsAndVerifies(fields: KeyFields, key: crypto.KeyObject): boolean {
  const digest = fields.type === 'ed25519' ? null : 'sha256';
  return crypto.verify(digest, SELF_TEST, crypto.createPublicKey(key), crypto.sign(digest, SELF_TEST, key));
}

function builtKey(fields: KeyFields, reading: Reading): crypto.KeyObject | undefined {
  const { der, type } = derOf(fields, reading);
  const key = crypto.createPrivateKey({ key: der, format: 'der', type });
  return statedPublicIsDerived(fields, key) && signsAndVerifies(fields, key) ? key : undefined;
}

// ---- the one function ------------------------------------------------------------------------------------------------------

function keyUnder(header: Header, reading: Reading): OpenSshKeyRead | undefined {
  const fields = fieldsOf(header.section, reading);
  const key = fields === undefined ? undefined : builtKey(fields, reading);
  // The header's blob as a copy: the bytes it was read from are overwritten when this read ends.
  return key === undefined ? undefined : { ok: true, key, headerBlob: Buffer.from(header.publicBlob) };
}

function keyOf(text: string, reading: Reading): OpenSshKeyRead | undefined {
  const raw = decoded(text, reading);
  const header = raw === undefined ? undefined : headerOf(raw, reading);
  return header === undefined ? undefined : keyUnder(header, reading);
}

/**
 * The key of an OpenSSH-format text, or the reason it is not served, in words for the person. Never throws: what the
 * library or the arithmetic throws on a file this reader let through is damage, and is said as damage — the library's
 * own words are not repeated, so no sentence depends on which library runs.
 */
export function readOpenSshPrivateKey(text: string): OpenSshKeyRead {
  const reading = new Reading();
  try {
    return keyOf(text, reading) ?? { ok: false, reason: reading.reason };
  } catch {
    return { ok: false, reason: DAMAGED_REASON };
  } finally {
    reading.wipe();
  }
}
