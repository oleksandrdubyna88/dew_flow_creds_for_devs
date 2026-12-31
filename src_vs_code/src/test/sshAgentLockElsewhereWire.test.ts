import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE } from '../agentConsent';
import { ByteReader, SSH_AGENT_FAILURE, SSH_AGENT_SIGN_RESPONSE } from '../sshAgentProtocol';
import { askOnOneSocket, signRequestFor } from './sshAgentClient';
import { FOUR_BUTTONS, LONGER } from './sshAgentLongerRig';
import { certTypeOf, certificate } from './sshCertificate';
import { userauth } from './sshUserauth';
import { LockRig, afterTheCover, lockRig } from './vaultLockRig';

/**
 * A lock in another VS Code window (#270) and the requests that have something of their own — a login with an OpenSSH
 * user certificate (#279), a request its connection marked as forwarded, or marked unreadably (#271) — shown through
 * the REAL server, on a real socket, with the real classifier and the real reading of the mark.
 *
 * <p>Why they have tests of their own: each is a place where a second road to the signature could have been built. A
 * certificate login is the one request whose userauth names a blob that is NOT the signing key's; a forwarded request
 * is the one whose origin changes what may cover it. Had either been given a road of its own, the last check
 * (`signUnlessLocked` → `stillAllowed`) would not stand before its signature. `sshAgentLastCheck.test.ts` scans that
 * there is one road; these run such requests down it. They also show the two features composed: a forwarded request
 * never rides the login window, the 10-minute window that may cover it ends at a lock made elsewhere like any other,
 * and after that lock it asks.</p>
 *
 * <p>Window B is a rig of `vaultLockRig.ts` with the real `SshAgentServer`; window A is a second rig over B's storage
 * folder, a real folder. What this does not show: a real `ssh` — that is sections 7 and 13 of
 * `scripts/ssh-agent-itest.cjs`, which have no second window.</p>
 */

const ENDED_ELSEWHERE = 'every signing window ended: the vaults were locked in another VS Code window';
const NAMES_THE_CERTIFICATE = /an SSH login as "git" \(ssh-connection\) with an OpenSSH certificate/;

/** Close a window as VS Code does: everything it registered is disposed. */
function close(r: LockRig): void {
  r.context.subscriptions.forEach((one) => one.dispose());
}

/** Two windows of one profile over one real folder: B has the real server. Both are closed when the test ends. */
async function twoWindows(t: { after(fn: () => void): void }, answers: string[]): Promise<{ A: LockRig; B: LockRig }> {
  const A = await lockRig({});
  const B = await lockRig({ realServer: true, answers }, undefined, A.storageRoot);
  t.after(() => [A, B].forEach(close));
  B.w.pickAnswers.push('1 hour');
  return { A, B };
}

interface Asks {
  /** A plain login of B's loaded key on a connection of its own, behind `before`: `true` is a signature, `false` the agent's refusal. */
  login(before?: Buffer[]): Promise<boolean>;
  /** The same with an OpenSSH user certificate of that key: the sign request names the PLAIN key, as OpenSSH 10.2 does. */
  certificateLogin(): Promise<boolean>;
}

/** What a client asks of B's real socket. */
function asksOf(B: LockRig): Asks {
  const blob = Buffer.from(B.agent.loadedKeys()[0].publicLine.split(' ')[1], 'base64');
  const signs = async (data: Buffer, before: Buffer[]): Promise<boolean> => {
    const replies = await askOnOneSocket(B.agent.socketPath as string, [...before, signRequestFor(blob, data, 0)]);
    const type = new ByteReader(replies[replies.length - 1]).readByte();
    assert.ok(type === SSH_AGENT_SIGN_RESPONSE || type === SSH_AGENT_FAILURE, `an agent reply (${type})`);
    return type === SSH_AGENT_SIGN_RESPONSE;
  };
  const certificateData = userauth({ blob: certificate({ plainBlob: blob }), algorithm: certTypeOf('ssh-ed25519') });
  return {
    login: (before = []) => signs(userauth({ blob }), before),
    certificateLogin: () => signs(certificateData, []),
  };
}

const saysWhy = (B: LockRig): boolean => B.w.logs.some((line) => line.endsWith(ENDED_ELSEWHERE));

test('X20 a certificate login (#279) after a lock in another window: the covered one is refused at the last check, the next one asks', async (t) => {
  const { A, B } = await twoWindows(t, [LONGER, ALLOW_ONCE]);
  const { certificateLogin } = asksOf(B);

  assert.equal(await certificateLogin(), true, 'the fixture: the first certificate login is asked and answered with a login window');
  assert.match(B.w.dialogs[0], NAMES_THE_CERTIFICATE, 'the fixture: the real classifier read it as a certificate login');
  assert.deepEqual(B.w.buttons[0], FOUR_BUTTONS);
  assert.equal(await certificateLogin(), true, 'the control: the login window covers the second certificate login');
  assert.equal(B.w.dialogs.length, 1, 'and it is covered without a dialog');

  // The lock in A completes after B's window covered the third login and before B's server makes its signature.
  const lock = afterTheCover(B, () => A.vaultKeys.lock());
  B.agent.lockedElsewhere(); // the 2 s look timer, ticking at the worst moment: between the hook and the request
  assert.equal(await certificateLogin(), false, 'a covered certificate login was signed after the vault was locked in A');
  assert.equal(lock.ran(), true, 'the fixture: the window covered it, and A locked right after that read');
  assert.equal(B.w.dialogs.length, 1, 'the fixture: it was covered, nobody was asked');
  assert.ok(saysWhy(B), `B's log does not say why: ${JSON.stringify(B.w.logs)}`);

  assert.equal(await certificateLogin(), true, 'answered "Allow once", the next certificate login signs: the key is still loaded');
  assert.equal(B.w.dialogs.length, 2, 'the login window of a certificate login in B outlived the lock in A');
  assert.match(B.w.dialogs[1], NAMES_THE_CERTIFICATE);
  assert.ok(!B.w.buttons[1].includes(LONGER), `the lock in A locked B's vaults too (#464), so no longer window is offered: ${JSON.stringify(B.w.buttons[1])}`);
});
