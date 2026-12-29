import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ByteReader,
  SSH_AGENTC_REQUEST_IDENTITIES,
  SignOrigin,
} from '../sshAgentProtocol';
import { askOnOneSocket, signRequestFor } from './sshAgentClient';
import { Confirm, Harness, harness, newKey } from './sshAgentServerRig';
import { authenticationBind, sessionBind } from './sshSessionBind';
import { userauth } from './sshUserauth';

/**
 * Where a signing request came from, as the real server tells its gate (#271): a connection on which the client sent
 * a forwarding bind is `forwarded` from that frame on, and the gate hears it with every request of that connection.
 *
 * <p>Driven over a real socket with hand-built frames and one frame a real `ssh -A` sent. What the gate DOES with an
 * origin is `sshAgentManagerForwarded.test.ts`; what a real `ssh` sends is the integration test's section 13.</p>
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

test('a bind and the request behind it in ONE chunk: the request is already forwarded', async () => {
  const r = await rig();
  try {
    await r.replyTypes([sessionBind(), r.login], true);

    assert.deepEqual(r.origins, ['forwarded']);
  } finally {
    r.h.dispose();
  }
});
