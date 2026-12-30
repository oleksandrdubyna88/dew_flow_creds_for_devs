import * as assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { after, test } from 'node:test';
import * as tls from 'node:tls';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { DbProbeError, probeDbTls } from '../dbCertProbe';
import type { DbType } from '../types';
import { CA, MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';

/** The probe against servers of the three protocols in memory: what it sends is recorded, and each answer arrives in the pieces the test chooses. */

const scope = cleanupScope();
after(() => scope.close());

const TYPES = ['postgres', 'mysql', 'mssql'] as const;
type Served = (typeof TYPES)[number];
const HOST = 'db.example.test';

const tds = (type: number, body: Buffer, last = true): Buffer => Buffer.concat([Buffer.from([type, last ? 1 : 0, 0, body.length + 8, 0, 0, 1, 0]), body]);
const greeting = (flags: number): Buffer => {
  const body = Buffer.concat([Buffer.from('\x0a8.4.0\0', 'latin1'), Buffer.alloc(13, 7), Buffer.from([flags & 0xff, flags >> 8]), Buffer.alloc(20, 1)]);
  return Buffer.concat([Buffer.from([body.length, 0, 0, 0]), body]);
};
const prelogin = (encryption: number): Buffer => tds(4, Buffer.from([1, 0, 6, 0, 1, 0xff, encryption]));

const OFFERS: Readonly<Record<Served, Buffer>> = { postgres: Buffer.from('S'), mysql: greeting(0x0a00), mssql: prelogin(1) };
const DECLINES: Readonly<Record<Served, Buffer>> = { postgres: Buffer.from('N'), mysql: greeting(0x0200), mssql: prelogin(2) };
/** Nothing in them is a "no TLS" of the protocol; the longer ones carry words of the server. */
const STRAY: Readonly<Record<Served, Buffer>> = {
  postgres: Buffer.from('E'),
  mysql: Buffer.concat([Buffer.from([20, 0, 0, 0, 0xff, 0x6a, 4]), Buffer.from('server-words-1234')]),
  mssql: tds(4, Buffer.from('\0\0\0\0\0server-words', 'latin1')),
};
/** The whole plain-text half of what the probe may say. */
const REQUEST_BYTES: Readonly<Record<Served, number>> = { postgres: 8, mysql: 36, mssql: 26 };

interface Fake {
  readonly stream: Duplex;
  /** What the probe sent in plain text. */
  readonly plain: () => Buffer;
  /** What it sent inside TLS. */
  readonly inside: () => number;
}

const bodiesOf = (bytes: Buffer): Buffer[] => (bytes.length === 0 ? [] : [bytes.subarray(8, bytes.readUInt16BE(2)), ...bodiesOf(bytes.subarray(bytes.readUInt16BE(2)))]);
const pieces = (bytes: Buffer, size: number): Buffer[] => Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size));

/** A server that answers the request with `answer`, then speaks TLS when it has a certificate. Every byte arrives alone. */
function server(dbType: Served, answer: Buffer | undefined, shows?: { own: MadeCertificate; ca: MadeCertificate }): Fake {
  const plain: Buffer[] = [];
  let inside = 0;
  const stream = new Duplex({ read: () => undefined, write: (chunk: Buffer, _encoding, done) => { hear(chunk); done(); } });
  const say = (bytes: Buffer): void => pieces(bytes, shows === undefined ? bytes.length : 1).forEach((piece) => stream.push(piece));
  const inTds = dbType === 'mssql';
  const far = new Duplex({ read: () => undefined, write: (chunk: Buffer, _encoding, done) => { (inTds ? pieces(chunk, 100).map((part) => tds(0x12, part)) : [chunk]).forEach(say); done(); } });
  far.on('error', () => undefined);
  if (shows !== undefined) {
    const context = tls.createSecureContext({ key: shows.own.key, cert: shows.own.cert + shows.ca.cert });
    const secure = new tls.TLSSocket(far, { isServer: true, secureContext: context });
    secure.on('error', () => undefined);
    secure.on('data', (chunk: Buffer) => { inside += chunk.length; });
  }
  const heard = (): number => Buffer.concat(plain).length;
  const answers = (): void => { if (heard() === REQUEST_BYTES[dbType] && dbType !== 'mysql' && answer !== undefined) { say(answer); } };
  const hear = (chunk: Buffer): void => {
    if (heard() < REQUEST_BYTES[dbType]) {
      plain.push(chunk);
      answers();
      return;
    }
    (inTds ? bodiesOf(chunk) : [chunk]).forEach((body) => far.push(body));
  };
  if (dbType === 'mysql' && answer !== undefined) {
    say(answer);
  }
  return { stream, plain: () => Buffer.concat(plain), inside: () => inside };
}

const probe = (dbType: DbType, stream: Duplex, over: { timeoutMs?: number; signals?: AbortSignal[] } = {}) => probeDbTls(dbType, stream, { host: HOST, timeoutMs: 10_000, signals: [], ...over });
const failsAs = (reason: string) => (error: unknown): boolean => {
  assert.ok(error instanceof DbProbeError);
  assert.equal(error.reason, reason);
  assert.doesNotMatch(error.message, /server-words/);
  return true;
};

test('the probe reads the certificates the server sent, its own first, and says nothing but the request for TLS', { skip: NO_OPENSSL }, async () => {
  const make = certificatesIn(scope);
  const ca = make('ca', '/CN=Private CA', CA);
  const own = make('own', '/CN=db', SERVER(`DNS:${HOST}`), 'ca');
  for (const dbType of TYPES) {
    const fake = server(dbType, OFFERS[dbType], { own, ca });
    assert.deepEqual(await probe(dbType, fake.stream), { tls: true, chain: [own.der, ca.der], publiclyTrusted: false }, dbType);
    assert.equal(fake.plain().length, REQUEST_BYTES[dbType], dbType);
    assert.equal(fake.inside(), 0, dbType);
    assert.ok(fake.stream.destroyed, dbType);
  }
});

test('bytes that came with the plain-text answer are refused and TLS is not begun', async () => {
  for (const dbType of TYPES) {
    for (const answer of [OFFERS[dbType], DECLINES[dbType]]) {
      const fake = server(dbType, Buffer.concat([answer, Buffer.from('x')]));
      await assert.rejects(probe(dbType, fake.stream), failsAs('not-the-protocol'), dbType);
      assert.ok(fake.plain().length <= REQUEST_BYTES[dbType], dbType);
      assert.ok(fake.stream.destroyed, dbType);
    }
  }
});

test('only the protocol\'s own "no" reads as a server without TLS; the error repeats nothing the server sent', async () => {
  for (const dbType of TYPES) {
    assert.deepEqual(await probe(dbType, server(dbType, DECLINES[dbType]).stream), { tls: false }, dbType);
    await assert.rejects(probe(dbType, server(dbType, STRAY[dbType]).stream), failsAs('not-the-protocol'), dbType);
  }
});

test('a silent server, a closed connection and a cancelled call each end the probe and its stream', async () => {
  const silent = server('postgres', undefined).stream;
  await assert.rejects(probe('postgres', silent, { timeoutMs: 50 }), failsAs('timeout'));

  const muteInTls = server('postgres', OFFERS.postgres).stream;
  await assert.rejects(probe('postgres', muteInTls, { timeoutMs: 50 }), failsAs('timeout'));

  const hungUp = server('mysql', undefined).stream;
  hungUp.push(null);
  await assert.rejects(probe('mysql', hungUp), failsAs('closed'));

  const hungUpInTls = server('mssql', OFFERS.mssql).stream;
  setTimeout(() => hungUpInTls.push(null), 50);
  await assert.rejects(probe('mssql', hungUpInTls), failsAs('closed'));

  const cancelled = server('mssql', undefined).stream;
  const cancel = new AbortController();
  setTimeout(() => cancel.abort(), 50);
  await assert.rejects(probe('mssql', cancelled, { signals: [new AbortController().signal, cancel.signal] }), failsAs('aborted'));

  const late = server('postgres', OFFERS.postgres);
  await assert.rejects(probe('postgres', late.stream, { signals: [cancel.signal] }), failsAs('aborted'));
  assert.equal(late.plain().length, 0, 'a call that is already cancelled says nothing');

  for (const stream of [silent, muteInTls, hungUp, hungUpInTls, cancelled, late.stream]) {
    assert.ok(stream.destroyed);
  }
});
