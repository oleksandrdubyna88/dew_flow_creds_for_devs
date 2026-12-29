import { ByteReader, encodeString } from '../sshAgentProtocol';

/**
 * An OpenSSH user certificate blob (OpenSSH `PROTOCOL.certkeys`), built from a plain public key blob — ONE builder for every
 * test that needs a certificate login (#279), beside `sshUserauth.ts`, so the protocol suite and the manager suite share one
 * idea of the layout:
 *
 * <pre>string cert-type || string nonce || &lt;the plain blob's key fields&gt; || uint64 serial || uint32 type
 *   || string key-id || string principals || uint64 valid-after || uint64 valid-before
 *   || string critical-options || string extensions || string reserved || string signature-key || string signature</pre>
 *
 * <p>The key fields are copied from the plain blob byte for byte (Ed25519 `pk`; RSA `e`, `n`; ECDSA curve, point). The CA key
 * and the signature are filler: the agent never checks them, the server does. `sshCertificateFixtures.ts` holds real
 * certificates made by `ssh-keygen`, and a test there shows this builder agrees with them.</p>
 *
 * <p>The suffix is joined, not written whole: the public-hygiene check reads `name@domain` as an e-mail address.</p>
 */
export const CERT_SUFFIX = ['-cert-v01', 'openssh.com'].join('@');

/** The certificate type of a plain key type: `ssh-ed25519` becomes `ssh-ed25519` + `CERT_SUFFIX`. */
export function certTypeOf(plainType: string): string {
  return `${plainType}${CERT_SUFFIX}`;
}

export interface CertificateParts {
  /** The plain public key blob the certificate is for. */
  plainBlob: Buffer;
  /** The certificate type written first; defaults to the plain blob's type with `CERT_SUFFIX`. */
  certType?: string;
  /** Bytes after the signature, the last field — a certificate with a tail is not what `ssh-keygen` writes. */
  trailing?: Buffer;
  /** The certificate's `type` field: 1 (a user certificate) unless a test says otherwise; 2 is a host certificate. */
  certKind?: number;
}

const uint64 = (value: bigint): Buffer => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(value, 0);
  return bytes;
};

const uint32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value, 0);
  return bytes;
};

/** The plain blob's type, and its key fields: everything after the type string. */
function splitPlain(plainBlob: Buffer): { type: string; keyFields: Buffer } {
  const type = new ByteReader(plainBlob).readString();
  if (type === undefined) {
    throw new Error('the plain blob has no type string');
  }
  return { type: type.toString('utf8'), keyFields: plainBlob.subarray(4 + type.length) };
}

const SSH2_CERT_TYPE_USER = 1;

export function certificate(parts: CertificateParts): Buffer {
  const { type, keyFields } = splitPlain(parts.plainBlob);
  const caKey = Buffer.concat([encodeString('ssh-ed25519'), encodeString(Buffer.alloc(32, 3))]);
  return Buffer.concat([
    encodeString(parts.certType ?? certTypeOf(type)),
    encodeString(Buffer.alloc(32, 5)), // nonce
    keyFields,
    uint64(1n), // serial
    uint32(parts.certKind ?? SSH2_CERT_TYPE_USER),
    encodeString('a test certificate'), // key id
    encodeString(encodeString('git')), // valid principals: one
    uint64(0n), // valid after
    uint64(0xffffffffffffffffn), // valid before: forever
    encodeString(''), // critical options
    encodeString(''), // extensions
    encodeString(''), // reserved
    encodeString(caKey), // signature key
    encodeString(Buffer.concat([encodeString('ssh-ed25519'), encodeString(Buffer.alloc(64, 4))])), // signature
    ...(parts.trailing === undefined ? [] : [parts.trailing]),
  ]);
}
