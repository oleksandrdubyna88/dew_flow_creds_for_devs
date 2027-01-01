import * as assert from 'node:assert/strict';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { bridgedDbAddress } from '../bridgedDbAddress';
import { bridgedDbConnection } from '../bridgedDbProfile';
import type { DbRoadPerson } from '../bridgedDbRoad';
import { CLICKHOUSE_CLIENT } from '../clickhouseClient';
import { DbCertStore } from '../dbCertStore';
import { queryWithOwnClient } from '../dbOwnRoad';
import { DbPlainStore } from '../dbPlainStore';
import type { RoadCallDeps } from '../dbRoadCall';
import type { OpenTunnel } from '../sshTunnel';
import type { SshExecOutcome } from '../sshExecRunner';
import type { UseActionContext, UseActionResult } from '../useActions';
import { type ClickhouseServer, PASSWORD, answerOf, clickhouseServer } from './clickhouseWorld';
import { type MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';

/**
 * A bridged query of a ClickHouse (issue #519, step 3). Its login sends the password as it is, so nothing of it goes out before the server is accepted, the person allowed it,
 * and the server answered as a ClickHouse on that very connection.
 */

const scope = cleanupScope();
after(() => scope.close());
const SKIP = { skip: NO_OPENSSL };
const made = NO_OPENSSL === false ? certificatesIn(scope) : undefined;
const FIRST = made?.('first', '/CN=ch', SERVER('DNS:localhost')) as MadeCertificate;
const SECOND = made?.('second', '/CN=ch', SERVER('DNS:localhost')) as MadeCertificate;

const tunnelTo = (port: number): Awaited<ReturnType<OpenTunnel>> => {
  const stream = net.connect(port, '127.0.0.1');
  stream.on('error', () => undefined);
  let end = (): void => undefined;
  const ended = new Promise<{ exitCode: null; stderr: string }>((resolve) => { end = () => resolve({ exitCode: null, stderr: '' }); });
  return { ok: true, tunnel: { stream, ended, close: async () => { stream.destroy(); end(); await ended; } } };
};

type Answer = UseActionResult & { readonly body: SshExecOutcome };

interface World {
  readonly server: ClickhouseServer;
  accepts: boolean;
  stored: string;
  tunnels: number;
  readonly notices: Parameters<DbRoadPerson['passwordInPlain']>[0][];
  readonly certificates: Parameters<DbRoadPerson['certificateChanged']>[0][];
  readonly journal: string[];
  readonly certs: DbCertStore;
  ask(query?: string): Promise<Answer>;
}

async function world(shows?: MadeCertificate): Promise<World> {
  const storageDir = ownedDir(scope, 'clickhouse-road');
  const server = await clickhouseServer(scope, shows);
  const self: World = {
    server, accepts: true, stored: `http://app:${PASSWORD}@localhost/shop`, tunnels: 0, notices: [], certificates: [], journal: [], certs: new DbCertStore(path.join(storageDir, 'certs')),
    ask: async (query = 'SELECT 1') => {
      server.asked.length = 0;
      server.got.length = 0;
      self.tunnels = 0;
      const deps = {
        storage: { getNode: () => ({ details: { id: 'server', name: 'web' } }) }, storageDir, signal: new AbortController().signal, acquireExecSlot: () => () => undefined,
        note: (line: string) => self.journal.push(line),
        road: {
          openTunnel: () => { self.tunnels += 1; return Promise.resolve(tunnelTo(server.port)); },
          person: {
            acceptsSelfSigned: () => self.accepts, settingWouldHelp: () => undefined,
            certificateChanged: (notice: World['certificates'][number]) => self.certificates.push(notice), passwordInPlain: (notice: World['notices'][number]) => self.notices.push(notice),
          },
          certs: self.certs, plain: new DbPlainStore(path.join(storageDir, 'plain')),
        },
      } as unknown as RoadCallDeps;
      const bridge = { accountId: 'b', serverEntityId: 's', serverName: 'web' };
      const ctx = { accountId: 'a', entityId: 'e', entityName: 'events', signal: new AbortController().signal, bridge } as unknown as UseActionContext;
      return (await queryWithOwnClient(deps, ctx, { dbType: 'clickhouse', stored: self.stored, query }, CLICKHOUSE_CLIENT)) as Answer;
    },
  };
  return self;
}

/** Nothing of the entry went out, and the agent reads the general sentence only. */
async function refusedBeforeTheLogin(w: World): Promise<void> {
  const { status, body } = await w.ask();
  assert.notEqual(status, 200);
  assert.deepEqual(w.server.asked.filter(({ line }) => !line.startsWith('GET /ping ')), []);
  assert.doesNotMatch(Buffer.concat(w.server.got).toString('latin1'), new RegExp(`${PASSWORD}|app|shop`));
  assert.doesNotMatch(JSON.stringify(body), /certificate|TLS|8123|password|ClickHouse/i);
  assert.ok(w.journal.length > 0 && !w.journal.join('\n').includes(PASSWORD));
}

/** Allowed by the person, without TLS. */
async function allowed(): Promise<World> {
  const w = await world();
  await refusedBeforeTheLogin(w);
  w.notices[0].allow();
  return w;
}

test('a_clickhouse_without_tls_gets_its_password_only_after_the_person_allowed_it_and_only_in_its_own_headers', async () => {
  const w = await world();
  w.accepts = false;
  await refusedBeforeTheLogin(w);
  assert.equal(w.notices.length, 0, 'the checkbox comes first');
  w.accepts = true;
  await refusedBeforeTheLogin(w);
  w.notices[0].allow();

  const { body } = await w.ask('SELECT count() FROM orders');
  assert.deepEqual([body.exitCode, body.stdout], [0, '{"data":[[1]]}\n']);
  const [greeting, query] = w.server.asked;
  assert.deepEqual(Object.keys(greeting.headers).sort(), ['content-length', 'host']);
  assert.deepEqual([query.headers['x-clickhouse-user'], query.headers['x-clickhouse-key'], query.headers.authorization, query.body], ['app', PASSWORD, undefined, 'SELECT count() FROM orders']);
  const { searchParams } = new URL(query.line.split(' ')[1], 'http://x');
  assert.deepEqual(Object.fromEntries(searchParams), { default_format: 'JSONCompact', wait_end_of_query: '1', database: 'shop' });

  const reader = await w.ask("SELECT getclienthttpheader('Authorization')");
  assert.deepEqual([reader.body.exitCode, w.server.asked.length], [1, 1], 'the function that reads the headers is not sent');
});

test('the_login_waits_for_an_accepted_certificate_and_for_a_clickhouse_behind_it', SKIP, async () => {
  const w = await world(FIRST);
  await refusedBeforeTheLogin(w);
  const [{ key, shown }] = w.certificates;
  w.certs.remember(key, shown); // as when the entry was a type whose login needs no question
  await refusedBeforeTheLogin(w);
  assert.deepEqual(w.certificates.map(({ remembered }) => remembered), ['', ''], 'seen before is not accepted by the person');
  w.certificates[1].trust();
  const { greets } = w.server;
  for (const other of [answerOf('hello'), 'HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/ping\r\nContent-Length: 0\r\n\r\n', answerOf('Ok.\n', '200 OK', 'Connection: close\r\n'), 'SSH-2.0-x\r\n', answerOf('x'.repeat(300)), `${greets}${answerOf('forged')}`]) {
    w.server.greets = other;
    await refusedBeforeTheLogin(w);
    assert.equal(w.tunnels, 1, 'no second connection takes the login');
  }
  w.server.greets = greets;
  assert.equal((await w.ask()).body.exitCode, 0);

  w.server.shows = SECOND;
  await refusedBeforeTheLogin(w);
  w.server.shows = undefined;
  await refusedBeforeTheLogin(w);
  assert.equal(w.notices.length, 0, 'a remembered certificate is never given up for no TLS');
});

test('an_entry_that_asks_for_tls_gets_no_login_and_no_question_without_it', async () => {
  for (const stored of [`https://app:${PASSWORD}@localhost`, `clickhouse://app:${PASSWORD}@localhost?tls=true`]) {
    const w = await world();
    w.stored = stored;
    await refusedBeforeTheLogin(w);
    assert.deepEqual([w.server.asked.length, w.notices.length], [0, 0]);
  }
});

const CHUNKED = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n';

test('an_answer_that_lies_about_its_length_or_ends_early_is_no_success', async () => {
  const w = await allowed();
  const lies: Record<string, string> = {
    'a huge length': 'HTTP/1.1 200 OK\r\nContent-Length: 2000000000\r\n\r\nx', 'a huge chunk': 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n77359400\r\nx',
    'chunks without an end': `HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n${`10000\r\n${'x'.repeat(0x10000)}\r\n`.repeat(70)}`, 'a header without an end': `HTTP/1.1 200 OK\r\nA: ${'x'.repeat(20_000)}`,
    'headers without an end': `HTTP/1.1 200 OK\r\n${'A: b\r\n'.repeat(5_000)}`, 'two lengths': 'HTTP/1.1 200 OK\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab',
    'chunks of one byte': `${CHUNKED}${'1\r\nx\r\n'.repeat(70_000)}0\r\n\r\n`, 'long words beside a length': `${CHUNKED}1;${'x'.repeat(2_000)}\r\nx\r\n0\r\n\r\n`,
    'a length and chunks': 'HTTP/1.1 200 OK\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\n0\r\n\r\n', 'no HTTP': '+OK\r\n',
  };
  for (const [what, raw] of Object.entries(lies)) {
    w.server.raw = raw;
    const { status, body } = await w.ask();
    assert.deepEqual([status, body.exitCode, body.stdout], [200, 1, ''], what);
    assert.match(body.stderr, /may have run/, what);
  }
  w.server.hangsUp = true;
  w.server.raw = 'HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n12345';
  const cut = (await w.ask()).body;
  assert.deepEqual([cut.exitCode, cut.stdout], [1, '']);
  w.server.raw = 'HTTP/1.1 200 OK\r\n\r\n{"data":[[1],[2]';
  assert.deepEqual(await w.ask().then(({ body }) => [body.exitCode, body.stdout]), [1, ''], 'nobody can tell that this one is whole');
  w.server.raw = 'HTTP/1.1 502 Bad Gateway\r\n\r\nno server behind the proxy';
  assert.deepEqual(await w.ask().then(({ body }) => [body.exitCode, body.stderr]), [1, 'no server behind the proxy']);
});

test('an_error_of_clickhouse_is_an_error_and_a_failed_login_says_so', async () => {
  const w = await allowed();
  w.server.raw = `${CHUNKED}1\r\n1\r\n0\r\nX-ClickHouse-Exception-Code: 241\r\n\r\n`;
  assert.deepEqual(await w.ask().then(({ body }) => [body.exitCode, body.stdout]), [1, ''], 'said after the rows');
  for (const [status, headers] of [['500 Internal Server Error', ''], ['200 OK', 'X-ClickHouse-Exception-Code: 395\r\n']]) {
    w.server.raw = answerOf('Code: 395. DB::Exception', status, headers);
    assert.deepEqual(await w.ask().then(({ body }) => [body.exitCode, body.stdout, body.stderr]), [1, '', 'Code: 395. DB::Exception']);
  }
  w.stored = 'http://app:another-word@localhost';
  const { body } = await w.ask();
  assert.equal(body.exitCode, 1);
  assert.equal(body.stderr, 'ClickHouse refused the login of the entry, so the query did not run.', 'without the user of the entry');
});

test('the_port_and_the_login_of_a_clickhouse_are_read_as_they_are_written', () => {
  const addressed = (stored: string): number | undefined => bridgedDbAddress('clickhouse', stored, 'events')?.port;
  const ports = { 'http://a:b@h': 8123, 'https://a:b@h': 8443, 'http://a:b@h:80/x': 80, 'https://a:b@h:443': 443, 'clickhouse://a:b@h': 8123, 'clickhouse://a:b@h?tls=true': 8443, 'https://a:b@[::1]:443/x': 443, 'https://a:b@[::1]': 8443 };
  assert.deepEqual(Object.fromEntries(Object.keys(ports).map((stored) => [stored, addressed(stored)])), ports);

  const refusals: Record<string, RegExp> = {
    'http://a:b@h:9000': /native protocol/, 'http://a:b@h:9440': /native protocol/, 'http://a%0d%0aX-Evil:%20b:c@h': /control character/, 'http://a:b%0aX@h': /control character/,
    'http://a:p%C3%A4ss@h': /ASCII/, 'http://a:%20b@h': /ASCII/, 'http://a:b%20@h': /ASCII/, 'http://a:b@h?tls=false': /can only be true/, 'http://a:b@h?secure=true': /"secure"/,
    'http://h': /no user/, 'http://a@h': /no password/, 'postgresql://a:b@h': /http:\/\//,
  };
  for (const [stored, why] of Object.entries(refusals)) {
    const connection = bridgedDbConnection('clickhouse', stored, 'events', 'container');
    assert.match(connection.ok ? 'it was accepted' : connection.sentence, why, stored);
  }
});
