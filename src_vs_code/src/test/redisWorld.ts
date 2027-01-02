import { EventEmitter, once } from 'node:events';
import * as net from 'node:net';
import type { Duplex } from 'node:stream';
import * as tls from 'node:tls';
import type { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import type { MadeCertificate } from './dbCertWorld';

/** A Redis of the tests: it speaks RESP2 and checks the login, and it can lie at one place of it (issue #519, step 2). */

export const PASSWORD = 'pw-of-the-entry';

export interface RedisServer {
  /** The certificate it shows; without one it stays silent on TLS, as a Redis with TLS off does. */
  shows?: MadeCertificate;
  /** How long it waits before it answers TLS. */
  slowTlsMs: number;
  /** Leaves a question in plain text without an answer, although it has TLS. */
  mutePlain: boolean;
  /** What it says before the login, in place of asking for one. */
  greets?: string;
  /** Does not know `AUTH`, and says so with its arguments, as Redis does for a command it does not know. */
  repeatsLogin: boolean;
  /** What it answers any command but the login with. */
  raw: Buffer | string;
  /** Ends the connection in place of that. */
  hangsUp: boolean;
  /** Resolves at the next greeting of TLS that it leaves without an answer. */
  greeted(): Promise<void>;
  /** Every command it got, in order, and all bytes that came in plain text. */
  readonly asked: string[][];
  readonly plain: Buffer[];
  readonly port: number;
}

/** The commands in `held`, each an array of bulk strings, and the bytes after the last whole one. */
function commandsIn(held: string, commands: string[][] = []): { readonly commands: string[][]; readonly rest: string } {
  const [head, ...lines] = held.split('\r\n');
  const needed = Number(head.slice(1)) * 2;
  if (held === '' || lines.length <= needed) {
    return { commands, rest: held };
  }
  return commandsIn(lines.slice(needed).join('\r\n'), [...commands, lines.slice(0, needed).filter((_line, at) => at % 2 === 1)]);
}

function serve(server: RedisServer, stream: Duplex): void {
  let held = '';
  let isIn = false;
  const logIn = (words: readonly string[]): string => {
    if (server.repeatsLogin) {
      return `-ERR unknown command 'AUTH', with args beginning with: '${words.join("' '")}' \r\n`;
    }
    isIn = words.at(-1) === PASSWORD;
    return isIn ? '+OK\r\n' : '-WRONGPASS invalid username-password pair or user is disabled.\r\n';
  };
  const inside = (name: string): Buffer | string => (name === 'SELECT' ? '+OK\r\n' : server.raw);
  const answerTo = ([name, ...args]: string[]): Buffer | string => {
    if (name === 'AUTH') {
      return logIn(args);
    }
    return isIn ? inside(name) : (server.greets ?? '-NOAUTH Authentication required.\r\n');
  };
  stream.on('error', () => undefined);
  stream.on('data', (chunk: Buffer) => {
    const { commands, rest } = commandsIn(held + chunk.toString('latin1'));
    held = rest;
    for (const command of commands) {
      server.asked.push(command);
      if (server.hangsUp && isIn) {
        stream.end();
      } else {
        stream.write(answerTo(command));
      }
    }
  });
}

const TLS_HANDSHAKE = 0x16;
const silent = new EventEmitter();

function overTls(server: RedisServer, socket: net.Socket, first: Buffer): void {
  const { shows } = server;
  if (server.greets !== undefined) {
    socket.destroy(); // something else than a Redis does not wait on TLS
    return;
  }
  if (shows === undefined) {
    silent.emit(String(server.port));
    return; // it waits for the end of a line that never comes
  }
  socket.pause();
  setTimeout(() => {
    socket.unshift(first);
    serve(server, new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext(shows) }));
  }, server.slowTlsMs);
}

function inPlainText(server: RedisServer, socket: net.Socket, first: Buffer): void {
  server.plain.push(first);
  if (server.shows !== undefined) {
    if (!server.mutePlain) {
      socket.destroy();
    }
    return;
  }
  socket.on('data', (chunk: Buffer) => server.plain.push(chunk));
  serve(server, socket);
  socket.emit('data', first);
}

/** Starts one; the scope closes it. */
export async function redisServer(scope: ReturnType<typeof cleanupScope>, shows?: MadeCertificate): Promise<RedisServer> {
  const listener = net.createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', (first: Buffer) => (first[0] === TLS_HANDSHAKE ? overTls : inPlainText)(server, socket, first));
  });
  scope.after(() => listener.close());
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const { port } = listener.address() as net.AddressInfo;
  const greeted = async (): Promise<void> => void (await once(silent, String(port)));
  const server: RedisServer = { shows, slowTlsMs: 0, mutePlain: false, repeatsLogin: false, raw: '+OK\r\n', hangsUp: false, greeted, asked: [], plain: [], port };
  return server;
}
