import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { abandonedWhenClosed } from '../requestLife';
import { cleanupScope, ownedDir, shortSocketRoot } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Whether `res` `close` with the response unfinished is a reliable "the client is gone"
 * (`PLAN_wsl_bridge_outlives_its_client.md` §5.7; the question the consultant asked of E4.S1).
 *
 * <p>Measured over BOTH transports the broker listens on — the loopback port and the second listener
 * (`brokerListeners.ts`: a unix socket, or a named pipe on Windows) — in the four shapes that matter: a
 * normal answer, keep-alive reuse, a client that destroys its connection mid-wait, and a raw half-close.
 * The first two must never fire the signal; the last two must.</p>
 */

interface Served {
  /** The signal of each request, in arrival order. */
  signals: AbortSignal[];
  /** Answer the oldest unanswered request. */
  answerNext(): void;
  connect(): http.RequestOptions;
  close(): Promise<void>;
}

let pipes = 0;

/**
 * Where a unix socket (or a named pipe on Windows) of this file lives: inside an owned folder under the SHORT socket root, so the
 * path stays under macOS's 103 bytes and the folder is claimed and removed like every other. It used to be a file named by pid
 * directly in the temp root, which nothing removed.
 */
function pipePath(): string {
  pipes += 1;
  if (process.platform === 'win32') return `\\\\.\\pipe\\creds-life-${process.pid}-${pipes}`;
  return path.join(ownedDir(scope, 'life', { parent: shortSocketRoot() }), `life-${pipes}.sock`);
}

async function serve(over: 'port' | 'pipe'): Promise<Served> {
  const signals: AbortSignal[] = [];
  const pending: http.ServerResponse[] = [];
  const server = http.createServer((req, res) => {
    signals.push(abandonedWhenClosed(res));
    req.resume();
    pending.push(res);
  });
  const where = over === 'port' ? 0 : pipePath();
  await new Promise<void>((resolve) => (over === 'port' ? server.listen(0, '127.0.0.1', resolve) : server.listen(where, resolve)));
  const address = server.address();
  return {
    signals,
    answerNext: () => pending.shift()?.end('{}'),
    connect: () =>
      over === 'port'
        ? { host: '127.0.0.1', port: (address as net.AddressInfo).port }
        : { socketPath: where as string },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function post(options: http.RequestOptions, agent?: http.Agent): { req: http.ClientRequest; done: Promise<number | 'gone'> } {
  const req = http.request({ ...options, agent, method: 'POST', path: '/', headers: { 'Content-Length': 2 } });
  const done = new Promise<number | 'gone'>((resolve) => {
    req.on('response', (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', () => resolve('gone'));
  });
  req.end('{}');
  return { req, done };
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function arrived(s: Served, count: number): Promise<void> {
  const deadline = Date.now() + 3000;
  while (s.signals.length < count) {
    assert.ok(Date.now() < deadline, `only ${s.signals.length} of ${count} requests arrived`);
    await pause(5);
  }
}

for (const over of ['port', 'pipe'] as const) {
  test(`${over}: an answered request never fires its signal`, async () => {
    const s = await serve(over);
    try {
      const call = post(s.connect());
      await arrived(s, 1);
      s.answerNext();
      assert.equal(await call.done, 200);
      await pause(50);

      assert.equal(s.signals[0].aborted, false, 'a finished response read as a client that left');
    } finally {
      await s.close();
    }
  });

  test(`${over}: a client that destroys its connection mid-wait fires the signal`, async () => {
    const s = await serve(over);
    try {
      const call = post(s.connect());
      await arrived(s, 1);
      assert.equal(s.signals[0].aborted, false);

      call.req.destroy();
      await pause(100);

      assert.equal(s.signals[0].aborted, true, 'the client left and nothing noticed');
    } finally {
      await s.close();
    }
  });
}
