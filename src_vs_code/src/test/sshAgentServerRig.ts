import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as net from 'node:net';
import * as path from 'node:path';
import { after } from 'node:test';
import { FrameReader, SignOrigin, SignPurpose, encodeFrame } from '../sshAgentProtocol';
import { AgentKey, SshAgentServer } from '../sshAgentServer';
import { parseSshPrivateKey } from '../sshKeyParse';
import { signForAgent } from '../sshAgentSign';
import { watchLogs, watchSecret } from './sshAgentWorld';
import { cleanupScope, ownedDir, shortSocketRoot } from '../../scripts/lib/leftovers.cjs';

/**
 * The real `SshAgentServer` on a real socket, with a real key, for the suites that drive it with hand-built frames
 * (`sshAgentServer.test.ts`, and `sshAgentServerOrigin.test.ts` since #271) — the closest a unit test gets to what
 * `ssh` does, without needing `ssh` on the machine running the suite. Moved out of the first when it reached its size
 * limit (#270) and the second needed the same key and the same server (#271): one harness, so the two cannot drift
 * into two ideas of the agent. Not named `*.test.ts`: the runner never treats it as a suite.
 */

/** Every folder this rig makes is owned and claimed, and removed when the importing file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

export function newKey(name: string): { key: AgentKey; publicKey: crypto.KeyObject } {
  const pem = watchSecret(
    crypto
      .generateKeyPairSync('ed25519', {
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      })
      .privateKey.toString(),
  );
  const parsed = parseSshPrivateKey(pem, name);
  assert.equal(parsed.ok, true);
  const inner = (parsed as { ok: true; key: { publicBlob: Buffer; fingerprint: string; key: crypto.KeyObject } }).key;
  return {
    publicKey: crypto.createPublicKey(inner.key),
    key: {
      entityId: `e-${name}`,
      name,
      fingerprint: inner.fingerprint,
      identity: { publicBlob: inner.publicBlob, comment: name },
      sign: (data, flags) => signForAgent(inner as never, data, flags),
    },
  };
}

export interface Harness {
  server: SshAgentServer;
  request(payload: Buffer): Promise<Buffer>;
  logs: string[];
  dispose(): void;
}

/** A gate's answer as these tests give it: `true` is a yes with an approval of no interest; anything else is handed to the server as it is. */
function answerOf(answer: unknown): object | undefined {
  return answer === true ? {} : (answer as object | undefined);
}

/**
 * What a test's gate is handed: the server's `confirm` without the signed bytes. `origin` is last (#271). Its answer is
 * `unknown` because the server must refuse whatever is not an approval object (#270), and a test hands it such things.
 */
export type Confirm = (key: AgentKey, purpose: SignPurpose, signal: AbortSignal, flags: number, origin: SignOrigin) => Promise<unknown>;

export async function harness(
  keys: AgentKey[],
  confirm: Confirm = () => Promise.resolve(true),
  /** Runs before a line is kept — a sink that throws is how a test reaches the code around `log`. */
  beforeLog: (message: string) => void = () => undefined,
  /** The gate's last word, asked in the same step as the signature (#270); left out, the server has none to ask. */
  stillAllowed?: (key: AgentKey, approval: object) => boolean,
): Promise<Harness> {
  const dir = ownedDir(scope, 'agent', { parent: shortSocketRoot() });
  const socketPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\creds-agent-test-${process.pid}-${Math.floor(process.hrtime()[1])}`
      : path.join(dir, 'agent.sock');
  const logs = watchLogs([]);
  const server = new SshAgentServer({
    socketPath,
    keys: () => keys,
    confirm: async (key, purpose, _data, signal, flags, origin) => answerOf(await confirm(key, purpose, signal, flags, origin)),
    stillAllowed,
    log: (message) => {
      beforeLog(message);
      logs.push(message);
    },
  });
  await server.listen();

  const request = (payload: Buffer): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const socket = net.createConnection(socketPath);
      const reader = new FrameReader();
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error('the agent did not answer'));
      }, 5_000);
      socket.on('connect', () => socket.write(encodeFrame(payload)));
      socket.on('data', (chunk: Buffer) => {
        const frames = reader.push(chunk);
        if (frames.length > 0) {
          clearTimeout(timer);
          socket.end();
          resolve(frames[0]);
        }
      });
      socket.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });

  return {
    server,
    request,
    logs,
    dispose: () => {
      server.dispose();
    },
  };
}
