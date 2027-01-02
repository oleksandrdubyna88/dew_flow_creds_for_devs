import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import type { DbRoadPerson } from '../bridgedDbRoad';
import { DbCertStore } from '../dbCertStore';
import { queryWithOwnClient } from '../dbOwnRoad';
import { DbPlainStore } from '../dbPlainStore';
import type { RoadCallDeps } from '../dbRoadCall';
import { REDIS_CLIENT } from '../redisClient';
import type { OpenTunnel } from '../sshTunnel';
import type { SshExecOutcome } from '../sshExecRunner';
import type { UseActionContext, UseActionResult } from '../useActions';
import { type MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';
import { PASSWORD, type RedisServer, redisServer } from './redisWorld';

/**
 * A bridged query of a Redis (issue #519, step 2). Its login sends the password as it is, so before the server is accepted, and without TLS before the person allowed it for this
 * very database, no login is sent.
 */

const scope = cleanupScope();
after(() => scope.close());
const SKIP = { skip: NO_OPENSSL };
const made = NO_OPENSSL === false ? certificatesIn(scope) : undefined;
const FIRST = made?.('first', '/CN=cache', SERVER('DNS:localhost')) as MadeCertificate;
const SECOND = made?.('second', '/CN=cache', SERVER('DNS:localhost')) as MadeCertificate;

const tunnelTo = (port: number): Awaited<ReturnType<OpenTunnel>> => {
  const stream = net.connect(port, '127.0.0.1');
  stream.on('error', () => undefined);
  let end = (): void => undefined;
  const ended = new Promise<{ exitCode: null; stderr: string }>((resolve) => { end = () => resolve({ exitCode: null, stderr: '' }); });
  return { ok: true, tunnel: { stream, ended, close: async () => { stream.destroy(); end(); await ended; } } };
};

type Answer = UseActionResult & { readonly body: SshExecOutcome };

interface World {
  readonly server: RedisServer;
  accepts: boolean;
  stored: string;
  bridgeServer: string;
  readonly plainDir: string;
  readonly notices: Parameters<DbRoadPerson['passwordInPlain']>[0][];
  readonly certificates: Parameters<DbRoadPerson['certificateChanged']>[0][];
  readonly journal: string[];
  ask(query?: string): Promise<Answer>;
}

async function world(shows?: MadeCertificate): Promise<World> {
  const storageDir = ownedDir(scope, 'redis-road');
  const server = await redisServer(scope, shows);
  const self: World = {
    server, accepts: true, stored: `redis://app:${PASSWORD}@localhost`, bridgeServer: 's', plainDir: path.join(storageDir, 'plain'), notices: [], certificates: [], journal: [],
    ask: async (query = 'GET k') => {
      server.asked.length = 0;
      server.plain.length = 0;
      const deps = {
        storage: { getNode: () => ({ details: { id: 'server', name: 'web' } }) }, storageDir, signal: new AbortController().signal, acquireExecSlot: () => () => undefined,
        note: (line: string) => self.journal.push(line),
        road: {
          openTunnel: () => Promise.resolve(tunnelTo(server.port)),
          person: { acceptsSelfSigned: () => self.accepts, settingWouldHelp: () => undefined, certificateChanged: (notice: World['certificates'][number]) => self.certificates.push(notice), passwordInPlain: (notice: World['notices'][number]) => self.notices.push(notice) },
          certs: new DbCertStore(path.join(storageDir, 'certs')),
          plain: new DbPlainStore(self.plainDir),
        },
      } as unknown as RoadCallDeps;
      const bridge = { accountId: 'b', serverEntityId: self.bridgeServer, serverName: 'web' };
      const ctx = { accountId: 'a', entityId: 'e', entityName: 'cache', signal: new AbortController().signal, bridge } as unknown as UseActionContext;
      return (await queryWithOwnClient(deps, ctx, { dbType: 'redis', stored: self.stored, query }, { ...REDIS_CLIENT, tlsAloneMs: 100 })) as Answer;
    },
  };
  return self;
}

/** The person allows the certificate that the server shows first. */
async function allowedFirst(w: World): Promise<World> {
  await refusedBeforeTheLogin(w);
  w.certificates[0].trust();
  return w;
}

/** No login, no command, and nothing but the general sentence for the agent. */
async function refusedBeforeTheLogin(w: World): Promise<void> {
  const { status, body } = await w.ask();
  assert.notEqual(status, 200);
  assert.deepEqual(w.server.asked.filter(([name]) => name !== 'PING'), []);
  assert.ok(!Buffer.concat(w.server.plain).includes(PASSWORD));
  assert.doesNotMatch(JSON.stringify(body), /certificate|TLS|6379|password/i);
  assert.ok(w.journal.length > 0 && !w.journal.join('\n').includes(PASSWORD));
}

test('a_redis_without_tls_gets_its_password_only_where_the_person_allowed_it', async () => {
  const w = await world();
  w.server.raw = '$5\r\nvalue\r\n';
  w.accepts = false;
  await refusedBeforeTheLogin(w);
  assert.equal(w.notices.length, 0, 'the checkbox comes first');
  w.accepts = true;
  await refusedBeforeTheLogin(w);
  assert.equal(w.notices.length, 1);

  w.notices[0].allow();
  const { body } = await w.ask();
  assert.deepEqual([body.exitCode, body.stdout, w.server.asked.at(-1)], [0, '"value"\n', ['GET', 'k']]);

  w.server.greets = '-ERR unknown command\r\n';
  await refusedBeforeTheLogin(w); // allowed, but this is no Redis
  w.server.greets = undefined;

  w.bridgeServer = 'another';
  await refusedBeforeTheLogin(w);
  w.bridgeServer = 's';
  w.stored = `redis://app:${PASSWORD}@127.0.0.1`;
  await refusedBeforeTheLogin(w);

  w.stored = `redis://app:${PASSWORD}@localhost`;
  const [file] = fs.readdirSync(w.plainDir);
  const allowed = JSON.parse(fs.readFileSync(path.join(w.plainDir, file), 'utf8')) as Record<string, unknown>;
  for (const record of [{ v: 1 }, { ...allowed, entityId: 'another' }]) {
    fs.writeFileSync(path.join(w.plainDir, file), JSON.stringify(record));
    await refusedBeforeTheLogin(w);
  }
});

test('a_redis_whose_certificate_is_not_accepted_or_that_must_have_tls_gets_no_login', SKIP, async () => {
  const w = await world(FIRST);
  await refusedBeforeTheLogin(w);
  assert.deepEqual([w.certificates.length, w.certificates[0].remembered], [1, ''], 'the first certificate is a question');
  const [{ trust }] = w.certificates;
  w.server.shows = SECOND;
  trust();
  await refusedBeforeTheLogin(w); // the click allowed the certificate that was shown, and no other
  w.server.shows = FIRST;
  assert.equal((await w.ask()).body.exitCode, 0);

  const slow = await world(FIRST);
  slow.server.slowTlsMs = 500;
  for (const mutePlain of [false, true]) {
    slow.server.mutePlain = mutePlain;
    const began = Date.now();
    await refusedBeforeTheLogin(slow);
    assert.ok(slow.server.plain.length > 0, 'it was asked in plain text too');
    assert.ok(Date.now() - began < 5_000, 'an open question in plain text does not hold it up');
  }
  assert.deepEqual([slow.certificates.length, slow.notices.length], [2, 0], 'a slow TLS is still taken');
});

test('a_permission_to_go_without_tls_trusts_no_certificate', SKIP, async () => {
  const w = await world();
  await w.ask();
  w.notices[0].allow();
  w.server.shows = FIRST;
  await refusedBeforeTheLogin(w);
  assert.equal(w.certificates.length, 1, 'the person is asked about it');
});

test('a_redis_that_must_have_tls_is_asked_nothing_in_plain_text', SKIP, async () => {
  const remembered = await allowedFirst(await world(FIRST));
  assert.equal((await remembered.ask()).body.exitCode, 0);
  remembered.server.shows = undefined;
  const [byScheme, byOption] = [await world(), await world()];
  byScheme.stored = `rediss://app:${PASSWORD}@localhost`;
  byOption.stored = `redis://app:${PASSWORD}@localhost?tls=true`;
  for (const w of [remembered, byScheme, byOption]) {
    mock.timers.enable({ apis: ['setTimeout'] });
    const refused = refusedBeforeTheLogin(w);
    await w.server.greeted();
    mock.timers.tick(15_000);
    await refused.finally(() => mock.timers.reset());
  }
  assert.deepEqual([remembered, byScheme, byOption].flatMap((w) => w.server.plain), [], 'the server got no plain byte');
});

test('an_answer_without_bounds_ends_the_call_and_the_agent_is_told_that_the_command_may_have_run', async () => {
  const w = await world();
  await w.ask();
  w.notices[0].allow();
  const lies: Record<string, string> = {
    'a huge declared length': '$2000000000\r\nx', 'a huge array': '*2000000000\r\n', 'a deep answer': '*1\r\n'.repeat(500), 'a line without an end': `+${'x'.repeat(5000)}`,
    'no reply of Redis': 'HTTP/1.1 200 OK\r\n', 'a wrong length': '$2\r\nabcd\r\n', 'a length that is no number': '$1e3\r\n',
  };
  for (const [what, raw] of Object.entries(lies)) {
    w.server.raw = raw;
    const { status, body } = await w.ask();
    assert.deepEqual([status, body.exitCode, body.stdout], [200, 1, ''], what);
    assert.match(body.stderr, /may have run/, what);
  }
  w.server.hangsUp = true;
  assert.match((await w.ask()).body.stderr, /may have run/);
  assert.equal(w.server.asked.filter(([name]) => name === 'GET').length, 1, 'it is not asked again');
});

test('an_answer_is_json_that_keeps_its_numbers_and_bytes_and_a_failed_login_sends_no_command', async () => {
  const w = await world();
  await w.ask();
  w.notices[0].allow();
  w.stored += '/3';
  w.server.raw = Buffer.concat([Buffer.from('*4\r\n:9007199254740993\r\n$-1\r\n$1\r\n'), Buffer.from([0xff]), Buffer.from('\r\n*1\r\n$3\r\n"\r\n\r\n')]);
  assert.equal((await w.ask()).body.stdout, '[9007199254740993,null,{"$base64":"/w=="},["\\"\\r\\n"]]\n');
  assert.deepEqual(w.server.asked.map(([name]) => name), ['PING', 'AUTH', 'SELECT', 'GET']);

  w.stored = 'redis://app:another-word@localhost';
  const { body } = await w.ask();
  assert.equal(body.exitCode, 1);
  assert.match(body.stderr, /WRONGPASS/);
  assert.deepEqual(w.server.asked.map(([name]) => name), ['PING', 'AUTH']);

  w.server.repeatsLogin = true;
  assert.doesNotMatch((await w.ask()).body.stderr, /another-word/, 'the server repeats the login, the answer does not');
});
