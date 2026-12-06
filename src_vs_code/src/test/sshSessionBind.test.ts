import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ByteReader,
  SSH_AGENTC_EXTENSION,
  SSH_AGENTC_REQUEST_IDENTITIES,
  SSH_AGENTC_SIGN_REQUEST,
  SIGN_ORIGINS,
  SessionBind,
  SignOrigin,
  encodeString,
  originAfter,
  readSessionBind,
} from '../sshAgentProtocol';
import { CAPTURED_FORWARDING_BIND, SESSION_BIND_NAME, authenticationBind, sessionBind } from './sshSessionBind';

/**
 * Reading OpenSSH's bind (#271): which frame marks a connection as forwarded, and what a connection's origin becomes.
 *
 * <p>The reader decides whether a long login window may cover a request, so it fails closed: a bind it cannot read to
 * its exact end counts as a forwarding one. No signature is checked — nothing is GRANTED on a bind, a mark can only
 * take a long window away.</p>
 */

/** The four fields of the captured frame, read with the product's own reader. */
function capturedFields(): { name: string; hostKey: Buffer; sessionId: Buffer; signature: Buffer; flag: number } {
  const reader = new ByteReader(CAPTURED_FORWARDING_BIND);
  const type = reader.readByte();
  const strings = [reader.readString(), reader.readString(), reader.readString(), reader.readString()];
  const flag = reader.readByte();
  assert.deepEqual(
    [type, strings.includes(undefined), flag === undefined, reader.done],
    [SSH_AGENTC_EXTENSION, false, false, true],
    'the captured frame has the documented layout: the type, four strings, one byte, and nothing after it',
  );
  const [name, hostKey, sessionId, signature] = strings as Buffer[];
  return { name: name.toString('latin1'), hostKey, sessionId, signature, flag: flag as number };
}

test('the fixture builder writes, byte for byte, the bind a real OpenSSH client sent', () => {
  const fields = capturedFields();

  assert.equal(fields.name, SESSION_BIND_NAME);
  assert.equal(fields.flag, 1, 'captured on the connection of a forwarded channel');
  assert.ok(sessionBind(fields).equals(CAPTURED_FORWARDING_BIND));
});

test('the bind a real client sends for a forwarded channel is read as a forwarding bind', () => {
  assert.equal(readSessionBind(CAPTURED_FORWARDING_BIND), 'forwarding');
});

test('the same bind with the flag 0 is a bind for a login of the client\'s own', () => {
  assert.equal(readSessionBind(authenticationBind(capturedFields())), 'authentication');
  assert.equal(readSessionBind(authenticationBind()), 'authentication');
});

test('any flag byte that is not zero is forwarding, as OpenSSH reads it', () => {
  for (const flag of [1, 2, 128, 255]) {
    assert.equal(readSessionBind(sessionBind({ flag })), 'forwarding', `flag ${flag}`);
  }
});

test('a bind cut short at any field is malformed', () => {
  const whole = sessionBind();
  const nameEnd = 1 + 4 + SESSION_BIND_NAME.length;
  const cuts: [string, number][] = [
    ['after the name', nameEnd],
    ['inside the host key', nameEnd + 10],
    ['after the host key', nameEnd + 4 + 51],
    ['after the session identifier', nameEnd + 4 + 51 + 4 + 32],
    ['with no flag', whole.length - 1],
  ];
  for (const [where, length] of cuts) {
    assert.equal(readSessionBind(whole.subarray(0, length)), 'malformed', where);
  }
  assert.equal(readSessionBind(whole), 'forwarding', 'the control: the whole frame is read');
});

test('bytes after the flag make a bind malformed', () => {
  assert.equal(readSessionBind(Buffer.concat([authenticationBind(), Buffer.from([0])])), 'malformed');
  assert.equal(readSessionBind(Buffer.concat([sessionBind(), encodeString('more')])), 'malformed');
});

test('an extension frame whose name cannot be read is malformed, not ignored', () => {
  assert.equal(readSessionBind(Buffer.from([SSH_AGENTC_EXTENSION])), 'malformed', 'no name at all');
  assert.equal(readSessionBind(Buffer.from([SSH_AGENTC_EXTENSION, 0, 0, 0, 9, 0x73])), 'malformed', 'a name that runs off the end');
});

test('another extension, and a name that only resembles the bind\'s, is not a bind', () => {
  const others = ['query', SESSION_BIND_NAME.toUpperCase(), `${SESSION_BIND_NAME}\0`, `${SESSION_BIND_NAME}x`, SESSION_BIND_NAME.slice(0, -1), ''];
  for (const name of others) {
    assert.equal(readSessionBind(sessionBind({ name })), 'not-a-bind', JSON.stringify(name));
  }
});

test('a frame that is not an extension is not a bind', () => {
  assert.equal(readSessionBind(Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES])), 'not-a-bind');
  assert.equal(readSessionBind(Buffer.concat([Buffer.from([SSH_AGENTC_SIGN_REQUEST]), sessionBind().subarray(1)])), 'not-a-bind');
  assert.equal(readSessionBind(Buffer.alloc(0)), 'not-a-bind');
});

/** A bind cut short inside its host key: it says it is the bind and cannot be read to its end. */
const UNREADABLE = sessionBind().subarray(0, 40);

test('a forwarding bind marks a connection as forwarded, whatever it was before', () => {
  for (const origin of SIGN_ORIGINS) {
    assert.equal(originAfter(origin, sessionBind()), 'forwarded', `${origin} + a forwarding bind`);
  }
});

test('a bind that cannot be read makes a connection unreadable, never "forwarded": who sent it is not known', () => {
  assert.equal(readSessionBind(UNREADABLE), 'malformed', 'the control: this frame is the bind, and cannot be read');
  for (const origin of ['unmarked', 'bound', 'unreadable'] as SignOrigin[]) {
    assert.equal(originAfter(origin, UNREADABLE), 'unreadable', `${origin} + an unreadable bind`);
  }
});

test('a forwarded connection stays forwarded whatever comes after: the mark never comes off', () => {
  const later = [authenticationBind(), UNREADABLE, sessionBind({ name: 'query' }), Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES]), Buffer.alloc(0)];
  for (const frame of later) {
    assert.equal(originAfter('forwarded', frame), 'forwarded');
  }
});

test('an unreadable connection is not made readable again: only a forwarding bind changes it, to forwarded', () => {
  const later = [authenticationBind(), sessionBind({ name: 'query' }), Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES]), Buffer.alloc(0)];
  for (const frame of later) {
    assert.equal(originAfter('unreadable', frame), 'unreadable');
  }
  assert.equal(originAfter('unreadable', sessionBind()), 'forwarded');
});

test('a bind for a login of the client\'s own makes an unmarked connection bound, and no other frame changes an origin', () => {
  assert.equal(originAfter('unmarked', authenticationBind()), 'bound');
  assert.equal(originAfter('bound', authenticationBind()), 'bound');
  for (const origin of ['unmarked', 'bound'] as SignOrigin[]) {
    assert.equal(originAfter(origin, Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES])), origin);
    assert.equal(originAfter(origin, sessionBind({ name: 'query' })), origin);
  }
});

test('every reading the reader can give is one of the four it names', () => {
  const readings: SessionBind[] = [CAPTURED_FORWARDING_BIND, authenticationBind(), sessionBind().subarray(0, 40), Buffer.alloc(0)].map(readSessionBind);

  assert.deepEqual(readings, ['forwarding', 'authentication', 'malformed', 'not-a-bind']);
});
