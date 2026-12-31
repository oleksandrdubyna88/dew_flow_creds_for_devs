import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import * as net from 'node:net';
import type { Duplex } from 'node:stream';
import * as tls from 'node:tls';
import { Binary, type Document, deserialize, serialize } from 'bson';
import type { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import type { MadeCertificate } from './dbCertWorld';

/** A MongoDB of the tests: it speaks the protocol and checks the login, and it can lie at one place of it (issue #519, step 2). */

export const PASSWORD = 'pw-of-the-entry';

export interface MongoServer {
  /** The certificate it shows; without one it hangs up on TLS, as a MongoDB with TLS off does. */
  shows?: MadeCertificate;
  rounds: number;
  /** Proves the login with another password than the entry's. */
  liesAboutProof: boolean;
  /** Ends the connection in place of an answer to a command. */
  hangsUp: boolean;
  /** Never answers `killCursors`. */
  keepsCursors: boolean;
  /** The bytes it answers a command with, in place of the reply. */
  raw?: (id: number) => Buffer;
  reply: Document;
  /** The first word of every command it got, in order, and all bytes that came in plain text. */
  readonly asked: string[];
  readonly plain: Buffer[];
  readonly port: number;
}

const BEFORE_BODY = 21;

export function framed(id: number, body: Buffer, says = body.length): Buffer {
  const head = Buffer.alloc(BEFORE_BODY);
  head.writeInt32LE(BEFORE_BODY + says, 0);
  head.writeInt32LE(id, 8);
  head.writeInt32LE(2013, 12);
  return Buffer.concat([head, body]);
}

const hmac = (key: Buffer, text: string): Buffer => createHmac('sha256', key).update(text).digest();
const payload = (text: string): Binary => new Binary(Buffer.from(text));
const textOf = (value: unknown): string => Buffer.from((value as Binary).buffer).toString('utf8');

/** One login as the server sees it. */
class Login {
  private transcript = '';

  constructor(private readonly server: MongoServer) {}

  start(first: string): Document {
    const bare = first.slice('n,,'.length);
    const nonce = `${/r=(.*)$/.exec(bare)?.[1]}${randomBytes(6).toString('hex')}`;
    const answer = `r=${nonce},s=${Buffer.from('salt-of-the-server').toString('base64')},i=${this.server.rounds}`;
    this.transcript = `${bare},${answer},c=biws,r=${nonce}`;
    return { ok: 1, conversationId: 1, done: false, payload: payload(answer) };
  }

  finish(last: string): Document {
    const salted = pbkdf2Sync(PASSWORD, 'salt-of-the-server', this.server.rounds, 32, 'sha256');
    const clientKey = hmac(salted, 'Client Key');
    const signature = hmac(createHash('sha256').update(clientKey).digest(), this.transcript);
    const proof = Buffer.from(clientKey.map((byte, at) => byte ^ signature[at])).toString('base64');
    if (!last.endsWith(`,p=${proof}`)) {
      return { ok: 0, errmsg: 'Authentication failed.', codeName: 'AuthenticationFailed' };
    }
    const key = this.server.liesAboutProof ? Buffer.alloc(32) : hmac(salted, 'Server Key');
    return { ok: 1, conversationId: 1, done: true, payload: payload(`v=${hmac(key, this.transcript).toString('base64')}`) };
  }
}

function answerTo(login: Login, command: Document): Document | undefined {
  const answers: Record<string, () => Document> = {
    hello: () => ({ ok: 1, maxWireVersion: 21 }),
    saslStart: () => login.start(textOf(command.payload)),
    saslContinue: () => login.finish(textOf(command.payload)),
    killCursors: () => ({ ok: 1 }),
  };
  return answers[Object.keys(command)[0]]?.();
}

const isWhole = (held: Buffer): boolean => held.length >= 4 && held.length >= held.readInt32LE(0);
const ownAnswer = (server: MongoServer, id: number): Buffer => server.raw?.(id) ?? framed(id, Buffer.from(serialize(server.reply)));

function send(server: MongoServer, stream: Duplex, command: Document, bytes: Buffer): void {
  if (!('killCursors' in command && server.keepsCursors)) {
    stream.write(bytes);
  }
}

function serve(server: MongoServer, stream: Duplex): void {
  const login = new Login(server);
  let held = Buffer.alloc(0);
  stream.on('error', () => undefined);
  stream.on('data', (chunk: Buffer) => {
    held = Buffer.concat([held, chunk]);
    while (isWhole(held)) {
      const [size, id] = [held.readInt32LE(0), held.readInt32LE(4)];
      const command = deserialize(held.subarray(BEFORE_BODY, size));
      held = held.subarray(size);
      server.asked.push(Object.keys(command)[0]);
      const known = answerTo(login, command);
      if (known !== undefined) {
        send(server, stream, command, framed(id, Buffer.from(serialize(known))));
      } else if (server.hangsUp) {
        stream.end();
      } else {
        stream.write(ownAnswer(server, id));
      }
    }
  });
}

const TLS_HANDSHAKE = 0x16;

/** Starts one; the scope closes it. */
export async function mongoServer(scope: ReturnType<typeof cleanupScope>, shows?: MadeCertificate): Promise<MongoServer> {
  const listener = net.createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', (first: Buffer) => {
      if (first[0] !== TLS_HANDSHAKE) {
        server.plain.push(first);
        socket.on('data', (chunk: Buffer) => server.plain.push(chunk));
        serve(server, socket);
        socket.emit('data', first);
      } else if (server.shows === undefined) {
        socket.destroy();
      } else {
        socket.pause();
        socket.unshift(first);
        serve(server, new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext(server.shows) }));
      }
    });
  });
  scope.after(() => listener.close());
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const server: MongoServer = { shows, rounds: 15_000, liesAboutProof: false, hangsUp: false, keepsCursors: false, reply: { ok: 1 }, asked: [], plain: [], port: (listener.address() as net.AddressInfo).port };
  return server;
}
