import { RsaNumbers } from './openSshKeyRig';

/**
 * A writer of RSA private keys in the two PEM forms the agent reads (#443): PKCS#1 (`-----BEGIN RSA PRIVATE KEY-----`)
 * and PKCS#8 (`-----BEGIN PRIVATE KEY-----`), from chosen numbers, right or wrong.
 *
 * <p>The DER is written here, not by the library, so a key with numbers no library would export (an exponent of 1, a
 * private exponent past the modulus, a wrong CRT exponent) can be written at all. The numbers come from keys Node
 * generates when the test runs: no key material is committed.</p>
 */

export type PemForm = 'pkcs1' | 'pkcs8';

export const PEM_FORMS: readonly PemForm[] = ['pkcs1', 'pkcs8'];

/** The numbers of an RSA key with its two CRT exponents, which PKCS#1 stores and the OpenSSH format does not. */
export interface PemRsaNumbers extends RsaNumbers {
  readonly dp: bigint;
  readonly dq: bigint;
}

const INTEGER = 0x02;
const OCTET_STRING = 0x04;
const SEQUENCE = 0x30;
/** `SEQUENCE { OID 1.2.840.113549.1.1.1 (rsaEncryption), NULL }`. */
const RSA_ALGORITHM = Buffer.from('300d06092a864886f70d0101010500', 'hex');

/** The CRT exponents that belong to `d`, `p` and `q`. */
export const withCrtExponents = (numbers: RsaNumbers): PemRsaNumbers => ({
  ...numbers,
  dp: numbers.d % (numbers.p - 1n),
  dq: numbers.d % (numbers.q - 1n),
});

function derLength(length: number): Buffer {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest % 256);
  }
  return Buffer.from([0x80 + bytes.length, ...bytes]);
}

const tlv = (tag: number, content: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);

/** A non-negative big integer as a DER INTEGER: no surplus zero, one zero in front of a set high bit. */
function integer(value: bigint): Buffer {
  const hex = value.toString(16);
  const bytes = Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, 'hex');
  return tlv(INTEGER, (bytes[0] & 0x80) === 0 ? bytes : Buffer.concat([Buffer.from([0]), bytes]));
}

/** PKCS#1 `RSAPrivateKey`: version 0, n, e, d, p, q, dp, dq, qi. */
function pkcs1Der(numbers: PemRsaNumbers): Buffer {
  const { n, e, d, p, q, dp, dq, iqmp } = numbers;
  return tlv(SEQUENCE, Buffer.concat([0n, n, e, d, p, q, dp, dq, iqmp].map(integer)));
}

/** PKCS#8 `PrivateKeyInfo` around the PKCS#1 key. */
const pkcs8Der = (numbers: PemRsaNumbers): Buffer =>
  tlv(SEQUENCE, Buffer.concat([integer(0n), RSA_ALGORITHM, tlv(OCTET_STRING, pkcs1Der(numbers))]));

function armoured(label: string, der: Buffer): string {
  const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`].join('\n');
}

/** The key as PEM text in `form`. The CRT exponents are computed from `d` unless `numbers` gives them. */
export function pemOf(numbers: RsaNumbers | PemRsaNumbers, form: PemForm): string {
  const full = 'dp' in numbers ? numbers : withCrtExponents(numbers);
  return form === 'pkcs1' ? armoured('RSA PRIVATE KEY', pkcs1Der(full)) : armoured('PRIVATE KEY', pkcs8Der(full));
}
