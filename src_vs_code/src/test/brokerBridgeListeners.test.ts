import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import * as net from 'node:net';
import { test } from 'node:test';
import { BridgeContext } from '../bridgeContext';
import { BridgeListener, BridgeListeners } from '../brokerBridgeListeners';
import { BRIDGE_NO_KEY, BRIDGE_WRONG_KEY, doorsFor } from '../brokerOrigin';
import { startLoopbackServer } from '../loopbackServer';
import { CONTEXT, OTHER, Reply, code, keyed, message, pause, raw, refuses } from './bridgeDoorHarness';

/**
 * The third door over real HTTP, and the listener that owns it (E1.2, D1, D4-D8, D10, D12, D13 and D16).
 *
 * <p>`Spied` puts a spy where the router would be, so a test can say what reached it and with which context.
 * What the real router does behind the door is in `brokerBridgeRealDoor.test.ts`.</p>
 */

/** The router replaced by a spy, behind the real doors. */
class Spied {
  readonly seen: { url: string; headers: http.IncomingHttpHeaders; bridge: BridgeContext | undefined }[] = [];
  readonly notes: string[] = [];
  mainPort = 0;
  readonly doors = doorsFor(
    (req, res, bridge) => {
      this.seen.push({ url: req.url ?? '', headers: req.headers, bridge });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    },
    () => this.mainPort,
    (res, status, body) => {
      const payload = JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
      res.end(payload);
    },
    (note) => void this.notes.push(note),
  );
  readonly listeners = new BridgeListeners((port, key, context) => this.doors.forBridge(port, key, context));
}

/** One cell of the door table checked; 1 when it was admitted, else 0. */
function checkCell(reply: Reply, expected: string, label: string): number {
  if (expected === 'ok') {
    assert.equal(reply.status, 200, label);
    return 1;
  }
  assert.equal(reply.status, 403, label);
  assert.equal(code(reply), 'forbidden', label);
  assert.equal(reply.connection, 'close', label);
  assert.equal(message(reply), { NK: BRIDGE_NO_KEY, WK: BRIDGE_WRONG_KEY, R: REFUSED }[expected as 'NK' | 'WK' | 'R'], label);
  return 0;
}

/** The browser/Host refusal, as the main doors say it — recorded here so a drift in it is seen. */
const REFUSED =
  'This is a local agent broker, not a web service. Requests that look like they came from a browser are refused: it answers command-line tools on this machine only.';

/** The headers of one table cell: `Host`, any browser marks, and the key if one is given. */
function cellHeaders(host: string, extra: http.OutgoingHttpHeaders, given: string | undefined): http.OutgoingHttpHeaders {
  return given === undefined ? { Host: host, ...extra } : { Host: host, ...extra, 'X-Creds-Bridge': given };
}

test('D1 over HTTP: the door table reaches the router only for the two admitted cells, and answers the rest as fixed sentences', async () => {
  const s = new Spied();
  const l = await s.listeners.open(CONTEXT);
  try {
    s.mainPort = 5000;
    const bp = l.port;
    const cells: [string, http.OutgoingHttpHeaders, string, string, string][] = [
      [`127.0.0.1:${bp}`, {}, 'NK', 'WK', 'ok'],
      [`localhost:${bp}`, {}, 'NK', 'WK', 'ok'],
      ['127.0.0.1:5000', {}, 'NK', 'WK', 'R'],
      ['localhost', {}, 'NK', 'WK', 'R'],
      ['127.0.0.1:1', {}, 'NK', 'WK', 'R'],
      [`evil.example:${bp}`, {}, 'NK', 'WK', 'R'],
      [`127.0.0.1:${bp}`, { Origin: 'http://evil.example' }, 'R', 'R', 'R'],
      [`127.0.0.1:${bp}`, { 'Sec-Fetch-Site': 'cross-site' }, 'R', 'R', 'R'],
    ];
    let admitted = 0;
    for (const [host, extra, none, wrong, right] of cells) {
      for (const [given, expected] of [[undefined, none], ['not-the-key', wrong], [l.key, right]] as const) {
        const reply = await raw(bp, '/v1/health', cellHeaders(host, extra, given));
        admitted += checkCell(reply, expected, `${host} ${JSON.stringify(extra)} key ${String(given === l.key ? 'right' : given)}`);
      }
    }
    assert.equal(s.seen.length, admitted, 'the router saw exactly the admitted requests and no others');
    assert.equal(admitted, 2);
  } finally {
    s.listeners.closeAll();
  }
});

test('D4: a key is per listener — A on B is a wrong key; a re-open of one id gets a new port and a new key', async () => {
  const s = new Spied();
  try {
    const a = await s.listeners.open(CONTEXT);
    const b = await s.listeners.open(OTHER);
    assert.notEqual(a.key, b.key);
    assert.notEqual(a.port, b.port);
    assert.match(a.key, /^[A-Za-z0-9_-]{43}$/, '32 bytes, base64url');

    const crossed = await raw(b.port, '/v1/health', { Host: `127.0.0.1:${b.port}`, 'X-Creds-Bridge': a.key });
    assert.equal(message(crossed), BRIDGE_WRONG_KEY);
    assert.equal((await raw(a.port, '/v1/health', keyed(a))).status, 200);

    const again = await s.listeners.open(CONTEXT);
    assert.notEqual(again.port, a.port, 'a new port');
    assert.notEqual(again.key, a.key, 'a new key');
    assert.ok(await refuses(a.port), 'the old port is closed');
    const stale = await raw(again.port, '/v1/health', { Host: `127.0.0.1:${again.port}`, 'X-Creds-Bridge': a.key });
    assert.equal(message(stale), BRIDGE_WRONG_KEY, 'and the old key opens nothing');
    assert.equal((await raw(b.port, '/v1/health', keyed(b))).status, 200, 'the other bridge is untouched');
  } finally {
    s.listeners.closeAll();
  }
});

/**
 * A socket that has been answered once and is part-way into its next request: `server.close()` alone
 * leaves it open (measured on this runtime), `closeAllConnections()` ends it. `ended` resolves true when
 * the socket reports its close, false after two seconds.
 */
async function heldOpen(l: BridgeListener): Promise<{ held: net.Socket; ended: Promise<boolean> }> {
  const held = net.connect(l.port, '127.0.0.1');
  const ended = new Promise<boolean>((resolve) => {
    held.on('close', () => resolve(true));
    held.on('error', () => undefined);
    held.resume(); // unread data would keep the socket from ever reporting its end
    setTimeout(() => resolve(false), 2_000).unref();
  });
  await new Promise((resolve) => held.write(`GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1:${l.port}\r\nX-Creds-Bridge: ${l.key}\r\n\r\n`, resolve));
  await new Promise((resolve) => setTimeout(resolve, 100));
  held.write(`GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1:${l.port}\r\nX-Part`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { held, ended };
}

test('D5: the key dies with the listener — new connections are refused, and a held-open connection is cut', async () => {
  const s = new Spied();
  const l = await s.listeners.open(CONTEXT);
  const agent = new http.Agent({ keepAlive: true });
  const { held, ended } = await heldOpen(l);
  try {
    assert.equal((await raw(l.port, '/v1/health', keyed(l), { agent })).status, 200, 'served while open, on a kept-alive agent');
    const closing = l.close();
    assert.equal(await ended, true, 'the held connection was cut by close()');
    await closing;
    assert.ok(await refuses(l.port), 'a new connection is refused');
    await assert.rejects(raw(l.port, '/v1/health', keyed(l), { agent }), 'the kept-alive agent gets no answer');
  } finally {
    held.destroy();
    agent.destroy();
    s.listeners.closeAll();
  }
});

/** A `start` whose FIRST call waits for the test, to make two opens for one id overlap. */
function gatedStart(): { start: () => ReturnType<typeof startLoopbackServer>; release: () => void; calls: () => number } {
  let calls = 0;
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    start: () => {
      calls += 1;
      return calls === 1 ? gate.then(() => startLoopbackServer()) : startLoopbackServer();
    },
    release: () => release(),
    calls: () => calls,
  };
}

/** Every call of `start` waits for its own release, in the order the test chooses. */
function steppedStart(): { start: () => ReturnType<typeof startLoopbackServer>; release: (call: number) => void; calls: () => number } {
  const gates: (() => void)[] = [];
  return {
    start: () => {
      const gate = new Promise<void>((resolve) => gates.push(resolve));
      return gate.then(() => startLoopbackServer());
    },
    release: (call) => gates[call - 1](),
    calls: () => gates.length,
  };
}

test('D12: three overlapping opens for one id run one after another — only the third serves, the other two ports are dead', async () => {
  const s = new Spied();
  const stepped = steppedStart();
  const listeners = new BridgeListeners((port, key, context) => s.doors.forBridge(port, key, context), stepped.start);
  try {
    const first = listeners.open(CONTEXT);
    const second = listeners.open(CONTEXT);
    const third = listeners.open(CONTEXT);
    await pause(50);
    assert.equal(stepped.calls(), 1, 'only the first has started a server: the others wait their turn');
    stepped.release(1);
    await first;
    await pause(50);
    assert.equal(stepped.calls(), 2, 'the third waits for the SECOND, not only for the first');
    stepped.release(2);
    await second;
    await pause(50);
    assert.equal(stepped.calls(), 3);
    stepped.release(3);
    const [a, b, c] = await Promise.all([first, second, third]);

    assert.equal((await raw(c.port, '/v1/health', keyed(c))).status, 200, 'the third serves');
    assert.ok(await refuses(a.port), 'the first port is dead');
    assert.ok(await refuses(b.port), 'the second port is dead');
    for (const old of [a, b]) {
      assert.equal(message(await raw(c.port, '/v1/health', { Host: `127.0.0.1:${c.port}`, 'X-Creds-Bridge': old.key })), BRIDGE_WRONG_KEY);
    }
    assert.deepEqual(listeners.ports(), [c.port], 'one entry');
  } finally {
    listeners.closeAll();
  }
});

test('D13: an open whose start resolves after closeAll leaves no listening port', async () => {
  const s = new Spied();
  const gated = gatedStart();
  let bound = 0;
  const listeners = new BridgeListeners(
    (port, key, context) => s.doors.forBridge(port, key, context),
    async () => {
      const started = await gated.start();
      bound = started.port;
      return started;
    },
  );
  const pending = listeners.open(CONTEXT);
  const outcome = assert.rejects(pending, new Error('The broker is disposed; no Remote Bridge can open.'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  listeners.closeAll();
  gated.release();
  await outcome;
  assert.notEqual(bound, 0, 'the server really was bound');
  assert.ok(await refuses(bound), 'and it is not listening');
  assert.deepEqual(listeners.ports(), []);
});
