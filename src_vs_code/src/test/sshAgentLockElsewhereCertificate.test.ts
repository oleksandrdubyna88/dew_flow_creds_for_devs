import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE } from '../agentConsent';
import { ByteReader, SSH_AGENT_FAILURE, SSH_AGENT_SIGN_RESPONSE } from '../sshAgentProtocol';
import { askOnOneSocket, signRequestFor } from './sshAgentClient';
import { FOUR_BUTTONS, LONGER } from './sshAgentLongerRig';
import { certTypeOf, certificate } from './sshCertificate';
import { userauth } from './sshUserauth';
import { LockRig, lockRig } from './vaultLockRig';

/**
 * A login with an OpenSSH user certificate (#279) is on the SAME road as every other signature when the vault locks
 * in another VS Code window (#270) — shown through the REAL server, on a real socket, with the real classifier.
 *
 * <p>Why it has a test of its own: a certificate login is the one request whose userauth names a blob that is NOT the
 * signing key's. Had it been given a road of its own to the signature, the last check (`signUnlessLocked` →
 * `stillAllowed`) would not stand before it, and a login window opened by a certificate login would outlive a lock made
 * elsewhere. `sshAgentLastCheck.test.ts` scans that there is one road; this runs a certificate login down it.</p>
 *
 * <p>Window B is a rig of `vaultLockRig.ts` with the real `SshAgentServer`; window A is a second rig over B's storage
 * folder, a real folder. What it does not show: a real `ssh` with a real certificate — that is the certificate leg of
 * section 7 of `scripts/ssh-agent-itest.cjs`, which has no second window.</p>
 */

const ENDED_ELSEWHERE = 'every signing window ended: the vaults were locked in another VS Code window';
const NAMES_THE_CERTIFICATE = /an SSH login as "git" \(ssh-connection\) with an OpenSSH certificate/;

/** Close a window as VS Code does: everything it registered is disposed. */
function close(r: LockRig): void {
  r.context.subscriptions.forEach((one) => one.dispose());
}

/** A certificate login of B's loaded key, sent to B's real socket: `true` is a signature, `false` the agent's refusal. */
function certificateLoginOf(B: LockRig): () => Promise<boolean> {
  const blob = Buffer.from(B.agent.loadedKeys()[0].publicLine.split(' ')[1], 'base64');
  const data = userauth({ blob: certificate({ plainBlob: blob }), algorithm: certTypeOf('ssh-ed25519') });
  return async () => {
    // The sign request names the PLAIN key, as OpenSSH 10.2 does; only the userauth data names the certificate.
    const [reply] = await askOnOneSocket(B.agent.socketPath as string, [signRequestFor(blob, data, 0)]);
    const type = new ByteReader(reply).readByte();
    assert.ok(type === SSH_AGENT_SIGN_RESPONSE || type === SSH_AGENT_FAILURE, `an agent reply (${type})`);
    return type === SSH_AGENT_SIGN_RESPONSE;
  };
}

/** Run `between` right AFTER B's next look at the lock stamp: the lock lands behind the decision, before the signature. */
function afterNextLook(B: LockRig, between: () => void): void {
  const look = B.agent.lockedElsewhere;
  let looks = 0;
  B.agent.lockedElsewhere = () => {
    looks += 1;
    const found = look();
    if (looks === 1) {
      between();
    }
    return found;
  };
}

test('X20 a certificate login (#279) after a lock in another window: the covered one is refused at the last check, the next one asks', async (t) => {
  const A = await lockRig({});
  const B = await lockRig({ realServer: true, answers: [LONGER, ALLOW_ONCE] }, undefined, A.storageRoot);
  t.after(() => [A, B].forEach(close));
  B.w.pickAnswers.push('1 hour');
  const login = certificateLoginOf(B);

  assert.equal(await login(), true, 'the fixture: the first certificate login is asked and answered with a login window');
  assert.match(B.w.dialogs[0], NAMES_THE_CERTIFICATE, 'the fixture: the real classifier read it as a certificate login');
  assert.deepEqual(B.w.buttons[0], FOUR_BUTTONS);
  assert.equal(await login(), true, 'the control: the login window covers the second certificate login');
  assert.equal(B.w.dialogs.length, 1, 'and it is covered without a dialog');

  // The lock in A completes after B's window covered the third login and before B's server makes its signature.
  afterNextLook(B, () => A.vaultKeys.lock());
  assert.equal(await login(), false, 'a covered certificate login was signed after the vault was locked in A');
  assert.equal(B.w.dialogs.length, 1, 'the fixture: it was covered, nobody was asked');
  assert.ok(B.w.logs.some((line) => line.endsWith(ENDED_ELSEWHERE)), `B's log does not say why: ${JSON.stringify(B.w.logs)}`);

  assert.equal(await login(), true, 'answered "Allow once", the next certificate login signs: the key is still loaded');
  assert.equal(B.w.dialogs.length, 2, 'the login window of a certificate login in B outlived the lock in A');
  assert.match(B.w.dialogs[1], NAMES_THE_CERTIFICATE);
  assert.ok(B.w.buttons[1].includes(LONGER), `B's own vault is unlocked, so a longer window is still offered: ${JSON.stringify(B.w.buttons[1])}`);
});
