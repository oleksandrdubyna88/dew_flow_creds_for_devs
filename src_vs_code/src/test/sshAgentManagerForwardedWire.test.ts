import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW } from '../agentConsent';
import { ByteReader, SSH_AGENT_SIGN_RESPONSE, keyTypeOf } from '../sshAgentProtocol';
import { FORWARDED_REQUEST_LINE } from '../sshAgentTexts';
import { askOnOneSocket, signRequestFor } from './sshAgentClient';
import { FOUR_BUTTONS, LONGER, THREE_BUTTONS } from './sshAgentLongerRig';
import { KEY_ID, keyEntity, keyMaterialLogged, manager, realPrivateKey, world } from './sshAgentWorld';
import { certTypeOf, certificate } from './sshCertificate';
import { CAPTURED_FORWARDING_BIND, authenticationBind } from './sshSessionBind';
import { userauth } from './sshUserauth';

/**
 * The whole road of a request's origin, with nothing stubbed between the socket and the prompt (#271, the security
 * review's Low 2): a frame a real `ssh -A` sent goes into the REAL `SshAgentServer` over a real socket (a named pipe on
 * Windows), the server hands the origin to the REAL `SshAgentManager` through the manager's own lambda, and the
 * manager's gate decides. The other suites each hold one half — `sshAgentServerOrigin.test.ts` a real server with a
 * recording gate, `sshAgentManagerForwarded.test.ts` a real manager with a stub server — and the integration test's
 * section 13 runs on POSIX only. This one runs wherever the unit suite does.
 */

const FORWARDED = 'Longer windows never cover a request that ssh marked as forwarded';

interface Wire {
  w: ReturnType<typeof world>;
  /** One login of the served key on a connection of its own, behind `before`: true when the agent signed. */
  login(before?: Buffer[]): Promise<boolean>;
  /** The same, with an OpenSSH user certificate of that key (#279): the agent is asked to sign with the PLAIN key. */
  certificateLogin(before?: Buffer[]): Promise<boolean>;
  dispose(): void;
}

/** A real server and a real manager serving one Ed25519 key, with a one-hour login window already open. */
async function withLoginWindow(later: string[]): Promise<Wire> {
  const w = world({ realServer: true, answers: [LONGER, ...later] });
  w.pickAnswers.push('1 hour');
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, autoLockMinutes: 60, locked: false, overdue: false });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const blob = Buffer.from(instance.loadedKeys()[0].publicLine.split(' ')[1], 'base64');
  const signs = async (data: Buffer, before: Buffer[]): Promise<boolean> => {
    const replies = await askOnOneSocket(instance.socketPath as string, [...before, signRequestFor(blob, data)]);
    return new ByteReader(replies[replies.length - 1]).readByte() === SSH_AGENT_SIGN_RESPONSE;
  };
  const login = (before: Buffer[] = []): Promise<boolean> => signs(userauth({ blob }), before);
  const certificateData = userauth({ blob: certificate({ plainBlob: blob }), algorithm: certTypeOf(keyTypeOf(blob) ?? '') });
  const certificateLogin = (before: Buffer[] = []): Promise<boolean> => signs(certificateData, before);
  try {
    assert.equal(await login(), true, 'the first login is asked, and one hour is picked');
    assert.deepEqual(w.buttons[0], FOUR_BUTTONS);
    assert.equal(await login(), true);
    assert.equal(await login([authenticationBind()]), true);
    assert.equal(w.dialogs.length, 1, 'the control: a login with no bind, and one behind a bind for a login of its own, ride the window');
  } catch (error) {
    instance.dispose();
    throw error;
  }
  return { w, login, certificateLogin, dispose: () => instance.dispose() };
}

test('W1 the bind a real ssh -A sent, through the real server into the real manager: the login behind it asks inside a login window', async () => {
  const wire = await withLoginWindow([ALLOW_ONCE, ALLOW_WINDOW]);
  const { w, login } = wire;
  try {
    assert.equal(await login([CAPTURED_FORWARDING_BIND]), true, 'Allow once signs it');
    assert.equal(w.dialogs.length, 2, 'the login window did not cover the forwarded login');
    assert.deepEqual(w.buttons[1], THREE_BUTTONS, 'and no longer window is offered for it');
    assert.ok(w.dialogs[1].includes(`${FORWARDED}.`), `the prompt says why:\n${w.dialogs[1]}`);
    assert.ok(w.dialogs[1].split('\n').includes(FORWARDED_REQUEST_LINE), `a line of its own:\n${w.dialogs[1]}`);

    // What a real forwarded login sends: the client's mark, then the REMOTE ssh's own bind with the flag 0.
    assert.equal(await login([CAPTURED_FORWARDING_BIND, authenticationBind()]), true, 'Allow for 10 minutes');
    assert.equal(w.dialogs.length, 3, 'the remote ssh\'s own bind does not unmark the connection');
    assert.deepEqual(w.buttons[2], THREE_BUTTONS);

    assert.equal(await login([CAPTURED_FORWARDING_BIND]), true);
    assert.equal(w.dialogs.length, 3, 'the 10-minute window covers the next forwarded login');
    assert.equal(w.logs.filter((line) => /a connection was marked as forwarded by its ssh client/.test(line)).length, 3, 'one line per marked connection');
  } finally {
    wire.dispose();
  }
});

test('nothing this suite logged carries key material', () => {
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
