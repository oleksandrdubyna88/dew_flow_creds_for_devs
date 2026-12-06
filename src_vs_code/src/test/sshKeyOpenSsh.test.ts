import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import { encodeString } from '../sshAgentProtocol';
import { signForAgent } from '../sshAgentSign';
import {
  ARMOUR,
  COUNT,
  DAMAGED,
  LARGE,
  LEAK_RUNS,
  MISMATCH,
  NUMBER_TOO_LONG,
  PASSPHRASE,
  RSA_NUMBERS,
  RSA_PRIMES,
  UNSUPPORTED,
  accepted,
  leaks,
  parsed,
  refused,
} from './openSshKeyAsserts';
import {
  BEGIN,
  CURVE_ORDERS,
  ContainerParts,
  END,
  RIG_TYPES,
  RigKey,
  armour,
  bigBytes,
  bodyOf,
  bytes,
  container,
  countingBytes,
  curveOf,
  ecKeyWithScalar,
  ecPoint,
  keyRecord,
  mpint,
  rigFile,
  rigKey,
} from './openSshKeyRig';

/**
 * The agent's reader of the OpenSSH key format, on files the rig builds (#440; plan
 * `PLAN_agent_reads_openssh_keys.md` §6.2 R6n and §6.3). Every key is generated here, when the test runs. Every row
 * goes through `parseSshPrivateKey`, the one road every caller takes, so a row is about what a person is told.
 *
 * <p>What this file does not prove: that a file the real `ssh-keygen` wrote is read. `sshKeyOpenSshReal.test.ts`
 * does, and it also shows that the rig writes what that tool reads.</p>
 */

const KEYS: Record<string, RigKey> = Object.fromEntries(RIG_TYPES.map((type) => [type, rigKey(type)]));
const ED = KEYS.ed25519;
const RSA = KEYS.rsa;
const P256 = KEYS.p256;

/** An OpenSSH name with its `@` suffix, joined here: the public-hygiene check reads the whole name as an e-mail address. */
const atOpenSsh = (name: string): string => [name, 'openssh.com'].join('@');

const DATA = Buffer.from('bytes a client asks to have signed');

/** A file of `key` whose default padding is exactly `length` bytes: the comment is grown until it is. */
function partsWithPadding(key: RigKey, length: number): ContainerParts {
  const comments = Array.from({ length: 8 }, (_unused, n) => 'c'.repeat(n));
  const comment = comments.find((candidate) => (8 - ((8 + keyRecord(key, { comment: candidate }).length) % 8)) % 8 === length);
  assert.notEqual(comment, undefined, 'eight comment lengths in a row pass through every padding length');
  return { comment };
}

// ---- the fixture passes the real reader: every type, two roads, one key --------------------------------------------------

test('R6n a key is the same key in both formats: public blob, fingerprint and signature', () => {
  for (const key of Object.values(KEYS)) {
    const pem = accepted(key.pem, `${key.type} as PKCS#8 PEM`);
    const openssh = accepted(rigFile(key), `${key.type} in the OpenSSH format`);
    assert.deepEqual(openssh.publicBlob, pem.publicBlob, `${key.type}: the public blob`);
    assert.deepEqual(openssh.publicBlob, key.publicBlob, `${key.type}: and it is the blob the file's header holds`);
    assert.equal(openssh.fingerprint, pem.fingerprint, `${key.type}: the fingerprint`);
    assert.equal(openssh.publicLine, pem.publicLine, `${key.type}: the public line, with the entry's name`);
    assert.equal(openssh.algorithm, key.sshName);
  }
});

test('R6n Ed25519 and RSA sign the same bytes in both formats, and an ECDSA signature of one verifies under the other', () => {
  for (const key of [ED, RSA]) {
    const viaPem = signForAgent(accepted(key.pem, 'pem'), DATA, 2);
    const viaOpenSsh = signForAgent(accepted(rigFile(key), 'openssh'), DATA, 2);
    assert.notEqual(viaOpenSsh, undefined);
    assert.deepEqual(viaOpenSsh, viaPem, `${key.type}: a deterministic signature is the same bytes`);
  }
  const signature = crypto.sign('sha256', DATA, accepted(rigFile(P256), 'openssh').key);
  assert.equal(crypto.verify('sha256', DATA, crypto.createPublicKey(P256.pem), signature), true);
});

test('D4 the comment inside the key is not used: the public line ends with the name of the entry', () => {
  const key = accepted(rigFile(ED, { comment: 'alice@build-host' }), 'a file with a comment');
  assert.match(key.publicLine, / entry name$/);
  assert.doesNotMatch(key.publicLine, /alice|build-host/);
  assert.doesNotMatch(JSON.stringify({ ...key, key: undefined }), /alice|build-host/, 'nothing the reader returns holds the comment');
});

test('R7 line ends and line lengths do not matter: CR LF, no final newline, the body on one line, spaces for line breaks', () => {
  const file = rigFile(ED);
  const fingerprint = accepted(file, 'as written').fingerprint;
  const oneLine = `${BEGIN}\n${bodyOf(file)}\n${END}`;
  const variants = [file.replace(/\n/g, '\r\n'), file.trimEnd(), oneLine, file.replace(/\n/g, ' '), `\n\n${file}\n\n`];
  for (const variant of variants) {
    assert.equal(accepted(variant, JSON.stringify(variant.slice(0, 40))).fingerprint, fingerprint);
  }
});

// ---- M1 to M13: damaged files ----------------------------------------------------------------------------------------------

test('M1 a file cut short at any byte is refused, whichever byte', () => {
  const whole = container(ED);
  for (let length = 0; length < whole.length; length += 1) {
    refused(armour(whole.subarray(0, length)), DAMAGED, `cut at ${length} of ${whole.length} bytes`);
  }
});

test('M2 bytes after the key are refused: after the private section, and a further block after correct padding', () => {
  refused(rigFile(ED, { trailing: Buffer.from([0]) }), DAMAGED, 'one byte after the private section');
  const three = partsWithPadding(ED, 3);
  refused(rigFile(ED, { ...three, padding: Buffer.concat([countingBytes(3), countingBytes(8)]) }), DAMAGED, 'a further block that starts counting again');
  refused(rigFile(ED, { ...three, padding: Buffer.concat([countingBytes(3), Buffer.alloc(8)]) }), DAMAGED, 'a further block of zeros');
});

test('M2 text around the armour is refused: before the BEGIN line, after the END line, and two armours', () => {
  const file = rigFile(ED);
  refused(`my key:\n${file}`, ARMOUR, 'text before the BEGIN line');
  refused(`${file}ssh-ed25519 AAAA comment\n`, ARMOUR, 'text after the END line');
  refused(`${file}${rigFile(RSA)}`, ARMOUR, 'two armours');
  refused(file.replace(END, ''), ARMOUR, 'no END line');
});

test('M3 two check numbers that differ are refused', () => {
  refused(rigFile(ED, { check1: 1, check2: 2 }), DAMAGED, 'check numbers 1 and 2');
});

test('M4 a file must hold exactly one key: none, two and four thousand million are refused, with the number', () => {
  assert.match(refused(rigFile(ED, { count: 0 }), COUNT, 'no key'), /holds 0 keys/);
  const two = rigFile(ED, { count: 2, publicBlobs: [ED.publicBlob, RSA.publicBlob], afterComment: keyRecord(RSA) });
  assert.match(refused(two, COUNT, 'two real keys'), /holds 2 keys/);
  assert.match(refused(rigFile(ED, { count: 0xffffffff }), COUNT, 'a count of 0xffffffff'), /holds 4294967295 keys/);
});

test('M5 padding that is not 1, 2, 3 … is refused, and so is a section that is not whole blocks', () => {
  const three = partsWithPadding(ED, 3);
  accepted(rigFile(ED, three), 'the fixture: three bytes of padding, 1 2 3');
  refused(rigFile(ED, { ...three, padding: Buffer.from([1, 2, 4]) }), DAMAGED, 'padding 1 2 4');
  refused(rigFile(ED, { ...three, padding: Buffer.alloc(3) }), DAMAGED, 'padding of zeros');
  refused(rigFile(ED, { ...three, padding: countingBytes(2) }), DAMAGED, 'a section one byte short of a block');
  refused(rigFile(ED, { ...three, padding: countingBytes(4) }), DAMAGED, 'a section one byte past a block');
});

test('Q3 padding may run past one block while it keeps counting: 255 bytes are read, and a byte cannot count to 256', () => {
  const fingerprint = accepted(rigFile(ED), 'the key').fingerprint;
  const three = partsWithPadding(ED, 3);
  assert.equal(accepted(rigFile(ED, { ...three, padding: countingBytes(11) }), 'one more block').fingerprint, fingerprint);
  const longest = rigFile(ED, { ...partsWithPadding(ED, 7), padding: countingBytes(255) });
  assert.equal(accepted(longest, 'the longest padding there is: 255 bytes').fingerprint, fingerprint);
  assert.equal(countingBytes(256)[255], 0, 'the rig counts on from 255 to 0: there is no byte for 256');
  refused(rigFile(ED, { ...partsWithPadding(ED, 0), padding: countingBytes(256) }), DAMAGED, '256 bytes, on a section of whole blocks');
  refused(rigFile(ED, { ...three, padding: countingBytes(259) }), DAMAGED, '259 bytes');
});

test('M6 a public key in the header that is another key is refused, as a file not to use', () => {
  const other = rigKey('ed25519');
  refused(rigFile(ED, { publicBlobs: [other.publicBlob] }), MISMATCH, 'the header of another Ed25519 key');
  refused(rigFile(ED, { publicBlobs: [RSA.publicBlob] }), MISMATCH, 'the header of a key of another type');
  refused(rigFile(RSA, { publicBlobs: [rigKey('rsa').publicBlob] }), MISMATCH, 'the header of another RSA key');
  refused(rigFile(P256, { publicBlobs: [rigKey('p256').publicBlob] }), MISMATCH, 'the header of another ECDSA key');
});

test('M6 a public half inside the private section that is another key is refused', () => {
  const other = rigKey('ed25519');
  const otherPublic = bytes(other.jwk.x);
  refused(rigFile(ED, { fields: { public: encodeString(otherPublic) } }), DAMAGED, 'another Ed25519 public half');
  const bothHalves = { public: encodeString(otherPublic), private: encodeString(Buffer.concat([bytes(ED.jwk.d), otherPublic])) };
  refused(rigFile(ED, { fields: bothHalves, publicBlobs: [other.publicBlob] }), DAMAGED, 'another public half in all three places, over this seed');
  refused(rigFile(P256, { fields: { point: encodeString(ecPoint(rigKey('p256').jwk)) } }), DAMAGED, 'another ECDSA point');
  refused(rigFile(RSA, { fields: { n: mpint(bytes(rigKey('rsa').jwk.n)) } }), RSA_NUMBERS, 'another RSA modulus: the shared RSA sentence (#443)');
});

test('M7 a key type the agent does not serve is named from a closed list, and no other name from the file is repeated', () => {
  const served = 'are not supported by this agent (Ed25519, RSA and ECDSA P-256/384/521 are)';
  assert.equal(refused(rigFile(ED, { typeName: 'ssh-dss' }), UNSUPPORTED, 'DSA'), `dsa keys ${served}`, 'the sentence a DSA key in PEM gets');
  for (const name of ['sk-ssh-ed25519', 'sk-ecdsa-sha2-nistp256']) {
    assert.equal(refused(rigFile(ED, { typeName: atOpenSsh(name) }), UNSUPPORTED, name), `security-key (FIDO) keys ${served}`);
  }
  // Names the file chooses: one that looks like a type, one with a line break, a long one, another spelling of a listed one, none.
  const chosen = ['ssh-made-up-type', 'ssh-ed25519\nthis key is fine', 'a'.repeat(300), 'SSH-DSS', atOpenSsh('sk-ssh-ed25519 '), ''];
  for (const name of chosen) {
    assert.equal(refused(rigFile(ED, { typeName: name }), UNSUPPORTED, JSON.stringify(name.slice(0, 40))), `such keys ${served}`, 'one fixed sentence');
  }
});

test('the leak check finds a piece of the file spelled as base64, as hex in either case, and as text', () => {
  const file = rigFile(ED, { comment: 'alice@build-host' });
  const seed = bytes(ED.jwk.d).subarray(0, LEAK_RUNS.hex / 2).toString('hex');
  assert.equal(leaks(`told: ${bodyOf(file).slice(40, 40 + LEAK_RUNS.base64)}`, file), true, 'sixteen characters of the body');
  assert.equal(leaks(`told: ${seed}`, file), true, 'eight bytes of the seed as hex');
  assert.equal(leaks(`told: ${seed.toUpperCase()}`, file), true, 'and as upper-case hex');
  assert.equal(leaks('told: build-host', file), true, 'the comment as text');
  assert.equal(leaks('told: ssh-ed25519', file), true, 'the type name as text');
  assert.equal(leaks('the key text is damaged or incomplete', file), false, 'a sentence that holds nothing of the file');
});

test('M8 a key under its own passphrase gets the passphrase sentence; a kdf with no cipher is damage', () => {
  const options = Buffer.alloc(24, 7);
  const reason = refused(rigFile(ED, { cipher: 'aes256-ctr', kdf: 'bcrypt', kdfOptions: options }), PASSPHRASE, 'aes256-ctr with bcrypt');
  assert.match(reason, /copy/i, 'the steps work on a copy: ssh-keygen -p rewrites the file it is given');
  const command = /`(ssh-keygen [^`]*)`/.exec(reason)?.[1] ?? '';
  assert.equal(command, 'ssh-keygen -p -f "id_ed25519-copy"', 'the command can be pasted: a quoted example path, and no <placeholder> a shell reads as a redirection');
  assert.match(reason, /the path of your copy in place of `id_ed25519-copy`/, 'and the sentence says what the example path stands for');
  assert.doesNotMatch(reason, /-N\b/, 'no empty argument: Windows PowerShell 5.1 drops the "" of -N "", and ssh-keygen then ends with its usage text');
  assert.match(reason, /enter the old passphrase, then press Enter twice/, 'so ssh-keygen asks, and the sentence says what to answer');
  assert.doesNotMatch(reason, /PKCS8/, 'no conversion is named: -m PKCS8 leaves an Ed25519 file as it is');
  assert.match(reason, /Protect with a PIN…/);
  const sealed = { cipher: atOpenSsh('chacha20-poly1305'), kdf: 'bcrypt', kdfOptions: options, trailing: Buffer.alloc(16, 9) };
  refused(rigFile(ED, sealed), PASSPHRASE, 'a cipher that puts its tag after the private section');
  refused(rigFile(ED, { kdf: 'bcrypt' }), DAMAGED, 'cipher none with kdf bcrypt');
  refused(rigFile(ED, { kdfOptions: options }), DAMAGED, 'cipher none and kdf none with kdf options');
});

/** Where each length field of an Ed25519 container starts, and how many bytes follow that field in its own buffer. */
function lengthFields(raw: Buffer): { at: number; follows: number; name: string }[] {
  const fields: { at: number; follows: number; name: string }[] = [];
  let at = 'openssh-key-v1\0'.length;
  const step = (name: string, end: number): number => {
    fields.push({ at, follows: end - at - 4, name });
    return at + 4 + raw.readUInt32BE(at);
  };
  for (const name of ['cipher', 'kdf', 'kdf options']) {
    at = step(name, raw.length);
  }
  at += 4; // the key count
  at = step('public blob', raw.length);
  const sectionEnd = at + 4 + raw.readUInt32BE(at);
  fields.push({ at, follows: raw.length - at - 4, name: 'private section' });
  at += 4 + 8; // the section's length and the two check numbers
  for (const name of ['type', 'public half', 'private half', 'comment']) {
    at = step(name, sectionEnd);
  }
  return fields;
}

test('M9 a length field larger than what is left is refused, each field in turn', () => {
  const raw = container(ED);
  const fields = lengthFields(raw);
  assert.deepEqual(fields.map((f) => f.name), ['cipher', 'kdf', 'kdf options', 'public blob', 'private section', 'type', 'public half', 'private half', 'comment']);
  for (const field of fields) {
    for (const length of [0xffffffff, field.follows + 1]) {
      const changed = Buffer.from(raw);
      changed.writeUInt32BE(length, field.at);
      refused(armour(changed), DAMAGED, `the length of the ${field.name} set to ${length}`);
    }
  }
});

test('M10 text that is not exactly base64 is refused, although the decoder would read it', () => {
  const file = rigFile(ED);
  const body = bodyOf(file);
  const wrap = (changed: string): string => `${BEGIN}\n${changed}\n${END}\n`;
  const junk = `${body.slice(0, 40)}!!${body.slice(40)}`;
  assert.deepEqual(Buffer.from(junk, 'base64'), Buffer.from(body, 'base64'), 'the lenient decoder skips the two characters: the same bytes');
  refused(wrap(junk), DAMAGED, 'characters outside the alphabet');
  refused(wrap(`${body.slice(0, 40)}=${body.slice(40)}`), DAMAGED, 'an = in the middle');
});

test('M10 surplus bits in the last character are refused, although they decode to the same bytes', () => {
  // A longer comment grows the file by whole blocks of 8 bytes, so three block steps pass through every length modulo 3.
  const comments = Array.from({ length: 3 }, (_unused, n) => 'c'.repeat(n * 8));
  const raw = comments.map((comment) => container(ED, { comment })).find((candidate) => candidate.length % 3 === 1) as Buffer;
  const body = raw.toString('base64');
  assert.match(body, /[AQgw]==$/, 'one byte in the last group: four of the last character\'s six bits are surplus and zero');
  const next: Record<string, string> = { A: 'B', Q: 'R', g: 'h', w: 'x' };
  const changed = `${body.slice(0, -3)}${next[body[body.length - 3]]}==`;
  assert.deepEqual(Buffer.from(changed, 'base64'), raw, 'the decoder gives the same bytes for both spellings');
  accepted(`${BEGIN}\n${body}\n${END}`, 'the canonical spelling');
  refused(`${BEGIN}\n${changed}\n${END}`, DAMAGED, 'the other spelling of the same bytes');
});

test('M11 Ed25519 halves of the wrong size, or a private half that does not end with the public, are refused', () => {
  const publicHalf = bytes(ED.jwk.x);
  const privateHalf = Buffer.concat([bytes(ED.jwk.d), publicHalf]);
  refused(rigFile(ED, { fields: { public: encodeString(publicHalf.subarray(0, 31)) } }), DAMAGED, 'a public half of 31 bytes');
  refused(rigFile(ED, { fields: { private: encodeString(privateHalf.subarray(0, 63)) } }), DAMAGED, 'a private half of 63 bytes');
  refused(rigFile(ED, { fields: { private: encodeString(Buffer.concat([privateHalf, Buffer.from([0])])) } }), DAMAGED, 'a private half of 65 bytes');
  const otherTail = Buffer.from(privateHalf);
  otherTail[63] ^= 1;
  refused(rigFile(ED, { fields: { private: encodeString(otherTail) } }), DAMAGED, 'a private half whose tail is not the public half');
  const otherSeed = Buffer.from(privateHalf);
  otherSeed[0] ^= 1;
  refused(rigFile(ED, { fields: { private: encodeString(otherSeed) } }), DAMAGED, 'another seed under the same public half');
});

test('M11 an ECDSA key with another curve, a wrong point or a number outside the range is refused', () => {
  const point = ecPoint(P256.jwk);
  refused(rigFile(P256, { fields: { curve: encodeString('nistp384') } }), DAMAGED, 'the name of another curve');
  refused(rigFile(P256, { fields: { point: encodeString(point.subarray(0, point.length - 1)) } }), DAMAGED, 'a point one byte short');
  refused(rigFile(P256, { fields: { point: encodeString(Buffer.concat([Buffer.from([2]), point.subarray(1)])) } }), DAMAGED, 'a point that does not start with 0x04');
  refused(rigFile(P256, { fields: { d: mpint(Buffer.alloc(0)) } }), DAMAGED, 'a private number of zero');
  refused(rigFile(P256, { fields: { d: mpint(Buffer.alloc(40, 0x11)) } }), DAMAGED, 'a private number longer than the field');
});

test('M11 the range of an ECDSA private number is the curve\'s own: order minus one is read, the order and order plus one are not', () => {
  for (const type of ['p256', 'p384', 'p521'] as const) {
    const order = BigInt(`0x${CURVE_ORDERS[type]}`);
    const ecdh = crypto.createECDH(curveOf(type));
    assert.doesNotThrow(() => ecdh.setPrivateKey(bigBytes(order - 1n)), `${type}: the library takes the order minus one`);
    assert.throws(() => ecdh.setPrivateKey(bigBytes(order)), `${type}: and refuses the order: the constant of this test is the library's`);
    accepted(rigFile(ecKeyWithScalar(type, order - 1n)), `${type}: the largest private number`);
    accepted(rigFile(ecKeyWithScalar(type, 1n)), `${type}: the smallest private number`);
    refused(rigFile(ecKeyWithScalar(type, order + 1n, 1n)), DAMAGED, `${type}: the order plus one, with the point of one`);
    refused(rigFile(ecKeyWithScalar(type, order, 1n)), DAMAGED, `${type}: the order itself`);
  }
});

test('M11 RSA numbers that do not belong together are refused, with the sentence every format shares (#443)', () => {
  const flipped = (value: string | undefined): Buffer => {
    const out = Buffer.from(bytes(value));
    out[out.length - 1] ^= 1;
    return mpint(out);
  };
  refused(rigFile(RSA, { fields: { iqmp: flipped(RSA.jwk.qi) } }), RSA_NUMBERS, 'a changed CRT coefficient');
  refused(rigFile(RSA, { fields: { d: flipped(RSA.jwk.d) } }), RSA_NUMBERS, 'a changed private exponent');
  refused(rigFile(RSA, { fields: { p: flipped(RSA.jwk.p) } }), RSA_NUMBERS, 'a changed prime');
  refused(rigFile(RSA, { fields: { p: mpint(Buffer.from([1])), q: mpint(bytes(RSA.jwk.n)) } }), RSA_NUMBERS, 'p = 1 and q = n: iqmp is not below p, and nothing divides by zero');
  refused(rigFile(RSA, { fields: { p: mpint(Buffer.alloc(0)) } }), DAMAGED, 'p = 0: no number of the format, so damage');
});

test('M11 a number that is not in the form the format requires is refused', () => {
  const modulus = bytes(RSA.jwk.n);
  assert.equal(modulus[0] & 0x80, 0x80, 'the modulus has its high bit set, so its mpint starts with one zero');
  refused(rigFile(RSA, { fields: { n: encodeString(modulus) } }), DAMAGED, 'a negative number: the zero in front is missing');
  refused(rigFile(RSA, { fields: { n: encodeString(Buffer.concat([Buffer.alloc(2), modulus])) } }), DAMAGED, 'a surplus zero in front');
  refused(rigFile(RSA, { fields: { e: encodeString(Buffer.concat([Buffer.alloc(1), bytes(RSA.jwk.e)])) } }), DAMAGED, 'a zero in front of a number that needs none');
});

test('M11 a number may be 2049 bytes long and no longer: the length rule answers with its own sentence', () => {
  // A canonical number of exactly `length` bytes: a zero, a byte with its high bit set, zeros. 2049 bytes are 16384 bits.
  const long = (length: number): Buffer => encodeString(Buffer.concat([Buffer.from([0, 0x80]), Buffer.alloc(length - 2)]));
  refused(rigFile(RSA, { fields: { n: long(2049) } }), RSA_PRIMES, 'the longest number: it is read as a number, and refused because the primes are far shorter than half of it');
  refused(rigFile(RSA, { fields: { n: long(2050) } }), NUMBER_TOO_LONG, 'one byte more, in the modulus');
  refused(rigFile(RSA, { fields: { q: long(2050) } }), NUMBER_TOO_LONG, 'one byte more, in the last number');
  refused(rigFile(P256, { fields: { d: long(2050) } }), NUMBER_TOO_LONG, 'one byte more, in an ECDSA private number');
});

/** The public blob a changed container is read as, or `undefined` when it is refused. */
function blobOf(raw: Buffer): Buffer | undefined {
  const result = parsed(armour(raw));
  return result.ok ? result.key.publicBlob : undefined;
}

test('M12 no single changed byte gives another key: a change is refused, or the key is still this key', () => {
  const comment = 'someone@somewhere';
  const raw = container(ED, { comment });
  const commentAt = raw.indexOf(Buffer.from(comment));
  const stillRead: number[] = [];
  for (let at = 0; at < raw.length; at += 1) {
    const changed = Buffer.from(raw);
    changed[at] = (changed[at] + 1) & 0xff;
    const blob = blobOf(changed);
    assert.ok(blob === undefined || blob.equals(ED.publicBlob), `byte ${at} changed: the file is read as another key`);
    stillRead.push(...(blob === undefined ? [] : [at]));
  }
  // What stays readable is the ignored comment, and at most the last byte of its length (M12a).
  const commentBytes = Array.from({ length: comment.length }, (_unused, n) => commentAt + n);
  assert.deepEqual(stillRead.filter((at) => at !== commentAt - 1), commentBytes, 'every byte of the comment may change, and no byte outside it and its length');
});

/** A file with `padding` bytes of padding, and the same file with its comment's length raised by one. */
function commentOneLonger(padding: number): { raw: Buffer; changed: Buffer } {
  const parts = partsWithPadding(ED, padding);
  const raw = container(ED, parts);
  const length = Buffer.byteLength(parts.comment as string);
  const lengthAt = raw.length - padding - length - 4;
  assert.equal(raw.readUInt32BE(lengthAt), length, 'the fixture: this is the comment\'s length field');
  assert.deepEqual(raw.subarray(raw.length - padding), countingBytes(padding), 'and the padding ends the file');
  const changed = Buffer.from(raw);
  changed.writeUInt32BE(length + 1, lengthAt);
  return { raw, changed };
}

test('M12a the one accepted change outside the comment: its length raised by one over a single byte of padding', () => {
  const one = commentOneLonger(1);
  assert.deepEqual(blobOf(one.raw), ED.publicBlob, 'the fixture is read');
  assert.deepEqual(blobOf(one.changed), ED.publicBlob, 'the comment ends one byte later and the padding is empty: a whole file of the same key');
  const two = commentOneLonger(2);
  assert.deepEqual(blobOf(two.raw), ED.publicBlob, 'the fixture is read');
  assert.equal(blobOf(two.changed), undefined, 'over two bytes of padding the same change leaves padding that starts at 2: refused');
});

test('M13 text past 64 KiB is refused before it is decoded; text of exactly 64 KiB is read', () => {
  const file = rigFile(ED).trimEnd();
  const afterHeader = file.indexOf('\n') + 1; // the spaces go after the BEGIN line, inside the armour only
  const padded = (length: number): string =>
    `${file.slice(0, afterHeader)}${' '.repeat(length - file.length)}${file.slice(afterHeader)}`;
  assert.equal(padded(65536).length, 65536);
  accepted(padded(65536), 'a key in 65536 characters');
  refused(padded(65537), LARGE, 'a key in 65537 characters');
  refused(`${BEGIN}\n${'A'.repeat(200_000)}\n${END}`, LARGE, '200 000 characters of base64');
});

test('an empty armour, and an armour around something that is not an OpenSSH key, are refused as damage', () => {
  refused(`${BEGIN}\n${END}`, DAMAGED, 'no body');
  refused(armour(Buffer.from('not an openssh key, just bytes that are long enough to look like one')), DAMAGED, 'no magic');
  refused(rigFile(ED, { magic: Buffer.from('openssh-key-v2\0', 'latin1') }), DAMAGED, 'another magic');
});
