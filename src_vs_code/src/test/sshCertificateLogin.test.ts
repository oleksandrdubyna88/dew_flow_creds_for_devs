import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeSignRequest, encodeString, keyTypeOf } from '../sshAgentProtocol';
import { certTypeOf, certificate } from './sshCertificate';
import { CertificateFixture, ECDSA_P256_CERTIFICATE, ED25519_CERTIFICATE, RSA_CERTIFICATE } from './sshCertificateFixtures';
import { UserauthParts, userauth } from './sshUserauth';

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

