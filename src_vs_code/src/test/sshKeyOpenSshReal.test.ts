import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, TestContext } from 'node:test';
import { ownedDir } from '../../scripts/lib/leftovers.cjs';
import { encodeString } from '../sshAgentProtocol';
import { signForAgent } from '../sshAgentSign';
import { ParsedSshKey, parseSshPrivateKey } from '../sshKeyParse';
import {
  BEGIN,
  END,
  HAS_SSH_KEYGEN,
  NEEDS_SSH_KEYGEN,
  RIG_TYPES,
  RigKey,
  armour,
  bodyOf,
  bytes,
  container,
  ecKeyWithScalar,
  ecPoint,
  keyRecord,
  mpint,
  rigFile,
  rigKey,
  sshKeygen,
} from './openSshKeyRig';

/**
 * The agent's reader against the real `ssh-keygen` on the PATH (#440; plan `PLAN_agent_reads_openssh_keys.md` §6.2):
 * every key here is written by that tool when the test runs, in a folder the run owns, and no key is committed.
 *
 * <p>Locally a machine with no `ssh-keygen` skips these, with the reason; where `CI=true` nothing skips, so a
 * missing tool fails. What they do not prove: files from other writers (PuTTYgen, a password manager's export).</p>
 */

const DATA = Buffer.from('bytes a client asks to have signed');
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
/** Where the 32 seed bytes sit in every unencrypted Ed25519 file: after the header, the check numbers, the type and the public half. */
const ED25519_SEED_AT = 161;

interface Made {
  readonly file: string;
  readonly text: string;
  readonly publicBlob: string;
  readonly fingerprint: string;
}

function fingerprintOf(publicFile: string): string {
  const printed = sshKeygen(['-l', '-f', publicFile]);
  const found = /(SHA256:[A-Za-z0-9+/]+)/.exec(printed.stdout)?.[1];
  assert.notEqual(found, undefined, `ssh-keygen -lf printed no fingerprint: ${printed.stderr}`);
  return found as string;
}

function keygen(dir: string, name: string, args: readonly string[], passphrase = ''): Made {
  const file = path.join(dir, name);
  const made = sshKeygen(['-q', ...args, '-N', passphrase, '-f', file]);
  assert.equal(made.status, 0, `ssh-keygen ${args.join(' ')} failed: ${made.stderr}`);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith(BEGIN), 'ssh-keygen writes the OpenSSH format by default: the fixture is the format under test');
  return { file, text, publicBlob: fs.readFileSync(`${file}.pub`, 'utf8').split(' ')[1], fingerprint: fingerprintOf(`${file}.pub`) };
}

function read(text: string, why: string): ParsedSshKey {
  const result = parseSshPrivateKey(text, 'entry name');
  assert.equal(result.ok, true, `${why}: ${result.ok ? '' : result.reason}`);
  return (result as { ok: true; key: ParsedSshKey }).key;
}

function sameAsTheTool(made: Made, why: string): ParsedSshKey {
  const key = read(made.text, why);
  assert.equal(key.publicBlob.toString('base64'), made.publicBlob, `${why}: the public blob is the one in the .pub file ssh-keygen wrote`);
  assert.equal(key.fingerprint, made.fingerprint, `${why}: the fingerprint is the one ssh-keygen -lf prints`);
  return key;
}

const SPECS: readonly { name: string; args: readonly string[] }[] = [
  { name: 'ed25519', args: ['-t', 'ed25519'] },
  { name: 'rsa2048', args: ['-t', 'rsa', '-b', '2048'] },
  { name: 'rsa3072', args: ['-t', 'rsa', '-b', '3072'] },
  { name: 'rsa4096', args: ['-t', 'rsa', '-b', '4096'] },
  { name: 'ecdsa256', args: ['-t', 'ecdsa', '-b', '256'] },
  { name: 'ecdsa384', args: ['-t', 'ecdsa', '-b', '384'] },
  { name: 'ecdsa521', args: ['-t', 'ecdsa', '-b', '521'] },
];

test('where CI=true an ssh-keygen is on the PATH: a skipped check on the runner proves nothing', { skip: process.env.CI === 'true' ? false : 'only where CI=true' }, () => {
  assert.equal(HAS_SSH_KEYGEN, true, 'CI=true and no ssh-keygen on the PATH: the rows of this file would all be skipped');
});

for (const spec of SPECS) {
  test(`R1-R4 a key ssh-keygen wrote is read, with the tool's own public key and fingerprint: ${spec.name}`, NEEDS_SSH_KEYGEN, (t: TestContext) => {
    const made = keygen(ownedDir(t, 'osk'), spec.name, [...spec.args, '-C', 'someone@a-machine']);
    const key = sameAsTheTool(made, spec.name);
    assert.doesNotMatch(key.publicLine, /someone|a-machine/, "the key's own comment is not used");
    const signature = signForAgent(key, DATA, 2);
    assert.notEqual(signature, undefined, 'and the key signs');
  });
}

test('R5 every padding length is read: Ed25519 files with comments of 0 to 7 bytes', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const dir = ownedDir(t, 'osk');
  const paddings = new Set<number>();
  for (let length = 0; length < 8; length += 1) {
    const made = keygen(dir, `c${length}`, ['-t', 'ed25519', '-C', 'x'.repeat(length)]);
    sameAsTheTool(made, `a comment of ${length} bytes`);
    const raw = Buffer.from(bodyOf(made.text), 'base64');
    // The section ends with the comment and then 1, 2, 3 …: the last byte is the padding's length, or the comment's last byte when there is none.
    paddings.add(length > 0 && raw[raw.length - 1] === 0x78 ? 0 : raw[raw.length - 1] % 8);
  }
  assert.equal(paddings.size >= 7, true, `eight comment lengths in a row pass through the padding lengths: saw ${[...paddings].sort().join(', ')}`);
});

for (const spec of [SPECS[1], SPECS[4]]) {
  test(`R6 two roads agree: a copy ssh-keygen converted to PKCS#8 is the same key as the original: ${spec.name}`, NEEDS_SSH_KEYGEN, (t: TestContext) => {
    const dir = ownedDir(t, 'osk');
    const made = keygen(dir, spec.name, spec.args);
    const copy = path.join(dir, 'copy');
    fs.copyFileSync(made.file, copy);
    const converted = sshKeygen(['-p', '-m', 'PKCS8', '-N', '', '-f', copy]);
    assert.equal(converted.status, 0, converted.stderr);
    const pem = fs.readFileSync(copy, 'utf8');
    assert.ok(pem.startsWith('-----BEGIN PRIVATE KEY-----'), 'the copy is PKCS#8 PEM: the old road reads it');
    const viaPem = read(pem, 'the converted copy');
    const viaOpenSsh = sameAsTheTool(made, 'the original');
    assert.deepEqual(viaOpenSsh.publicBlob, viaPem.publicBlob);
    assert.equal(viaOpenSsh.fingerprint, viaPem.fingerprint);
    assert.equal(crypto.verify('sha256', DATA, crypto.createPublicKey(viaPem.key), crypto.sign('sha256', DATA, viaOpenSsh.key)), true, 'a signature of one verifies under the other');
  });
}

test('R6 an RSA signature is the same bytes on both roads', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const dir = ownedDir(t, 'osk');
  const made = keygen(dir, 'rsa', ['-t', 'rsa', '-b', '2048']);
  const copy = path.join(dir, 'copy');
  fs.copyFileSync(made.file, copy);
  assert.equal(sshKeygen(['-p', '-m', 'PKCS8', '-N', '', '-f', copy]).status, 0);
  const viaPem = signForAgent(read(fs.readFileSync(copy, 'utf8'), 'the converted copy'), DATA, 2);
  assert.notEqual(viaPem, undefined);
  assert.deepEqual(signForAgent(read(made.text, 'the original'), DATA, 2), viaPem);
});

test('R6 an Ed25519 copy after ssh-keygen -p -m PKCS8 is read, in whichever format that ssh-keygen left it', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  // Measured 2026-12-06 with OpenSSH 10.2p1 (Ubuntu) and with OpenSSH for Windows 9.5p2: the command ends with code 0
  // and the copy is still in the OpenSSH format. So the advice the agent gave until now was a step that changes nothing
  // for an Ed25519 key on those two. No row may depend on it, and this one passes whichever format is left.
  const dir = ownedDir(t, 'osk');
  const made = keygen(dir, 'ed', ['-t', 'ed25519']);
  const copy = path.join(dir, 'copy');
  fs.copyFileSync(made.file, copy);
  assert.equal(sshKeygen(['-p', '-m', 'PKCS8', '-N', '', '-f', copy]).status, 0);
  const after = fs.readFileSync(copy, 'utf8');
  t.diagnostic(`this ssh-keygen left the Ed25519 copy as: ${after.split('\n')[0]}`);
  assert.equal(read(after, 'the copy').fingerprint, made.fingerprint);
});

test('R6e an Ed25519 key is the same key on both roads, the PKCS#8 form built here from the seed in the file', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const made = keygen(ownedDir(t, 'osk'), 'ed', ['-t', 'ed25519', '-C', 'someone@a-machine']);
  const raw = Buffer.from(bodyOf(made.text), 'base64');
  const seed = raw.subarray(ED25519_SEED_AT, ED25519_SEED_AT + 32);
  const built = crypto.createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const viaPem = read(built.export({ type: 'pkcs8', format: 'pem' }).toString(), 'the PKCS#8 form of the seed');
  assert.equal(viaPem.publicBlob.toString('base64'), made.publicBlob, 'byte 161 is where the seed is: its public key is the .pub file\'s');
  const viaOpenSsh = sameAsTheTool(made, 'the original');
  assert.deepEqual(viaOpenSsh.publicBlob, viaPem.publicBlob);
  assert.equal(viaOpenSsh.fingerprint, viaPem.fingerprint);
  assert.deepEqual(signForAgent(viaOpenSsh, DATA, 0), signForAgent(viaPem, DATA, 0), 'an Ed25519 signature is the same bytes');
});

test('R7 a file ssh-keygen wrote is read with CR LF line ends and without its final newline', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const made = keygen(ownedDir(t, 'osk'), 'ed', ['-t', 'ed25519']);
  assert.equal(read(made.text.replace(/\n/g, '\r\n'), 'CR LF').fingerprint, made.fingerprint);
  assert.equal(read(made.text.trimEnd(), 'no final newline').fingerprint, made.fingerprint);
  assert.equal(read(`${BEGIN}\n${bodyOf(made.text)}\n${END}`, 'the body on one line').fingerprint, made.fingerprint);
});

/** What `ssh-keygen -y` prints for a private key file: the public blob, or nothing when it refuses the file. */
function toolReads(file: string): string | undefined {
  const printed = sshKeygen(['-y', '-P', '', '-f', file]);
  return printed.status === 0 ? printed.stdout.trim().split(' ')[1] : undefined;
}

function written(dir: string, name: string, text: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
}

test('R8 the rig is not agreeing with itself: ssh-keygen reads a rig-made file of each type and prints the same public key', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const dir = ownedDir(t, 'osk');
  for (const type of RIG_TYPES) {
    const key = rigKey(type);
    const text = rigFile(key);
    assert.equal(toolReads(written(dir, type, text)), key.publicBlob.toString('base64'), `${type}: ssh-keygen -y reads the rig's file`);
    assert.deepEqual(read(text, type).publicBlob, key.publicBlob, `${type}: and the reader derives the same`);
  }
});

/** Prints the next line of the answers file for each question and keeps the questions. `ssh-keygen` starts it; no shell line does. */
const ASKPASS_SCRIPT = [
  '#!/bin/sh',
  'asked=$(wc -l < "$CREDS_RIG_ASKED")',
  'printf \'%s\\n\' "$1" >> "$CREDS_RIG_ASKED"',
  'sed -n "$((asked + 1))p" "$CREDS_RIG_ANSWERS"',
  '',
].join('\n');

/**
 * `ssh-keygen` run as a person runs it, with its questions. It has no terminal here, and `SSH_ASKPASS_REQUIRE=force`
 * (OpenSSH 8.4 and later) sends each question to a script, which answers with the next line of `answers`. Answers what
 * was asked. The files are made in `dir`, which the test owns. POSIX only: the script is `sh`.
 */
function sshKeygenAsked(dir: string, args: readonly string[], answers: readonly string[]): string[] {
  const files = { script: path.join(dir, 'askpass.sh'), asked: path.join(dir, 'asked'), answers: path.join(dir, 'answers') };
  fs.writeFileSync(files.script, ASKPASS_SCRIPT, { mode: 0o700 });
  fs.writeFileSync(files.asked, '');
  fs.writeFileSync(files.answers, answers.map((answer) => `${answer}\n`).join(''), { mode: 0o600 });
  const ran = sshKeygen(args, undefined, { SSH_ASKPASS: files.script, SSH_ASKPASS_REQUIRE: 'force', CREDS_RIG_ASKED: files.asked, CREDS_RIG_ANSWERS: files.answers });
  assert.equal(ran.status, 0, `ssh-keygen ${args.join(' ')} failed: ${ran.stderr}`);
  return fs.readFileSync(files.asked, 'utf8').split('\n').filter((line) => line !== '');
}

/**
 * The step the sentence names, run on the copy. Where `sh` runs, it is the sentence's own command, answered as the
 * sentence says: the old passphrase, then Enter twice. On Windows the same change is made with arguments, so there this
 * row does not prove what `ssh-keygen` asks.
 */
function removePassphrase(dir: string, command: string, copy: string, passphrase: string): void {
  if (process.platform === 'win32') {
    assert.equal(sshKeygen(['-p', '-P', passphrase, '-N', '', '-f', copy]).status, 0, 'the passphrase is removed from the copy');
    return;
  }
  const flags = /^ssh-keygen (.+) "id_ed25519-copy"$/.exec(command)?.[1].split(' ') ?? [];
  assert.deepEqual(flags, ['-p', '-f'], 'the command of the sentence, with the path of the copy to follow');
  const asked = sshKeygenAsked(dir, [...flags, copy], [passphrase, '', '']);
  assert.equal(asked.length, 3, `ssh-keygen asks three times — the old passphrase, the new one, the new one again: ${JSON.stringify(asked)}`);
  assert.match(asked[0], /old passphrase/i, 'and the old passphrase comes first');
}

test('R9 a key under a passphrase is refused with steps on a copy, and those steps give a key that is read', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const dir = ownedDir(t, 'osk');
  const made = keygen(dir, 'ed', ['-t', 'ed25519'], 'a passphrase');
  const result = parseSshPrivateKey(made.text, 'entry name');
  const reason = result.ok ? '' : result.reason;
  assert.match(reason, /protected by its own passphrase/);
  assert.match(reason, /enter the old passphrase, then press Enter twice/);
  assert.doesNotMatch(reason, /PKCS8/);
  const copy = path.join(dir, 'copy');
  fs.copyFileSync(made.file, copy);
  removePassphrase(dir, /`(ssh-keygen [^`]*)`/.exec(reason)?.[1] ?? '', copy, 'a passphrase');
  assert.equal(read(fs.readFileSync(copy, 'utf8'), 'the copy without its passphrase').fingerprint, made.fingerprint);
  assert.equal(fs.readFileSync(made.file, 'utf8'), made.text, 'and the original still has its passphrase');
});

// ---- stricter than OpenSSH, on purpose ---------------------------------------------------------------------------------

const flipped = (value: string | undefined): Buffer => {
  const out = Buffer.from(bytes(value));
  out[out.length - 1] ^= 1;
  return out;
};

/** Damaged files the reader refuses. The real tool is asked about each one, and what it says is the record below. */
function damagedFiles(ed: RigKey, rsa: RigKey, ec: RigKey): Record<string, string> {
  const file = rigFile(ed);
  const body = bodyOf(file);
  const tail = Buffer.concat([bytes(ed.jwk.d), bytes(ed.jwk.x)]);
  tail[63] ^= 1;
  return {
    'a byte after the private section': rigFile(ed, { trailing: Buffer.from([0]) }),
    'check numbers that differ': rigFile(ed, { check1: 1, check2: 2 }),
    // A whole block of zeros where the padding counts: the section stays whole blocks, so only the padding rule refuses it.
    'padding of zeros': rigFile(ed, { comment: 'c'.repeat(8 - ((8 + keyRecord(ed, { comment: '' }).length) % 8)), padding: Buffer.alloc(8) }),
    'the header of another key': rigFile(ed, { publicBlobs: [rigKey('ed25519').publicBlob] }),
    'text before the BEGIN line': `my key:\n${file}`,
    'text after the END line': `${file}a note\n`,
    'characters outside base64 in the body': `${BEGIN}\n${body.slice(0, 40)}!!${body.slice(40)}\n${END}\n`,
    'kdf options with no cipher and no kdf': rigFile(ed, { kdfOptions: Buffer.alloc(24, 7) }),
    'a kdf with no cipher': rigFile(ed, { kdf: 'bcrypt', kdfOptions: Buffer.alloc(24, 7) }),
    'Ed25519: a private half whose tail is not the public half': rigFile(ed, { fields: { private: encodeString(tail) } }),
    'RSA: a changed CRT coefficient': rigFile(rsa, { fields: { iqmp: mpint(flipped(rsa.jwk.qi)) } }),
    'RSA: a surplus zero in front of the modulus': rigFile(rsa, { fields: { n: encodeString(Buffer.concat([Buffer.alloc(2), bytes(rsa.jwk.n)])) } }),
    'ECDSA: the point of another key': rigFile(ec, { fields: { point: encodeString(ecPoint(rigKey('p256').jwk)) } }),
    'ECDSA: a private number of the order plus one': armour(container(ecKeyWithScalar('p256', BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632552'), 1n))),
  };
}

/**
 * The rows where the agent is stricter than OpenSSH on purpose (plan D2): a real `ssh-keygen` may read the file, the agent
 * refuses it. A row the tool reads that is not here fails the test: it has to be decided first. A row here that this
 * `ssh-keygen` also refuses is no failure — versions differ — and the test prints what this one reads. OpenSSH 10.2p1
 * read five of them on 2026-12-06 (`research/module_tests.md` lists which).
 */
const STRICTER_ON_PURPOSE: readonly string[] = [
  'a byte after the private section',
  'the header of another key',
  'text before the BEGIN line',
  'text after the END line',
  'characters outside base64 in the body',
  'kdf options with no cipher and no kdf',
  'Ed25519: a private half whose tail is not the public half',
  'RSA: a changed CRT coefficient',
  'RSA: a surplus zero in front of the modulus',
  'ECDSA: the point of another key',
  'ECDSA: a private number of the order plus one',
];

test('where the agent is stricter than ssh-keygen, the row is on the list: no damaged file is refused here by accident', NEEDS_SSH_KEYGEN, (t: TestContext) => {
  const dir = ownedDir(t, 'osk');
  const files = damagedFiles(rigKey('ed25519'), rigKey('rsa'), rigKey('p256'));
  const toolAccepts: string[] = [];
  Object.entries(files).forEach(([name, text], index) => {
    assert.equal(parseSshPrivateKey(text, 'entry name').ok, false, `the agent refuses: ${name}`);
    toolAccepts.push(...(toolReads(written(dir, `d${index}`, text)) === undefined ? [] : [name]));
  });
  t.diagnostic(`ssh-keygen -y reads, and the agent refuses: ${toolAccepts.length === 0 ? 'nothing' : toolAccepts.join('; ')}`);
  assert.deepEqual(toolAccepts.filter((name) => !STRICTER_ON_PURPOSE.includes(name)), [], 'the tool reads a damaged file that the list does not name: decide it, then list it');
  assert.deepEqual(STRICTER_ON_PURPOSE.filter((name) => !(name in files)), [], 'a listed row that no file carries is a stale row');
});
