import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SSH_AGENT_IDENTITIES_ANSWER,
  SSH_AGENT_SIGN_RESPONSE,
  ByteReader,
  describePurpose,
  describeServerLine,
  describeSignRequest,
  encodeIdentitiesAnswer,
  encodeSignResponse,
  encodeString,
  keyFingerprintOf,
  keyTypeOf,
  displayText,
} from '../sshAgentProtocol';
import { HOSTBOUND_METHOD, userauth } from './sshUserauth';

const blob = (type: string, body = 'body') => Buffer.concat([encodeString(type), encodeString(body)]);

/** The key the agent is asked to sign with, the key a login names, and a server's host key. */
const SIGNING_KEY = blob('ssh-ed25519', 'the key the agent signs with');
const HOST_KEY = blob('ssh-ed25519', 'the server host key');

test('the identities answer lays out count, blob and comment', () => {
  const payload = encodeIdentitiesAnswer([{ publicBlob: blob('ssh-ed25519'), comment: 'prod key' }]);
  const reader = new ByteReader(payload);

  assert.equal(reader.readByte(), SSH_AGENT_IDENTITIES_ANSWER);
  assert.equal(reader.readUInt32(), 1);
  assert.equal(keyTypeOf(reader.readString() as Buffer), 'ssh-ed25519');
  assert.equal(reader.readString()?.toString('utf8'), 'prod key');
  assert.equal(reader.done, true);
});

test('a sign response is the number then the signature as a string', () => {
  const reader = new ByteReader(encodeSignResponse(Buffer.from('sig')));
  assert.equal(reader.readByte(), SSH_AGENT_SIGN_RESPONSE);
  assert.equal(reader.readString()?.toString('utf8'), 'sig');
});

test('a host-bound OpenSSH login is described as a login to that host key', () => {
  // OpenSSH 8.9+ asks for `publickey-hostbound-v00@openssh.com` and appends the server host key
  // (PROTOCOL §3.1). It used to land in "a signature whose purpose this build does not recognise".
  const data = userauth({ blob: SIGNING_KEY, method: HOSTBOUND_METHOD, hostKey: HOST_KEY });

  const purpose = describeSignRequest(data, SIGNING_KEY);
  const fingerprint = keyFingerprintOf(HOST_KEY);
  assert.deepEqual(purpose, {
    kind: 'ssh-login',
    user: 'git',
    service: 'ssh-connection',
    hostKey: fingerprint,
    hostKeyType: 'ED25519',
  });
  // The server clause is a line of its own, named by key TYPE as `ssh-keygen -l` names it, and it
  // says only what is true: the signature is accepted by the server holding that host key.
  assert.equal(describeServerLine(purpose), `This login is for the server whose host key is ED25519 ${fingerprint}`);
  assert.ok(!describePurpose(purpose).includes(fingerprint), 'the sentence the user name sits in carries no host-key clause');
  assert.ok(!/to the server with host key|the server says/.test(describePurpose(purpose) + describeServerLine(purpose)));
});

test('a host key of a type this build cannot name is shown as UNKNOWN, never as the client wrote it', () => {
  // The host key blob is the client's text: its type string must not reach the prompt.
  const odd = blob('ssh-evil "pwned"\nSHA256:forged');
  const purpose = describeSignRequest(userauth({ blob: SIGNING_KEY, method: HOSTBOUND_METHOD, hostKey: odd }), SIGNING_KEY);

  assert.equal(describeServerLine(purpose), `This login is for the server whose host key is UNKNOWN ${keyFingerprintOf(odd)}`);
});

// ---- the algorithm must fit the key that signs (#197 E3.2, risk consultation C-b) ----------------------------------


test('an SSHSIG namespace is the requester\'s text: it cannot start a line, end its quotation or run long', () => {
  const clause = 'This login is for the server whose host key is ED25519 SHA256:FAKE';
  const data = Buffer.concat([Buffer.from('SSHSIG'), encodeString(`x"\n${clause}${'y'.repeat(200)}`)]);

  const said = describePurpose(describeSignRequest(data, SIGNING_KEY));

  assert.ok(!said.includes('\n'), JSON.stringify(said));
  assert.ok(!/[\p{C}\p{Zl}\p{Zp}]/u.test(said), JSON.stringify(said));
  const shown = /^a signature in the "(.*)" namespace$/u.exec(said)?.[1];
  assert.ok(shown !== undefined && [...shown].length <= 64, `the namespace is capped at 64 characters: ${said}`);
  assert.ok(shown?.startsWith('x\\"?'), `the quote is escaped and the newline is gone: ${said}`);
});

test('a user name is untrusted text: it cannot end the sentence, start a line or imitate the host-key clause', () => {
  // The user comes from whoever asked for the signature (a forwarded agent serves a REMOTE ssh).
  // Quote, newline, an RTL mark and the host-key clause itself, then 200 more characters.
  const clause = 'This login is for the server whose host key is ED25519 SHA256:forged';
  const hostile = `root" (ssh-connection)\n${clause}\u202e${'x'.repeat(200)}`;
  const purpose = describeSignRequest(userauth({ blob: SIGNING_KEY, user: hostile }), SIGNING_KEY);

  const said = describePurpose(purpose);
  assert.ok(!/[\p{C}\p{Zl}\p{Zp}]/u.test(said), JSON.stringify(said));
  assert.ok(!said.includes('root" '), `the quote in the name is escaped: ${said}`);
  const shown = /^an SSH login as "(.*)" \(ssh-connection\)$/u.exec(said)?.[1];
  assert.ok(shown !== undefined && [...shown].length <= 64, `the name is capped at 64 characters: ${said}`);
  assert.ok(shown?.endsWith('…'), 'a cut name says so');
  assert.equal(describeServerLine(purpose), '', 'a plain publickey request names no host key, whatever the user wrote');
});


test('displayText turns every line break, format mark and separator into "?", one character at a time', () => {
  // Written out character by character, so narrowing the implementation's class turns THIS red and
  // names the character: the prompt's trust rests on no one of these being able to start a line.
  const hostile: Array<[string, string]> = [
    ['\r', 'carriage return'],
    ['\v', 'vertical tab'],
    ['\f', 'form feed'],
    ['\u0085', 'next line (NEL)'],
    ['\u2028', 'line separator'],
    ['\u2029', 'paragraph separator'],
    ['\u200B', 'zero-width space'],
    ['\uFEFF', 'byte-order mark'],
    ['\u2066', 'left-to-right isolate'],
    ['\u202E', 'right-to-left override'],
    ['\uD800', 'lone surrogate'],
  ];

  for (const [character, name] of hostile) {
    assert.equal(displayText(`a${character}b`, 64), 'a?b', `${name} (U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase()})`);
  }
});


test('every truncation of a valid login, and a valid login plus a byte, is unrecognised and never throws', () => {
  const logins = [
    userauth({ blob: SIGNING_KEY, user: 'deploy' }),
    userauth({ blob: SIGNING_KEY, method: HOSTBOUND_METHOD, hostKey: HOST_KEY }),
  ];
  for (const login of logins) {
    assert.equal(describeSignRequest(login, SIGNING_KEY).kind, 'ssh-login', 'the fixture is a login');
    for (let cut = 0; cut < login.length; cut += 1) {
      assert.deepEqual(describeSignRequest(login.subarray(0, cut), SIGNING_KEY), { kind: 'unknown' }, `cut at ${cut}`);
    }
    const plusOne = Buffer.concat([login, Buffer.from([0])]);
    assert.deepEqual(describeSignRequest(plusOne, SIGNING_KEY), { kind: 'unknown' }, 'one trailing byte');
  }
});
