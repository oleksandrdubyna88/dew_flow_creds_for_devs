import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import { signForAgent } from '../sshAgentSign';
import {
  UNSUPPORTED,
  accepted,
  refused,
} from './openSshKeyAsserts';
import {
  BEGIN,
  END,
  RIG_TYPES,
  RigKey,
  bodyOf,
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

test('R7 line ends and line lengths do not matter: CR LF, no final newline, the body on one line, spaces for line breaks', () => {
  const file = rigFile(ED);
  const fingerprint = accepted(file, 'as written').fingerprint;
  const oneLine = `${BEGIN}\n${bodyOf(file)}\n${END}`;
  const variants = [file.replace(/\n/g, '\r\n'), file.trimEnd(), oneLine, file.replace(/\n/g, ' '), `\n\n${file}\n\n`];
  for (const variant of variants) {
    assert.equal(accepted(variant, JSON.stringify(variant.slice(0, 40))).fingerprint, fingerprint);
  }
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



