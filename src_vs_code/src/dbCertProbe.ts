import * as net from 'node:net';
import { Duplex } from 'node:stream';
import * as tls from 'node:tls';
import type { DbTlsSeen } from './bridgedDbRoad';
import type { DbType } from './types';

/**
 * Reads the certificate a database server shows, over a connection of its own, before any password is sent (issue #519, step 1).
 *
 * <p>It asks for TLS the way the database's own protocol does, finishes the handshake (so the server has proved that it holds the certificate's key),
 * and hangs up. It never sends a user name or a password. Pure: no `vscode`.</p>
 *
 * <p>Every byte before TLS is one anybody on the way could have written: each length is bounded, and bytes that came with the plain-text answer are
 * refused, never fed to TLS (the class of CVE-2021-23214). No error message repeats what the server sent.</p>
 */

export interface DbProbeOptions {
  /** The entry's host: the name a public certificate must carry. */
  readonly host: string;
  readonly timeoutMs: number;
  readonly signals: readonly AbortSignal[];
}

export type DbProbeFailure = 'closed' | 'not-the-protocol' | 'tls-failed' | 'timeout' | 'aborted';

const FAILURES: Readonly<Record<DbProbeFailure, string>> = {
  closed: 'The connection closed before the database server showed its certificate.',
  'not-the-protocol': 'The server did not answer in the protocol of this database type.',
  'tls-failed': 'The TLS handshake with the database server failed.',
  timeout: 'The database server did not show its certificate in time.',
  aborted: 'Reading the database server\'s certificate was cancelled.',
};

export class DbProbeError extends Error {
  constructor(readonly reason: DbProbeFailure) {
    super(FAILURES[reason]);
    this.name = 'DbProbeError';
  }
}

/** All a server may send before the handshake is over. Real chains take a few kilobytes. */
const MAX_RECEIVED = 256 * 1024;
const MAX_CHAIN = 10;
const nothing = (): void => undefined;

function insist(holds: boolean): void {
  if (!holds) {
    throw new DbProbeError('not-the-protocol');
  }
}

/** The stream read by count. One reader at a time. */
class Wire {
  private held: Buffer = Buffer.alloc(0);
  private received = 0;
  private broken: DbProbeError | undefined;
  private wake: () => void = nothing;

  constructor(private readonly stream: Duplex) {
    stream.on('data', (chunk: Buffer) => this.accept(chunk));
    for (const over of ['end', 'close', 'error']) {
      stream.on(over, () => this.fail('closed'));
    }
    if (stream.destroyed) {
      this.fail('closed');
    }
  }

  /** Exactly `count` bytes. */
  async take(count: number): Promise<Buffer> {
    await this.until(count);
    const taken = this.held.subarray(0, count);
    this.held = this.held.subarray(count);
    return taken;
  }

  /** What is there, at least one byte. */
  async takeSome(): Promise<Buffer> {
    await this.until(1);
    return this.take(this.held.length);
  }

  /** The server speaks only when asked, so nothing may stand behind its plain-text answer. */
  insistEmpty(): void {
    insist(this.held.length === 0);
  }

  send(bytes: Buffer, sent: (error?: Error | null) => void = nothing): void {
    this.stream.write(bytes, sent);
  }

  close(): void {
    this.fail('closed');
    this.stream.destroy();
  }

  private async until(count: number): Promise<void> {
    while (this.held.length < count) {
      if (this.broken !== undefined) {
        throw this.broken;
      }
      await new Promise<void>((resume) => { this.wake = resume; });
    }
  }

  private accept(chunk: Buffer): void {
    this.received += chunk.length;
    if (this.received > MAX_RECEIVED) {
      this.fail('not-the-protocol');
      return;
    }
    this.held = Buffer.concat([this.held, chunk]);
    this.wake();
  }

  private fail(reason: DbProbeFailure): void {
    this.broken ??= new DbProbeError(reason);
    this.wake();
  }
}

/** How TLS travels on a wire once both sides agreed to it. */
interface TlsCarrier {
  readonly maxVersion: tls.SecureVersion;
  wrap(bytes: Buffer): Buffer;
  next(wire: Wire): Promise<Buffer>;
}

const BARE: TlsCarrier = { maxVersion: 'TLSv1.3', wrap: (bytes) => bytes, next: (wire) => wire.takeSome() };

/* PostgreSQL: an SSLRequest, answered with one byte. */

const PG_SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);

async function askPostgres(wire: Wire): Promise<TlsCarrier | undefined> {
  wire.send(PG_SSL_REQUEST);
  const answer = (await wire.take(1)).toString('latin1');
  insist(answer === 'S' || answer === 'N');
  wire.insistEmpty();
  return answer === 'S' ? BARE : undefined;
}

/* MySQL and MariaDB: the server greets first; the SSLRequest is the first half of a login packet, with no name in it. */

const MYSQL_MAX_GREETING = 1024;
const MYSQL_PROTOCOL = 10;
const CLIENT_SSL = 0x0800;
/** CLIENT_PROTOCOL_41, CLIENT_SSL, CLIENT_SECURE_CONNECTION, CLIENT_PLUGIN_AUTH. */
const MYSQL_FLAGS = 0x0200 | CLIENT_SSL | 0x8000 | 0x80000;

function mysqlSslRequest(): Buffer {
  const packet = Buffer.alloc(36);
  packet.writeUIntLE(32, 0, 3);
  packet[3] = 1;
  packet.writeUInt32LE(MYSQL_FLAGS, 4);
  packet.writeUInt32LE(0x01000000, 8);
  packet[12] = 45; // utf8mb4
  return packet;
}

/** The lower half of the server's capabilities: after the version's NUL, the thread id (4), the first salt (8) and a filler (1). */
function mysqlCapabilities(greeting: Buffer): number {
  insist(greeting[0] === MYSQL_PROTOCOL);
  const versionEnd = greeting.indexOf(0, 1);
  const at = versionEnd + 14;
  insist(versionEnd !== -1 && at + 2 <= greeting.length);
  return greeting.readUInt16LE(at);
}

async function askMysql(wire: Wire): Promise<TlsCarrier | undefined> {
  const header = await wire.take(4);
  const length = header.readUIntLE(0, 3);
  insist(header[3] === 0 && length <= MYSQL_MAX_GREETING);
  const capabilities = mysqlCapabilities(await wire.take(length));
  wire.insistEmpty();
  if ((capabilities & CLIENT_SSL) === 0) {
    return undefined;
  }
  wire.send(mysqlSslRequest());
  return BARE;
}

/* SQL Server: PRELOGIN, then TLS records inside TDS packets. */

const TDS_HEADER = 8;
/** The packet size before a login has agreed on another one. */
const TDS_MAX_PACKET = 4096;
const TDS_PRELOGIN = 0x12;
const TDS_RESPONSE = 0x04;
const TDS_LAST = 0x01;
const PRELOGIN_ENCRYPTION = 1;
const PRELOGIN_END = 0xff;
const ENCRYPT_ON = 1;
const ENCRYPT_NOT_SUP = 2;
const ENCRYPT_REQ = 3;
/** VERSION (6 bytes at 11), ENCRYPTION (1 byte at 17), the end mark, then the two values. */
const PRELOGIN = Buffer.from([0, 0, 11, 0, 6, PRELOGIN_ENCRYPTION, 0, 17, 0, 1, PRELOGIN_END, 18, 0, 0, 0, 0, 0, ENCRYPT_ON]);

function tdsPacket(body: Buffer, last: boolean): Buffer {
  const header = Buffer.from([TDS_PRELOGIN, last ? TDS_LAST : 0, 0, 0, 0, 0, 1, 0]);
  header.writeUInt16BE(body.length + TDS_HEADER, 2);
  return Buffer.concat([header, body]);
}

function tdsWrap(bytes: Buffer): Buffer {
  const room = TDS_MAX_PACKET - TDS_HEADER;
  const packets: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += room) {
    packets.push(tdsPacket(bytes.subarray(at, at + room), at + room >= bytes.length));
  }
  return Buffer.concat(packets);
}

async function tdsNext(wire: Wire, type: number): Promise<{ readonly body: Buffer; readonly last: boolean }> {
  const header = await wire.take(TDS_HEADER);
  const length = header.readUInt16BE(2);
  insist(header[0] === type && length > TDS_HEADER);
  return { body: await wire.take(length - TDS_HEADER), last: (header[1] & TDS_LAST) !== 0 };
}

async function preloginAnswer(wire: Wire): Promise<Buffer> {
  let body = Buffer.alloc(0);
  for (;;) {
    const packet = await tdsNext(wire, TDS_RESPONSE);
    body = Buffer.concat([body, packet.body]);
    insist(body.length <= TDS_MAX_PACKET);
    if (packet.last) {
      return body;
    }
  }
}

/** `undefined` when the answer has no such option, or points outside itself. */
function encryptionOf(answer: Buffer): number | undefined {
  for (let at = 0; at + 5 <= answer.length && answer[at] !== PRELOGIN_END; at += 5) {
    if (answer[at] === PRELOGIN_ENCRYPTION) {
      return answer[answer.readUInt16BE(at + 1)];
    }
  }
  return undefined;
}

const IN_TDS: TlsCarrier = { maxVersion: 'TLSv1.2', wrap: tdsWrap, next: async (wire) => (await tdsNext(wire, TDS_PRELOGIN)).body };
const MSSQL_ANSWERS: ReadonlyMap<number | undefined, TlsCarrier | undefined> = new Map([[ENCRYPT_ON, IN_TDS], [ENCRYPT_REQ, IN_TDS], [ENCRYPT_NOT_SUP, undefined]]);

async function askMssql(wire: Wire): Promise<TlsCarrier | undefined> {
  wire.send(tdsPacket(PRELOGIN, true));
  const encryption = encryptionOf(await preloginAnswer(wire));
  insist(MSSQL_ANSWERS.has(encryption));
  wire.insistEmpty();
  return MSSQL_ANSWERS.get(encryption);
}

/* TLS, the same for all. */

/** Moves what arrives into TLS. It never resolves; it rejects when the wire breaks. */
async function pump(wire: Wire, inner: Duplex, carrier: TlsCarrier): Promise<never> {
  for (;;) {
    inner.push(await carrier.next(wire));
  }
}

function secured(socket: tls.TLSSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('secureConnect', resolve);
    socket.on('error', () => reject(new DbProbeError('tls-failed')));
    socket.once('close', () => reject(new DbProbeError('closed')));
  });
}

const pemBody = (pem: string): string => pem.replace(/-----[^-]+-----|\s/g, '');

/**
 * The certificates the server sent, its own first. A root of Node's own list is left out: Node adds one to what it answers, so such a root does not
 * prove the server sent it, and as an anchor it would admit every certificate of a public CA.
 */
function sentChain(socket: tls.TLSSocket): Buffer[] {
  const publicRoots = new Set(tls.rootCertificates.map(pemBody));
  return shownChain(socket).filter((der, index) => index === 0 || !publicRoots.has(der.toString('base64')));
}

const isNew = (at: tls.DetailedPeerCertificate | undefined, chain: readonly Buffer[]): boolean => at?.raw !== undefined && !chain.includes(at.raw);

function shownChain(socket: tls.TLSSocket): Buffer[] {
  const chain: Buffer[] = [];
  let at: tls.DetailedPeerCertificate = socket.getPeerCertificate(true);
  // The object is empty when there is no certificate; the last one names itself as its issuer, or nothing.
  while (isNew(at, chain) && chain.length < MAX_CHAIN) {
    chain.push(at.raw);
    at = at.issuerCertificate;
  }
  return chain;
}

/** Node compares the name only after the chain held, so its word on the name says that the chain did. */
function publicCaOf(socket: tls.TLSSocket): 'names-host' | 'other-name' | 'none' {
  if (socket.authorized) {
    return 'names-host';
  }
  return String(socket.authorizationError) === 'ERR_TLS_CERT_ALTNAME_INVALID' ? 'other-name' : 'none';
}

function connectTls(inner: Duplex, host: string, carrier: TlsCarrier): tls.TLSSocket {
  return tls.connect({
    socket: inner,
    // By name: VS Code adds the computer's certificates to the default list, and the client's container knows only the public ones.
    ca: [...tls.rootCertificates],
    rejectUnauthorized: false, // NOSONAR: this connection only reads the certificate; `judgeDbTls` decides, and nothing secret is sent here
    minVersion: 'TLSv1.2',
    maxVersion: carrier.maxVersion,
    checkServerIdentity: (_name, certificate) => tls.checkServerIdentity(host, certificate),
    ...(net.isIP(host) === 0 ? { servername: host } : {}),
  });
}

async function handshake(wire: Wire, host: string, carrier: TlsCarrier): Promise<DbTlsSeen> {
  const inner = new Duplex({ read: nothing, write: (chunk: Buffer, _encoding, done) => wire.send(carrier.wrap(chunk), done) });
  inner.on('error', nothing);
  const socket = connectTls(inner, host, carrier);
  try {
    await Promise.race([secured(socket), pump(wire, inner, carrier)]);
    const chain = sentChain(socket);
    if (chain.length === 0) {
      throw new DbProbeError('tls-failed');
    }
    return { tls: true, chain, publicCa: publicCaOf(socket) };
  } finally {
    socket.destroy();
    inner.destroy();
  }
}

const ASKS: Readonly<Partial<Record<DbType, (wire: Wire) => Promise<TlsCarrier | undefined>>>> = { postgres: askPostgres, mysql: askMysql, mssql: askMssql };

async function ask(dbType: DbType, wire: Wire, host: string): Promise<DbTlsSeen> {
  const asks = ASKS[dbType];
  if (asks === undefined) {
    throw new DbProbeError('not-the-protocol');
  }
  const carrier = await asks(wire);
  return carrier === undefined ? { tls: false } : handshake(wire, host, carrier);
}

/** TLS from the first byte of a connection that stays open: the certificate it shows and the socket behind it, for a client that goes on over the same one. */
export async function startTls(stream: Duplex, options: DbProbeOptions): Promise<{ readonly seen: Extract<DbTlsSeen, { tls: true }>; readonly socket: tls.TLSSocket }> {
  const socket = connectTls(stream, options.host, BARE);
  try {
    await limited(secured(socket), options);
    const chain = sentChain(socket);
    if (chain.length === 0) {
      throw new DbProbeError('tls-failed');
    }
    return { seen: { tls: true, chain, publicCa: publicCaOf(socket) }, socket };
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

/** `work`, or a {@link DbProbeError} at the deadline or the first signal. It does not stop the work: the caller closes the connection. */
export async function limited<T>(work: Promise<T>, options: Omit<DbProbeOptions, 'host'>): Promise<T> {
  const limits = limitsOf(options);
  try {
    return await Promise.race([limits.hit, work]);
  } finally {
    limits.stop();
  }
}

/** `hit` rejects at the deadline or at the first signal, and never resolves. */
function limitsOf(options: Omit<DbProbeOptions, 'host'>): { readonly hit: Promise<never>; readonly stop: () => void } {
  let stop = nothing;
  const hit = new Promise<never>((_resolve, reject) => {
    const abort = (): void => reject(new DbProbeError('aborted'));
    const timer = setTimeout(() => reject(new DbProbeError('timeout')), options.timeoutMs);
    options.signals.forEach((signal) => (signal.aborted ? abort() : signal.addEventListener('abort', abort, { once: true })));
    stop = () => {
      clearTimeout(timer);
      options.signals.forEach((signal) => signal.removeEventListener('abort', abort));
    };
  });
  return { hit, stop };
}

/** What the server behind `stream` shows. The stream is destroyed at the end in every case; a rejection is a {@link DbProbeError}. */
export async function probeDbTls(dbType: DbType, stream: Duplex, options: DbProbeOptions): Promise<DbTlsSeen> {
  const wire = new Wire(stream);
  if (options.signals.some((signal) => signal.aborted)) {
    wire.close();
    throw new DbProbeError('aborted');
  }
  const limits = limitsOf(options);
  try {
    return await Promise.race([limits.hit, ask(dbType, wire, options.host)]);
  } finally {
    limits.stop();
    wire.close();
  }
}
