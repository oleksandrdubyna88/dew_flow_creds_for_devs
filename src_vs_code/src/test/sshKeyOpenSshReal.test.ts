import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, TestContext } from 'node:test';
import { ownedDir } from '../../scripts/lib/leftovers.cjs';
import { signForAgent } from '../sshAgentSign';
import { ParsedSshKey, parseSshPrivateKey } from '../sshKeyParse';
import {
  BEGIN,
  NEEDS_SSH_KEYGEN,
  bodyOf,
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

// ---- stricter than OpenSSH, on purpose ---------------------------------------------------------------------------------

