import * as assert from 'node:assert/strict';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { Long, serialize } from 'bson';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import type { DbRoadPerson } from '../bridgedDbRoad';
import { MAX_STREAM_BYTES } from '../brokerProtocol';
import { DbCertStore } from '../dbCertStore';
import { queryWithOwnClient } from '../dbOwnRoad';
import type { DbRoad, RoadCallDeps } from '../dbRoadCall';
import { MONGO_CLIENT } from '../mongoClient';
import type { OpenTunnel } from '../sshTunnel';
import type { SshExecOutcome } from '../sshExecRunner';
import type { UseActionContext, UseActionResult } from '../useActions';
import { type MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';
import { type MongoServer, PASSWORD, framed, mongoServer } from './mongoWorld';

/**
 * A bridged query with the extension's own client (issue #519, step 2): a server that is not accepted gets no login and no command, whatever it answers; a lying one gets
 * no password; and an answer without bounds ends at a limit.
 */

const scope = cleanupScope();
after(() => scope.close());
const SKIP = { skip: NO_OPENSSL };
const made = NO_OPENSSL === false ? certificatesIn(scope) : undefined;
const FIRST = made?.('first', '/CN=db', SERVER('DNS:localhost')) as MadeCertificate;
const SECOND = made?.('second', '/CN=db', SERVER('DNS:localhost')) as MadeCertificate;

/** Its `ssh` runs until it is ended from here, whatever the database does. */
const tunnelTo = (port: number): Awaited<ReturnType<OpenTunnel>> => {
  const stream = net.connect(port, '127.0.0.1');
  stream.on('error', () => undefined);
  let end = (): void => undefined;
  const ended = new Promise<{ exitCode: null; stderr: string }>((resolve) => { end = () => resolve({ exitCode: null, stderr: '' }); });
  return { ok: true, tunnel: { stream, ended, close: async () => { stream.destroy(); end(); await ended; } } };
};

interface World {
  readonly server: MongoServer;
  accepts: boolean;
  settings: string;
  tunnels: number;
  readonly changed: Parameters<DbRoadPerson['certificateChanged']>[0][];
  readonly journal: string[];
  ask(query?: string): Promise<UseActionResult & { readonly body: SshExecOutcome }>;
}

async function world(shows?: MadeCertificate): Promise<World> {
  const storageDir = ownedDir(scope, 'own-road');
  const server = await mongoServer(scope, shows);
  const self: World = {
    server, accepts: true, settings: '', tunnels: 0, changed: [], journal: [],
    ask: async (query = '{"find": "users"}') => {
      server.asked.length = 0;
      self.tunnels = 0;
      const road: DbRoad = {
        openTunnel: () => { self.tunnels += 1; return Promise.resolve(tunnelTo(server.port)); },
        person: { acceptsSelfSigned: () => self.accepts, settingWouldHelp: () => undefined, certificateChanged: (notice) => self.changed.push(notice), passwordInPlain: () => undefined },
        plain: { allowed: () => false, allow: () => undefined },
        certs: new DbCertStore(path.join(storageDir, 'certs')),
      };
      const deps = {
        storage: { getNode: () => ({ details: { id: 'server', name: 'web' } }) }, storageDir, signal: new AbortController().signal, acquireExecSlot: () => () => undefined,
        note: (line: string) => self.journal.push(line), road,
      } as unknown as RoadCallDeps;
      const ctx = { accountId: 'a', entityId: 'e', entityName: 'orders', signal: new AbortController().signal, bridge: { accountId: 'b', serverEntityId: 's', serverName: 'web' } } as unknown as UseActionContext;
      const stored = `mongodb://app:${PASSWORD}@localhost:27017/shop${self.settings}`;
      return (await queryWithOwnClient(deps, ctx, { dbType: 'mongodb', stored, query }, MONGO_CLIENT)) as UseActionResult & { readonly body: SshExecOutcome };
    },
  };
  return self;
}

/** No login, no command, and nothing but the general sentence for the agent. */
async function refusedBeforeTheLogin(w: World, tunnels: number): Promise<void> {
  const { status, body } = await w.ask();
  assert.notEqual(status, 200);
  assert.deepEqual(w.server.asked.filter((command) => command !== 'hello'), []);
  assert.equal(w.tunnels, tunnels);
  assert.doesNotMatch(JSON.stringify(body), /certificate|TLS|27017|setting|rounds/i);
  assert.ok(w.journal.length > 0 && !w.journal.join('\n').includes(PASSWORD));
}

test('a_mongodb_whose_certificate_is_not_accepted_gets_no_login', SKIP, async () => {
  const off = await world(FIRST);
  off.accepts = false;
  await refusedBeforeTheLogin(off, 1);

  const w = await world(FIRST);
  assert.equal((await w.ask()).body.exitCode, 0);
  w.server.shows = SECOND;
  await refusedBeforeTheLogin(w, 1);
  w.changed[0].trust();
  assert.equal((await w.ask()).body.exitCode, 0);
});

test('a_mongodb_that_must_have_tls_is_asked_nothing_in_plain_text', SKIP, async () => {
  const remembered = await world(FIRST);
  assert.equal((await remembered.ask()).body.exitCode, 0);
  remembered.server.shows = undefined;
  await refusedBeforeTheLogin(remembered, 1);

  const entryAsks = await world();
  entryAsks.settings = '?tls=true';
  await refusedBeforeTheLogin(entryAsks, 1);
  assert.deepEqual([...remembered.server.plain, ...entryAsks.server.plain], [], 'the server got no plain byte');
});

test('a_mongodb_without_tls_answers_only_with_the_checkbox_and_never_gets_the_password', async () => {
  const w = await world();
  w.server.reply = { ok: 1, n: 3 };
  w.accepts = false;
  await refusedBeforeTheLogin(w, 2);
  w.accepts = true;
  const { body } = await w.ask();
  assert.deepEqual([body.exitCode, body.stdout], [0, '{"ok":1,"n":3}\n']);
  assert.ok(!Buffer.concat([...w.server.plain]).includes(PASSWORD));
});

test('a_server_that_asks_for_a_weak_login_or_does_not_prove_that_it_knows_the_password_gets_no_command', async () => {
  const weak = await world();
  weak.server.rounds = 1000;
  assert.notEqual((await weak.ask()).status, 200);
  assert.ok(!weak.server.asked.includes('saslContinue'), 'no proof was sent for it to guess from');

  const liar = await world();
  liar.server.liesAboutProof = true;
  assert.notEqual((await liar.ask()).status, 200);
  assert.ok(!liar.server.asked.includes('find'));
});

const nested = (levels: number): Buffer => {
  let inner = Buffer.from([5, 0, 0, 0, 0]);
  for (let level = 0; level < levels; level += 1) {
    const size = Buffer.alloc(4);
    size.writeInt32LE(inner.length + 8);
    inner = Buffer.concat([size, Buffer.from([3, 0x61, 0]), inner, Buffer.from([0])]);
  }
  return inner;
};

test('an_answer_without_bounds_ends_the_call_and_the_agent_is_told_that_the_command_may_have_run', async () => {
  const endless = (id: number): Buffer => framed(id, Buffer.from(serialize({ ok: 1 })), 2 ** 31 - 30);
  const lies: Record<string, (id: number) => Buffer> = {
    'a huge declared length': endless,
    'a deep document': (id) => framed(id, nested(500)),
    'an inner length that leaves its document': (id) => framed(id, Buffer.from([14, 0, 0, 0, 2, 0x61, 0, 0xff, 0xff, 0xff, 0x7f, 0x62, 0, 0])),
    'a text that does not end': (id) => framed(id, Buffer.from([14, 0, 0, 0, 2, 0x61, 0, 2, 0, 0, 0, 0x62, 0x62, 0])),
    'the answer to another question': (id) => framed(id + 1, Buffer.from(serialize({ ok: 1 }))),
  };
  for (const [what, raw] of Object.entries(lies)) {
    const w = await world();
    w.server.raw = raw;
    const { status, body } = await w.ask();
    assert.deepEqual([status, body.exitCode, body.stdout], [200, 1, ''], what);
    assert.match(body.stderr, /may have run/, what);
  }
  const w = await world();
  w.server.hangsUp = true;
  const { body } = await w.ask();
  assert.match(body.stderr, /may have run/);
  assert.equal(w.server.asked.filter((command) => command === 'find').length, 1, 'it is not asked again');
});

test('an_answer_that_is_here_keeps_its_numbers_is_cut_at_the_limit_and_waits_for_nothing', async () => {
  const w = await world();
  w.server.reply = { ok: 1, cursor: { id: Long.fromNumber(7), ns: 'shop.users', firstBatch: [{ n: Long.fromString('9007199254740993') }] } };
  const batch = await w.ask();
  assert.match(batch.body.stdout, /\{"\$numberLong":"9007199254740993"\}/);
  assert.equal(w.server.asked.at(-1), 'killCursors', 'the server is asked to forget the rest of the answer');
  w.server.keepsCursors = true;
  assert.equal((await w.ask()).body.stdout, batch.body.stdout, 'an answer that is here does not wait for that');

  w.server.reply = { ok: 1, text: 'x'.repeat(MAX_STREAM_BYTES) };
  const long = await w.ask();
  assert.deepEqual([long.body.stdoutTruncated, long.body.stdout.length], [true, MAX_STREAM_BYTES]);

  const marked = Buffer.from(Buffer.from(serialize({ ok: 1, _bsontypX: 'Long' })).toString('latin1').replace('typX', 'type'), 'latin1');
  w.server.raw = (id) => framed(id, marked);
  assert.match((await w.ask()).body.stderr, /The command ran/, 'not a general failure, after which an agent would ask again');
});
