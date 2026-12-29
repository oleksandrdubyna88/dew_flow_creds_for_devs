import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { once } from 'node:events';
import * as net from 'node:net';
import { after, test } from 'node:test';
import {
  ByteReader,
  SSH_AGENTC_REQUEST_IDENTITIES,
  SSH_AGENT_FAILURE,
  SSH_AGENT_SIGN_RESPONSE,
  SignPurpose,
  encodeFrame,
} from '../sshAgentProtocol';
import { AgentKey } from '../sshAgentServer';
import { userauth } from './sshUserauth';
import { signRequestFor } from './sshAgentClient';
import { harness, newKey } from './sshAgentServerRig';
import { keyMaterialLogged } from './sshAgentWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

test('an allowed signature verifies against the key the agent advertised', async () => {
  const a = newKey('prod key');
  const h = await harness([a.key]);
  const data = Buffer.from('bytes a client wants signed');
  try {
    const reply = new ByteReader(await h.request(signRequestFor(a.key.identity.publicBlob, data)));
    assert.equal(reply.readByte(), SSH_AGENT_SIGN_RESPONSE);
    const blob = new ByteReader(reply.readString() as Buffer);
    assert.equal(blob.readString()?.toString('utf8'), 'ssh-ed25519');
    assert.equal(crypto.verify(null, data, a.publicKey, blob.readString() as Buffer), true);
    assert.match(h.logs.join('\n'), /SIGNED with "prod key"/);
  } finally {
    h.dispose();
  }
});

test('a refused signature answers FAILURE and is written down — this is the whole feature', async () => {
  const a = newKey('prod key');
  const h = await harness([a.key], () => Promise.resolve(false));
  try {
    const reply = new ByteReader(
      await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('data'))),
    );
    assert.equal(reply.readByte(), SSH_AGENT_FAILURE);
    assert.match(h.logs.join('\n'), /REFUSED a signature with "prod key"/);
  } finally {
    h.dispose();
  }
});

test('EVERY signature is confirmed — a second request asks again', async () => {
  // The property that separates this from `ssh-add`: consent is per use, not per session, so
  // an allow cannot be cached anywhere.
  const a = newKey('prod key');
  let asked = 0;
  const h = await harness([a.key], () => {
    asked += 1;
    return Promise.resolve(true);
  });
  try {
    await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('one')));
    await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('two')));
    assert.equal(asked, 2);
  } finally {
    h.dispose();
  }
});

test('a login that names key A, sent as a sign request for key B, is not a login', async () => {
  // Both keys are really held. The bytes say "log in with A"; the request asks B to sign them.
  // Reading that as a login would put a login's name on a signature nobody logged in with.
  const a = newKey('key A');
  const b = newKey('key B');
  let seen: SignPurpose | undefined;
  const h = await harness([a.key, b.key], (_key, purpose) => {
    seen = purpose;
    return Promise.resolve(true);
  });
  try {
    const data = userauth({ blob: a.key.identity.publicBlob });
    await h.request(signRequestFor(b.key.identity.publicBlob, data));

    assert.deepEqual(seen, { kind: 'unknown' });
  } finally {
    h.dispose();
  }
});

/** A confirm the test answers by hand: `asked` settles when the prompt is open, `answer` is the human's click. */
function heldPrompt(): {
  confirm: (key: AgentKey, purpose: SignPurpose) => Promise<boolean>;
  asked: Promise<void>;
  answer: (allow: boolean) => void;
} {
  let answer: (allow: boolean) => void = () => undefined;
  let opened: () => void = () => undefined;
  const asked = new Promise<void>((resolve) => {
    opened = resolve;
  });
  const click = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  return {
    asked,
    answer: (allow) => answer(allow),
    confirm: () => {
      opened();
      return click;
    },
  };
}

/** The same key as `served`, signing through it — and counting, so a test can say it never signed. */
function countingCopy(served: AgentKey): { key: AgentKey; signed: () => number } {
  let signed = 0;
  return {
    signed: () => signed,
    key: {
      ...served,
      sign: (data, flags) => {
        signed += 1;
        return served.sign(data, flags);
      },
    },
  };
}

test('a key removed while its prompt is open does not sign, whatever the answer', async () => {
  // The prompt can stay open for minutes (a modal cannot be closed), and the person can remove the key
  // from the agent meanwhile. "Allow" on a prompt about a key that is gone must not sign with it.
  const a = newKey('prod key');
  const held = countingCopy(a.key);
  const keys: AgentKey[] = [held.key];
  const prompt = heldPrompt();
  const h = await harness(keys, prompt.confirm);
  try {
    const reply = h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('data')));
    await prompt.asked;
    keys.length = 0; // Remove from SSH Agent, while the prompt is still on screen
    prompt.answer(true);

    assert.equal(new ByteReader(await reply).readByte(), SSH_AGENT_FAILURE);
    assert.equal(held.signed(), 0, 'the removed key never signed');
    assert.match(h.logs.join('\n'), /REFUSED a signature with "prod key" — the key was removed or replaced while its prompt was open/);
  } finally {
    h.dispose();
  }
});

test('a key re-loaded while its prompt is open signs with neither the old nor the new material', async () => {
  // Same public bytes, a new object: the answer was given about the old one. Identity is the check —
  // bytes would pass a replacement that was loaded from a different (or revoked) source.
  const a = newKey('prod key');
  const old = countingCopy(a.key);
  const reloaded = countingCopy(a.key);
  const keys: AgentKey[] = [old.key];
  const prompt = heldPrompt();
  const h = await harness(keys, prompt.confirm);
  try {
    const reply = h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('data')));
    await prompt.asked;
    keys.splice(0, 1, reloaded.key); // the key was loaded again under the same entity
    prompt.answer(true);

    assert.equal(new ByteReader(await reply).readByte(), SSH_AGENT_FAILURE);
    assert.equal(old.signed() + reloaded.signed(), 0, 'neither object signed');
    assert.match(h.logs.join('\n'), /REFUSED a signature with "prod key" — the key was removed or replaced while its prompt was open/);
  } finally {
    h.dispose();
  }
});

test('V1 the gate is asked once more in the step of the signature: its "no" answers FAILURE and nothing is signed (#270)', async () => {
  // A window covered the request, and the vault was locked — in this VS Code window or another — before the signature
  // was made. `confirm` already said yes; the last word is asked after it and after the key check, about the APPROVAL
  // `confirm` gave — the very object, so the gate knows the request without comparing bytes.
  const a = newKey('prod key');
  const counted = countingCopy(a.key);
  const order: string[] = [];
  const approval = { of: 'this one request' };
  const h = await harness(
    [counted.key],
    () => {
      order.push('confirm');
      return Promise.resolve(approval);
    },
    undefined,
    (key, asked) => {
      order.push(`stillAllowed:${key.name}:${asked === approval}`);
      return false;
    },
  );
  try {
    const reply = await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('bytes a covered request wants signed')));

    assert.equal(new ByteReader(reply).readByte(), SSH_AGENT_FAILURE);
    assert.equal(counted.signed(), 0, 'the key signed');
    assert.deepEqual(order, ['confirm', 'stillAllowed:prod key:true'], 'asked once, after the answer, about this request\'s own approval');
    assert.match(h.logs.join('\n'), /REFUSED a signature with "prod key" — the vault was locked before the signature was made/);
  } finally {
    h.dispose();
  }
});

test('V1c a gate\'s answer that is not an approval — `true`, a number, a string, `null`, `false` — signs nothing', async () => {
  // The gate's yes is an OBJECT, handed back at the last check. A gate that answers anything else has no request the
  // last check could know again, so the server refuses instead of signing what it could not ask about.
  const a = newKey('prod key');
  const counted = countingCopy(a.key);
  const answers: unknown[] = [1, 'yes', null, false, undefined];
  const h = await harness([counted.key], () => Promise.resolve(answers.shift()));
  try {
    for (let i = 0; i < 5; i += 1) {
      const reply = await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from(`request ${i}`)));
      assert.equal(new ByteReader(reply).readByte(), SSH_AGENT_FAILURE);
    }
    assert.equal(counted.signed(), 0, 'the key signed');
  } finally {
    h.dispose();
  }
});

test('V2 nothing of this process runs between the last check and the signature: no promise job, no tick', async () => {
  // What the last check promises rests on it: a lock THIS window hears after the check cannot be acted on before the
  // signature — and an `await` put between the two would make a gap in which this window's own lock is missed.
  const a = newKey('prod key');
  const order: string[] = [];
  const key: AgentKey = {
    ...a.key,
    sign: (data, flags) => {
      order.push('sign');
      return a.key.sign(data, flags);
    },
  };
  const h = await harness([key], undefined, undefined, () => {
    queueMicrotask(() => order.push('a promise job'));
    process.nextTick(() => order.push('a tick'));
    order.push('the last check');
    return true;
  });
  try {
    const reply = await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('data')));

    assert.equal(new ByteReader(reply).readByte(), SSH_AGENT_SIGN_RESPONSE);
    assert.deepEqual(order.slice(0, 2), ['the last check', 'sign'], 'something ran between the last check and the signature');
    assert.equal(order.length, 4, JSON.stringify(order));
  } finally {
    h.dispose();
  }
});

test("S2 a closed client connection aborts its request's signal", async () => {
  // A program that gave up (ssh killed, the terminal closed) must not keep a prompt queued or be shown one.
  const a = newKey('prod key');
  let captured: AbortSignal | undefined;
  let arrived: () => void = () => undefined;
  const asked = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const h = await harness([a.key], (_key, _purpose, signal) => {
    captured = signal;
    arrived();
    return new Promise<boolean>(() => undefined);
  });
  try {
    const socket = net.createConnection(h.server.socketPath);
    socket.on('error', () => undefined);
    socket.on('connect', () => socket.write(encodeFrame(signRequestFor(a.key.identity.publicBlob, Buffer.from('data')))));
    await asked;
    socket.destroy();

    const signal = captured as AbortSignal;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const verdict = await Promise.race([
      once(signal, 'abort').then(() => 'aborted'),
      new Promise<string>((resolve) => {
        giveUp = setTimeout(() => resolve('not aborted within 2 s'), 2_000);
      }),
    ]);
    clearTimeout(giveUp);
    assert.equal(verdict, 'aborted');
    assert.equal(signal.aborted, true);
  } finally {
    h.dispose();
  }
});





test('dispose stops the agent answering at all', async () => {
  const a = newKey('prod key');
  const h = await harness([a.key]);
  assert.equal(h.server.listening, true);
  h.dispose();
  assert.equal(h.server.listening, false);

  await assert.rejects(h.request(Buffer.from([SSH_AGENTC_REQUEST_IDENTITIES])));
});

test('the server hands the request\'s flags to the gate (#197 E3.3 S1)', async () => {
  // The flags decide which digest an RSA key signs with, so the gate cannot tell a SHA-1 login from a SHA-2 one
  // without them. They are the last four bytes of the sign request; a constant here would hide that.
  const a = newKey('prod key');
  const seen: number[] = [];
  const h = await harness([a.key], (_key, _purpose, _signal, flags) => {
    seen.push(flags);
    return Promise.resolve(true);
  });
  try {
    await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('data one'), 2));
    await h.request(signRequestFor(a.key.identity.publicBlob, Buffer.from('data two'), 6));
    assert.deepEqual(seen, [2, 6], 'the gate saw the flags of each request');
  } finally {
    h.dispose();
  }
});

test('nothing this suite logged carries key material', () => {
  // The last test of the file: every harness's log, against every key the file generated.
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
