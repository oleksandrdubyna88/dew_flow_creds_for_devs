import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describePurpose, describePurposeForLog, describeSignRequest, encodeString, keyFingerprintOf, keyTypeOf } from '../sshAgentProtocol';
import { CERT_SUFFIX, certTypeOf, certificate } from './sshCertificate';
import { CertificateFixture, ECDSA_P256_CERTIFICATE, ED25519_CERTIFICATE, RSA_CERTIFICATE } from './sshCertificateFixtures';
import { HOSTBOUND_METHOD, UserauthParts, userauth } from './sshUserauth';

/**
 * An SSH login with an OpenSSH user certificate is a login of the key the certificate is for (#279,
 * `PLAN_ssh_certificate_logins.md` §6). Measured on OpenSSH 10.2 (2026-12-06): the client asks the agent to sign with the
 * PLAIN key, and the userauth data names the certificate blob and a certificate algorithm. The classifier accepts it when the
 * certificate is of a type the agent can hold, parses to its exact end, carries the signing key's own key fields byte for
 * byte, and the algorithm is a certificate algorithm of the signing key's type. Nothing else in the certificate — the CA, its
 * signature, the principals, the dates — is read: the server checks those.
 */

/** A certificate login: the login a plain key makes, marked as made with a certificate (the coai code gate, finding 4). */
const LOGIN = { kind: 'ssh-login', user: 'git', service: 'ssh-connection', certificate: true };
const UNKNOWN = { kind: 'unknown' };

const typeOf = (blob: Buffer): string => keyTypeOf(blob) ?? '';

/** A userauth for `cert` (a certificate blob) with `algorithm`, as OpenSSH sends it for a certificate login. */
const certLogin = (cert: Buffer, algorithm: string, extra: Partial<UserauthParts> = {}): Buffer => userauth({ ...extra, blob: cert, algorithm });

const ed25519Key = (body: string) => Buffer.concat([encodeString('ssh-ed25519'), encodeString(Buffer.alloc(32, body.length))]);
const OTHER_ED25519 = ed25519Key('another key, not the one signing');

const REAL: [string, CertificateFixture, string[]][] = [
  ['Ed25519', ED25519_CERTIFICATE, ['ssh-ed25519']],
  ['ECDSA P-256', ECDSA_P256_CERTIFICATE, ['ecdsa-sha2-nistp256']],
  ['RSA', RSA_CERTIFICATE, ['rsa-sha2-256', 'rsa-sha2-512', 'ssh-rsa']],
];

test('a real ssh-keygen certificate login is a login of the key it was made for, with every algorithm that fits', () => {
  for (const [what, fixture, algorithms] of REAL) {
    assert.equal(typeOf(fixture.certificate), certTypeOf(typeOf(fixture.key)), `${what}: the fixture is a certificate of its key's type`);
    for (const algorithm of algorithms) {
      const data = certLogin(fixture.certificate, certTypeOf(algorithm));
      assert.deepEqual(describeSignRequest(data, fixture.key), LOGIN, `${what} certificate, algorithm ${certTypeOf(algorithm)}`);
    }
  }
});

test('a host-bound certificate login, the shape OpenSSH 10.2 sends, names the server host key as a plain login does', () => {
  const hostKey = ed25519Key('the server host key');
  const data = certLogin(ED25519_CERTIFICATE.certificate, certTypeOf('ssh-ed25519'), { method: HOSTBOUND_METHOD, hostKey });

  assert.deepEqual(describeSignRequest(data, ED25519_CERTIFICATE.key), {
    ...LOGIN,
    hostKey: keyFingerprintOf(hostKey),
    hostKeyType: 'ED25519',
  });
});

test('the test builder lays a certificate out as ssh-keygen does: the key fields right after a 32-byte nonce', () => {
  for (const [what, fixture] of REAL) {
    const type = typeOf(fixture.key);
    const keyFields = fixture.key.subarray(4 + type.length);
    const at = 4 + certTypeOf(type).length + 4 + 32;
    for (const [whose, cert] of [['ssh-keygen', fixture.certificate], ['the builder', certificate({ plainBlob: fixture.key })]] as const) {
      assert.ok(cert.subarray(at, at + keyFields.length).equals(keyFields), `${what}: ${whose} puts the key fields after the nonce`);
    }
    const built = certLogin(certificate({ plainBlob: fixture.key }), certTypeOf(type));
    assert.deepEqual(describeSignRequest(built, fixture.key), LOGIN, `${what}: the builder's certificate is a login too`);
  }
});

test('a certificate for ANOTHER key is not a login, real or built', () => {
  const asked = [
    ['a real Ed25519 certificate asked of another Ed25519 key', ED25519_CERTIFICATE.certificate, OTHER_ED25519],
    ['a built certificate of another Ed25519 key', certificate({ plainBlob: OTHER_ED25519 }), ED25519_CERTIFICATE.key],
    ['a real RSA certificate asked of a key with another modulus', RSA_CERTIFICATE.certificate, rsaWithAnotherModulus()],
  ] as const;
  for (const [what, cert, signingKey] of asked) {
    assert.deepEqual(describeSignRequest(certLogin(cert, typeOf(cert)), signingKey), UNKNOWN, what);
  }
});

/** The RSA fixture's key with the last byte of its modulus changed: same type, same exponent, another key. */
function rsaWithAnotherModulus(): Buffer {
  const key = Buffer.from(RSA_CERTIFICATE.key);
  key[key.length - 1] ^= 1;
  return key;
}

test('a certificate with bytes after its last field is not a login', () => {
  for (const tail of [Buffer.from([0]), Buffer.from('more'), encodeString('another field')]) {
    const cert = Buffer.concat([ED25519_CERTIFICATE.certificate, tail]);
    assert.deepEqual(describeSignRequest(certLogin(cert, typeOf(cert)), ED25519_CERTIFICATE.key), UNKNOWN, `${tail.length} trailing bytes`);
    const built = certificate({ plainBlob: ED25519_CERTIFICATE.key, trailing: tail });
    assert.deepEqual(describeSignRequest(certLogin(built, typeOf(built)), ED25519_CERTIFICATE.key), UNKNOWN, `built, ${tail.length} trailing bytes`);
  }
});

test('every truncation of a real certificate is not a login and never throws', () => {
  for (const [what, fixture] of REAL) {
    const algorithm = typeOf(fixture.certificate);
    for (let cut = 0; cut < fixture.certificate.length; cut += 1) {
      const data = certLogin(fixture.certificate.subarray(0, cut), algorithm);
      assert.deepEqual(describeSignRequest(data, fixture.key), UNKNOWN, `${what} cut at ${cut} of ${fixture.certificate.length}`);
    }
  }
});

test('a certificate field announcing 4 GB is not a login and never throws', () => {
  // What this proves: the reader refuses a length that runs past the buffer and the classifier answers `unknown`. It does
  // not observe allocation; `ByteReader.readString` slices the given buffer and never allocates by the announced length.
  const cert = ED25519_CERTIFICATE.certificate;
  // The type (32 bytes) at 0, the nonce (32) at 36, the key `pk` (32) at 72, and the signature last: an Ed25519 signature
  // blob is string("ssh-ed25519") || string(64 bytes), 83 bytes, so its length sits 87 bytes before the end.
  const signatureAt = cert.length - 87;
  assert.deepEqual([0, 36, 72, signatureAt].map((at) => cert.readUInt32BE(at)), [32, 32, 32, 83], 'the offsets are the fields named');
  for (const offset of [0, 36, 72, signatureAt]) {
    const forged = Buffer.from(cert);
    forged.writeUInt32BE(0xffffffff, offset);
    assert.deepEqual(describeSignRequest(certLogin(forged, typeOf(cert)), ED25519_CERTIFICATE.key), UNKNOWN, `length at ${offset}`);
  }
});

test('a certificate whose algorithm is not a certificate algorithm of the signing key is not a login', () => {
  const ed = ED25519_CERTIFICATE;
  const rsa = RSA_CERTIFICATE;
  const mismatches: [string, CertificateFixture, string][] = [
    ['an Ed25519 certificate saying the plain ssh-ed25519', ed, 'ssh-ed25519'],
    ['an Ed25519 certificate saying an RSA certificate algorithm', ed, certTypeOf('rsa-sha2-256')],
    ['an RSA certificate saying the plain rsa-sha2-256', rsa, 'rsa-sha2-256'],
    ['an RSA certificate saying the plain rsa-sha2-512', rsa, 'rsa-sha2-512'],
    ['an RSA certificate saying the plain ssh-rsa', rsa, 'ssh-rsa'],
    ['an RSA certificate saying the Ed25519 certificate algorithm', rsa, certTypeOf('ssh-ed25519')],
    ['an RSA certificate saying rsa-sha2-384 as a certificate', rsa, certTypeOf('rsa-sha2-384')],
    ['an RSA certificate saying its algorithm in the wrong case', rsa, certTypeOf('RSA-SHA2-256')],
    ['an RSA certificate saying the suffix alone', rsa, CERT_SUFFIX],
    ['an RSA certificate saying nothing', rsa, ''],
  ];
  for (const [what, fixture, algorithm] of mismatches) {
    assert.deepEqual(describeSignRequest(certLogin(fixture.certificate, algorithm), fixture.key), UNKNOWN, what);
  }
});

test('a certificate type outside the closed set is not a login, even with this key\'s fields in it', () => {
  const key = ED25519_CERTIFICATE.key;
  const types = [
    ['ssh-ed25519-cert-v02', 'openssh.com'].join('@'),
    certTypeOf('ssh-dss'),
    certTypeOf(['sk-ssh-ed25519', 'openssh.com'].join('@')),
    `${certTypeOf('ssh-ed25519')} `,
    'ssh-ed25519-cert',
  ];
  for (const certType of types) {
    const cert = certificate({ plainBlob: key, certType });
    for (const algorithm of [certType, certTypeOf('ssh-ed25519')]) {
      assert.deepEqual(describeSignRequest(certLogin(cert, algorithm), key), UNKNOWN, `${JSON.stringify(certType)} saying ${algorithm}`);
    }
  }
});

test('a certificate of another key type is not a login: an ECDSA certificate asked of an Ed25519 key, and the reverse', () => {
  const asked: [string, Buffer, Buffer][] = [
    ['an ECDSA certificate of an Ed25519 key', ECDSA_P256_CERTIFICATE.certificate, ED25519_CERTIFICATE.key],
    ['an Ed25519 certificate of an ECDSA key', ED25519_CERTIFICATE.certificate, ECDSA_P256_CERTIFICATE.key],
    ['an Ed25519 certificate of an RSA key', ED25519_CERTIFICATE.certificate, RSA_CERTIFICATE.key],
  ];
  for (const [what, cert, key] of asked) {
    for (const algorithm of [typeOf(cert), certTypeOf(typeOf(key))]) {
      assert.deepEqual(describeSignRequest(certLogin(cert, algorithm), key), UNKNOWN, `${what}, saying ${algorithm}`);
    }
  }
});

test('a HOST certificate of this key is not a login: only a user certificate (type 1) names a login', () => {
  // A host certificate (type 2) carries the same key fields; a server would refuse it for a login, and the agent must not
  // call a request that names one a login either (the coai code gate on f153d08d, finding 1).
  const key = ED25519_CERTIFICATE.key;
  const algorithm = certTypeOf('ssh-ed25519');
  assert.deepEqual(describeSignRequest(certLogin(certificate({ plainBlob: key }), algorithm), key), LOGIN, 'the user certificate beside it is a login');
  for (const certKind of [2, 0, 3, 0x100_0001]) {
    const data = certLogin(certificate({ plainBlob: key, certKind }), algorithm);
    assert.deepEqual(describeSignRequest(data, key), UNKNOWN, `certificate type ${certKind}`);
  }
});

test('the prompt and the log name a certificate login as one; a plain login says nothing of a certificate', () => {
  const certified = describeSignRequest(certLogin(ED25519_CERTIFICATE.certificate, certTypeOf('ssh-ed25519')), ED25519_CERTIFICATE.key);
  const plain = describeSignRequest(userauth({ blob: ED25519_CERTIFICATE.key }), ED25519_CERTIFICATE.key);

  assert.equal(describePurpose(certified), 'an SSH login as "git" (ssh-connection) with an OpenSSH certificate');
  assert.equal(describePurposeForLog(certified), 'an SSH login as "git" (ssh-connection) with an OpenSSH certificate');
  assert.deepEqual(plain, { kind: 'ssh-login', user: 'git', service: 'ssh-connection' }, 'a plain login carries no certificate mark');
  assert.equal(describePurpose(plain), 'an SSH login as "git" (ssh-connection)');
});

test('a PLAIN key blob under a certificate algorithm name is not a login (the security review of f153d08d)', () => {
  const plainUnderCertificateNames: [string, Buffer, string][] = [
    ['an Ed25519 key', ED25519_CERTIFICATE.key, certTypeOf('ssh-ed25519')],
    ['an ECDSA key', ECDSA_P256_CERTIFICATE.key, certTypeOf('ecdsa-sha2-nistp256')],
    ['an RSA key', RSA_CERTIFICATE.key, certTypeOf('rsa-sha2-512')],
    ['an RSA key', RSA_CERTIFICATE.key, certTypeOf('ssh-rsa')],
  ];
  for (const [what, key, algorithm] of plainUnderCertificateNames) {
    assert.equal(describeSignRequest(userauth({ blob: key }), key).kind, 'ssh-login', `${what}: the plain login beside it is a login`);
    assert.deepEqual(describeSignRequest(userauth({ blob: key, algorithm }), key), UNKNOWN, `${what} saying ${algorithm}`);
  }
});

/** An ECDSA plain blob of the curve `n` (384 or 521) with a point of the curve's uncompressed length, filled with `fill`. */
function ecdsaKey(n: 384 | 521, fill: number): Buffer {
  const pointBytes = n === 384 ? 97 : 133;
  return Buffer.concat([encodeString(`ecdsa-sha2-nistp${n}`), encodeString(`nistp${n}`), encodeString(Buffer.alloc(pointBytes, fill))]);
}

test('a P-384 and a P-521 certificate of the key are logins; of another key or the other curve they are not', () => {
  for (const n of [384, 521] as const) {
    const key = ecdsaKey(n, 1);
    const algorithm = certTypeOf(`ecdsa-sha2-nistp${n}`);
    assert.deepEqual(describeSignRequest(certLogin(certificate({ plainBlob: key }), algorithm), key), LOGIN, `P-${n}`);
    const other = certLogin(certificate({ plainBlob: ecdsaKey(n, 2) }), algorithm);
    assert.deepEqual(describeSignRequest(other, key), UNKNOWN, `P-${n}: another key`);
    const otherCurve = n === 384 ? ecdsaKey(521, 1) : ecdsaKey(384, 1);
    const crossed = certLogin(certificate({ plainBlob: otherCurve }), certTypeOf(typeOf(otherCurve)));
    assert.deepEqual(describeSignRequest(crossed, key), UNKNOWN, `P-${n}: a certificate of the other curve`);
  }
});

test('a certificate login without the signature flag is not a login', () => {
  const data = certLogin(ED25519_CERTIFICATE.certificate, typeOf(ED25519_CERTIFICATE.certificate), { hasSignature: false });
  assert.deepEqual(describeSignRequest(data, ED25519_CERTIFICATE.key), UNKNOWN);
});
