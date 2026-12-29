import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import { ByteReader } from '../sshAgentProtocol';
import { parseSshPrivateKey } from '../sshKeyParse';
import { digestForAlgorithm, signForAgent, signsWithSha1 } from '../sshAgentSign';

/**
 * The security-critical half of the SSH agent: reading a stored key and producing a signature
 * a real client will accept.
 *
 * <p>Every signature is verified with `crypto.verify` against the key's own public half, so
 * these are not "it returned some bytes" tests. The fixtures are generated here rather than
 * committed: a private key in a repository is a private key on the internet, and
 * `generateKeyPairSync` gives the same coverage with none of that.</p>
 */

function pem(type: 'ed25519' | 'rsa' | 'ec', options: crypto.ECKeyPairOptions<'pem', 'pem'> | object = {}): string {
  const { privateKey } = crypto.generateKeyPairSync(type as 'ed25519', {
    ...options,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  } as never) as unknown as { privateKey: string };
  return privateKey;
}

/** Verify a blob the agent produced, the way a client would. */
/** SSH carries r and s as mpints; Node verifies the DER form, so re-pack them. */
function derFromSshEcdsa(signature: Buffer): Buffer {
  const inner = new ByteReader(signature);
  const r = inner.readString() as Buffer;
  const s = inner.readString() as Buffer;
  const integers = Buffer.concat([
    Buffer.from([0x02, r.length]),
    r,
    Buffer.from([0x02, s.length]),
    s,
  ]);
  // P-521's two integers exceed 127 bytes together, so the SEQUENCE needs DER's long-form
  // length. Getting this wrong is what made this test fail on secp521r1 alone.
  const header =
    integers.length > 0x7f
      ? Buffer.from([0x30, 0x81, integers.length])
      : Buffer.from([0x30, integers.length]);
  return Buffer.concat([header, integers]);
}

function verifyBlob(blob: Buffer, data: Buffer, publicKey: crypto.KeyObject): { algorithm: string; ok: boolean } {
  const reader = new ByteReader(blob);
  const algorithm = reader.readString()?.toString('utf8') ?? '';
  const signature = reader.readString() as Buffer;
  const digest = digestForAlgorithm(algorithm);
  if (algorithm.startsWith('ecdsa-')) {
    return { algorithm, ok: crypto.verify(digest as string, data, publicKey, derFromSshEcdsa(signature)) };
  }
  return { algorithm, ok: crypto.verify(digest, data, publicKey, signature) };
}

const DATA = Buffer.from('the bytes a client asked to have signed');

test('an RSA signature uses the digest the client FLAGS asked for, and says which', () => {
  const result = parseSshPrivateKey(pem('rsa', { modulusLength: 2048 }));
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  const key = (result as { ok: true; key: ReturnType<typeof parseKey> }).key;
  assert.equal(key.algorithm, 'ssh-rsa');
  assert.match(key.publicLine, /^ssh-rsa AAAAB3NzaC1yc2E/);

  const publicKey = crypto.createPublicKey(key.key);
  for (const [flags, expected] of [
    [0x04, 'rsa-sha2-512'],
    [0x02, 'rsa-sha2-256'],
    [0x00, 'ssh-rsa'],
  ] as const) {
    const verified = verifyBlob(signForAgent(key, DATA, flags) as Buffer, DATA, publicKey);
    assert.deepEqual(verified, { algorithm: expected, ok: true }, `flags ${flags}`);
  }
});

test('each ECDSA curve signs with its own digest and the mpint form SSH expects', () => {
  for (const [curve, algorithm] of [
    ['prime256v1', 'ecdsa-sha2-nistp256'],
    ['secp384r1', 'ecdsa-sha2-nistp384'],
    ['secp521r1', 'ecdsa-sha2-nistp521'],
  ] as const) {
    const result = parseSshPrivateKey(pem('ec', { namedCurve: curve }));
    assert.equal(result.ok, true, result.ok ? '' : result.reason);
    const key = (result as { ok: true; key: ReturnType<typeof parseKey> }).key;
    assert.equal(key.algorithm, algorithm);

    const verified = verifyBlob(signForAgent(key, DATA, 0) as Buffer, DATA, crypto.createPublicKey(key.key));
    assert.deepEqual(verified, { algorithm, ok: true }, curve);
  }
});

// Type helper: the shape parseSshPrivateKey returns on success.
declare function parseKey(): {
  key: crypto.KeyObject;
  algorithm: 'ssh-ed25519' | 'ssh-rsa' | 'ecdsa-sha2-nistp256' | 'ecdsa-sha2-nistp384' | 'ecdsa-sha2-nistp521';
  publicBlob: Buffer;
  publicLine: string;
  publicKeyOnly: string;
  fingerprint: string;
};

// --- the format `ssh-keygen` actually writes ------------------------------------------------
//
// The library reads it nowhere. Measured 2026-09-17 in the extension host itself (Electron, which
// is BoringSSL) after a person hit it with a real key, and plain Node refuses it too:
//
//   -----BEGIN OPENSSH PRIVATE KEY-----  FAIL  PEM routines:OPENSSL_internal:NO_START_LINE
//   -----BEGIN RSA PRIVATE KEY-----      OK    rsa
//
// Until #440 the agent refused the format and told the person to convert a copy with
// `ssh-keygen -p -m PKCS8`. For an Ed25519 key that command ends with code 0 and leaves the file
// in the OpenSSH format (measured 2026-12-06: OpenSSH 10.2p1 on Ubuntu, and OpenSSH for Windows
// 9.5p2). The agent now reads the format itself: sshKeyOpenSsh.test.ts and sshKeyOpenSshReal.test.ts.
// What stays here is the first header of an unencrypted file, cut off after the type name.


/** The algorithm name at the head of a signature blob — read back with the protocol's own reader. */
function algorithmInBlob(blob: Buffer): string | undefined {
  return new ByteReader(blob).readString()?.toString('utf8');
}

test('SHA-1 is decided by what the signer really writes, for every flag combination', () => {
  const rsa = parseSshPrivateKey(pem('rsa', { modulusLength: 2048 }));
  const key = (rsa as { ok: true; key: ReturnType<typeof parseKey> }).key;
  const seen = new Set<string | undefined>();
  for (let flags = 0; flags <= 7; flags += 1) {
    const written = algorithmInBlob(signForAgent(key, DATA, flags) as Buffer);
    seen.add(written);
    assert.equal(signsWithSha1('ssh-rsa', flags), written === 'ssh-rsa', `flags ${flags} wrote ${written}`);
  }
  assert.deepEqual([...seen].sort(), ['rsa-sha2-256', 'rsa-sha2-512', 'ssh-rsa'], 'the loop saw SHA-1 and both SHA-2 outcomes');
  assert.equal(signsWithSha1('ssh-rsa', 0), true);
  assert.equal(signsWithSha1('ssh-rsa', 1), true, 'flag 1 is neither SHA-2 flag, so the signer still writes SHA-1');
});
