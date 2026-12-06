import assert from 'node:assert/strict';
import { once } from 'node:events';
import * as net from 'node:net';
import { test } from 'node:test';
import {
  ByteReader,
  MAX_FRAME_BYTES,
  SSH_AGENTC_REQUEST_IDENTITIES,
  SSH_AGENT_FAILURE,
  SSH_AGENT_IDENTITIES_ANSWER,
  SSH_AGENT_SIGN_RESPONSE,
  SignOrigin,
  encodeFrame,
} from '../sshAgentProtocol';
import { askOnOneSocket, signRequestFor } from './sshAgentClient';
import { Confirm, Harness, harness, newKey } from './sshAgentServerRig';
import { keyMaterialLogged } from './sshAgentWorld';
import { CAPTURED_FORWARDING_BIND, authenticationBind, sessionBind } from './sshSessionBind';
import { userauth } from './sshUserauth';

/**
 * Where a signing request came from, as the real server tells its gate (#271): a connection on which the client sent
 * a forwarding bind is `forwarded` from that frame on, and the gate hears it with every request of that connection.
 *
 * <p>Driven over a real socket with hand-built frames and one frame a real `ssh -A` sent. What the gate DOES with an
 * origin is `sshAgentManagerForwarded.test.ts`; what a real `ssh` sends is the integration test's section 12.</p>
 *
 * <p>What this does NOT prove: that any client sends the bind. A request with no bind is `unmarked`, and these tests
 * say so — the mark is the client's cooperation, not something this server can demand.</p>
 */

const MARKED = /marked as forwarded/;
const UNREADABLE = /a bind that could not be read/;

/** A gate that allows everything and remembers the origin of every request it was asked about, in order. */
function recorder(): { confirm: Confirm; origins: SignOrigin[] } {
  const origins: SignOrigin[] = [];
  return {
    origins,
    confirm: (_key, _purpose, _signal, _flags, origin) => {
      origins.push(origin);
      return Promise.resolve(true);
    },
  };
}

interface Rig {
  h: Harness;
  origins: SignOrigin[];
  /** A login's sign request for the served key. */
  login: Buffer;
  /** The first byte of every reply to `payloads`, sent on one connection. */
  replyTypes(payloads: Buffer[], oneWrite?: boolean): Promise<(number | undefined)[]>;
}

async function rig(beforeLog?: (message: string) => void): Promise<Rig> {
  const a = newKey('prod key');
  const gate = recorder();
  const h = await harness([a.key], gate.confirm, beforeLog);
  const blob = a.key.identity.publicBlob;
  return {
    h,
    origins: gate.origins,
    login: signRequestFor(blob, userauth({ blob })),
    replyTypes: async (payloads, oneWrite) => (await askOnOneSocket(h.server.socketPath, payloads, oneWrite)).map((reply) => new ByteReader(reply).readByte()),
  };
}

test('a request on a connection with no bind is unmarked', async () => {
  const r = await rig();
  try {
    assert.deepEqual(await r.replyTypes([r.login]), [SSH_AGENT_SIGN_RESPONSE]);

    assert.deepEqual(r.origins, ['unmarked']);
    assert.equal(r.h.logs.some((line) => MARKED.test(line)), false, 'nothing is said about a mark that was never made');
  } finally {
    r.h.dispose();
  }
});

test('a request behind the forwarding bind a real ssh -A sent is forwarded', async () => {
  const r = await rig();
  try {
    assert.deepEqual(await r.replyTypes([CAPTURED_FORWARDING_BIND, r.login]), [SSH_AGENT_FAILURE, SSH_AGENT_SIGN_RESPONSE]);

    assert.deepEqual(r.origins, ['forwarded']);
  } finally {
    r.h.dispose();
  }
});

test('a request behind a bind for a login of the client\'s own is bound, not forwarded', async () => {
  const r = await rig();
  try {
    await r.replyTypes([authenticationBind(), r.login]);

    assert.deepEqual(r.origins, ['bound']);
    assert.equal(r.h.logs.some((line) => MARKED.test(line)), false);
  } finally {
    r.h.dispose();
  }
});

test('a forwarded connection stays forwarded when the remote ssh adds its own bind — what a real forwarded login sends', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind(), authenticationBind(), Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES]), r.login, r.login]);

    assert.deepEqual(r.origins, ['forwarded', 'forwarded'], 'every request of the connection, not only the first');
  } finally {
    r.h.dispose();
  }
});

test('a bind that cannot be read makes the connection unreadable — not "forwarded" — and the log says it could not be read', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind().subarray(0, 40), r.login, authenticationBind(), r.login]);

    assert.deepEqual(r.origins, ['unreadable', 'unreadable'], 'and a readable bind for a login of its own does not make it readable again');
    assert.equal(r.h.logs.filter((line) => UNREADABLE.test(line)).length, 1, r.h.logs.join('\n'));
    assert.equal(r.h.logs.filter((line) => MARKED.test(line)).length, 0, 'the log does not say the client marked it as forwarded');
  } finally {
    r.h.dispose();
  }
});

test('an unreadable connection that then sends a forwarding bind is forwarded, and the log says both, once each', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind().subarray(0, 40), r.login, sessionBind(), r.login, sessionBind().subarray(0, 40), r.login]);

    assert.deepEqual(r.origins, ['unreadable', 'forwarded', 'forwarded']);
    assert.deepEqual([r.h.logs.filter((line) => UNREADABLE.test(line)).length, r.h.logs.filter((line) => MARKED.test(line)).length], [1, 1], r.h.logs.join('\n'));
  } finally {
    r.h.dispose();
  }
});

test('the mark is the connection\'s own: another connection of the same agent is not forwarded by it', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind(), r.login]);
    await r.replyTypes([r.login]);
    await r.replyTypes([sessionBind(), r.login]);

    assert.deepEqual(r.origins, ['forwarded', 'unmarked', 'forwarded']);
  } finally {
    r.h.dispose();
  }
});

test('a bind and the request behind it in ONE chunk: the request is already forwarded', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind(), r.login], true);

    assert.deepEqual(r.origins, ['forwarded']);
  } finally {
    r.h.dispose();
  }
});

test('a request is given the origin of the moment it arrived: one that came before the bind keeps its own', async () => {
  const r = await rig();
  try {
    await r.replyTypes([r.login, sessionBind(), r.login], true);

    assert.deepEqual(r.origins, ['unmarked', 'forwarded']);
  } finally {
    r.h.dispose();
  }
});

test('a bind is answered FAILURE like every extension, in its place among the replies', async () => {
  const r = await rig();
  try {
    const types = await r.replyTypes([Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES]), sessionBind(), authenticationBind(), r.login]);

    assert.deepEqual(types, [SSH_AGENT_IDENTITIES_ANSWER, SSH_AGENT_FAILURE, SSH_AGENT_FAILURE, SSH_AGENT_SIGN_RESPONSE]);
  } finally {
    r.h.dispose();
  }
});

test('the log says once per connection that it was marked as forwarded', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind(), sessionBind(), r.login]);
    assert.equal(r.h.logs.filter((line) => MARKED.test(line)).length, 1, `one connection, one line:\n${r.h.logs.join('\n')}`);

    await r.replyTypes([sessionBind()]);
    assert.equal(r.h.logs.filter((line) => MARKED.test(line)).length, 2, 'a second connection says it again');
  } finally {
    r.h.dispose();
  }
});

test('the mark does not wait for the log: a log sink that throws on the mark line cannot make the request unmarked', async () => {
  const r = await rig((message) => {
    if (MARKED.test(message)) {
      throw new Error('the sink broke');
    }
  });
  try {
    const types = await r.replyTypes([sessionBind(), r.login], true);

    assert.deepEqual(r.origins, ['forwarded']);
    assert.deepEqual(types, [SSH_AGENT_FAILURE, SSH_AGENT_SIGN_RESPONSE], 'and the connection is still answered, in order');
    assert.match(r.h.logs.join('\n'), /the agent could not answer a request: the sink broke/, 'the broken sink is itself written down');
  } finally {
    r.h.dispose();
  }
});

test('a bind announced larger than a frame may be closes the connection: the request behind it is never asked', async () => {
  const r = await rig();
  const socket = net.createConnection(r.h.server.socketPath);
  try {
    socket.on('error', () => undefined);
    await once(socket, 'connect');
    const announced = Buffer.alloc(4);
    announced.writeUInt32BE(MAX_FRAME_BYTES + 1, 0);
    const closed = once(socket, 'close');
    socket.write(Buffer.concat([announced, sessionBind(), encodeFrame(r.login)]));

    await Promise.race([closed, new Promise((_resolve, reject) => setTimeout(() => reject(new Error('the server did not hang up within two seconds')), 2_000).unref())]);
    assert.deepEqual(r.origins, [], 'no request of that connection reached the gate');
    assert.equal(r.h.logs.filter((line) => /refused an oversize agent frame/.test(line)).length, 1, r.h.logs.join('\n'));
  } finally {
    socket.destroy();
    r.h.dispose();
  }
});

test('nothing this suite logged carries key material', () => {
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
