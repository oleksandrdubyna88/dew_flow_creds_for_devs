import * as assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import { type BuiltDbConnection, bridgedDbConnection, entryTlsOf } from '../bridgedDbProfile';
import { CASSANDRA_CLIENT } from '../cassandraClient';
import { isCassandraKeyspace } from '../cassandraClosed';
import { DbLinkError } from '../dbLink';
import { EVERY_TYPE, EVERY_TYPE_ROWS, VECTORS, VECTOR_ROWS } from './cassandraFrames';

/** The extension's own Cassandra client (issue #519, step 3) against a scripted server: who gets the password, which statements are sent, and how an answer is read. */

const PASSWORD = 'pw-of-the-entry';

const short = (count: number): Buffer => Buffer.from([count >> 8, count & 0xff]);
const int = (count: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(count);
  return bytes;
};
const text = (value: string): Buffer => Buffer.concat([short(Buffer.byteLength(value)), Buffer.from(value)]);
const value = (bytes: Buffer): Buffer => Buffer.concat([int(bytes.length), bytes]);
const all = (...parts: readonly Buffer[]): Buffer => Buffer.concat(parts);

const frame = (op: number, body: Buffer = Buffer.alloc(0), flags = 0): Buffer => all(Buffer.from([0x84, flags, 0, 0, op]), int(body.length), body);
const VOID = frame(8, int(1));
const READY = frame(2);
const fault = (code: number, said: string, more: Buffer = Buffer.alloc(0)): Buffer => frame(0, all(int(code), text(said), more));
const wants = (authenticator: string): Buffer => frame(3, text(authenticator));
/** Rows of one table: the columns as name and type, and then the count of rows with their bytes. */
const rows = (columns: readonly Buffer[], count: number, data: Buffer, flags = 1): Buffer =>
  frame(8, all(int(2), int(flags), int(columns.length), ...(flags === 3 ? [value(Buffer.from('page'))] : []), text('p'), text('t'), ...columns, int(count), data));
const column = (name: string, ...type: readonly Buffer[]): Buffer => all(text(name), ...type);
const INT = short(9);

const OPTIONS = 5;
const STARTUP = 1;
const LOGIN = 15;
const QUERY = 7;

interface Script {
  readonly supported?: Buffer;
  readonly startup?: Buffer;
  readonly login?: Buffer;
  readonly use?: Buffer;
  readonly answer?: Buffer;
  /** Sends the frame as it is, without the number of the question in it. */
  readonly raw?: boolean;
}

interface Server {
  readonly stream: Duplex;
  readonly ops: number[];
  readonly statements: string[];
  sent(): Buffer;
}

const toStatement = ({ use, answer }: Script, statement: string): Buffer => (statement.startsWith('USE ') ? (use ?? frame(8, all(int(3), text('p')))) : (answer ?? VOID));

function server(script: Script): Server {
  const ops: number[] = [];
  const statements: string[] = [];
  const bytes: Buffer[] = [];
  const byOp: Readonly<Record<number, () => Buffer>> = {
    [OPTIONS]: () => script.supported ?? frame(6, all(short(1), text('CQL_VERSION'), short(1), text('3.4.7'))),
    [STARTUP]: () => script.startup ?? wants('org.apache.cassandra.auth.PasswordAuthenticator'),
    [LOGIN]: () => script.login ?? frame(16, int(-1)),
    [QUERY]: () => toStatement(script, statements.at(-1) as string),
  };
  const stream = new Duplex({
    read: () => undefined,
    write: (asked: Buffer, _encoding, done) => {
      bytes.push(asked);
      ops.push(asked[4]);
      if (asked[4] === QUERY) {
        statements.push(asked.subarray(13, 13 + asked.readInt32BE(9)).toString());
      }
      const answer = Buffer.from(byOp[asked[4]]());
      if (script.raw !== true) {
        asked.copy(answer, 2, 2, 4);
      }
      stream.push(answer);
      done();
    },
  });
  return { stream, ops, statements, sent: () => Buffer.concat(bytes) };
}

const entry = (over: Partial<BuiltDbConnection> = {}): BuiltDbConnection => ({ user: 'app', password: PASSWORD, ...over }) as BuiltDbConnection;

interface Ended {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function asked(of: Server, query = 'SELECT 1', connection = entry()): Promise<Ended> {
  const session = CASSANDRA_CLIENT.session(of.stream);
  await session.greet();
  const end = await session.run(connection, query);
  assert.ok('text' in end);
  return end.text;
}

const answered = (answer: Buffer): Promise<Ended> => asked(server({ startup: READY, answer }));
const dataOf = (stdout: string): string => stdout.slice(stdout.indexOf('"data":[') + 8, stdout.lastIndexOf('],"rows"'));

test('the_password_goes_only_to_a_cassandra_that_asks_for_a_user_and_a_password', async () => {
  const marshal = 'org.apache.cassandra.auth.';
  for (const name of [`${marshal}PasswordAuthenticator`, `${marshal}MutualTlsWithPasswordFallbackAuthenticator`]) {
    const of = server({ startup: wants(name) });
    assert.equal((await asked(of)).exitCode, 0, name);
    assert.deepEqual(of.ops, [OPTIONS, STARTUP, LOGIN, QUERY]);
    assert.ok(of.sent().includes(`\0app\0${PASSWORD}`));
  }
  const without = server({ startup: READY });
  assert.equal((await asked(without)).exitCode, 0);
  assert.deepEqual(without.ops, [OPTIONS, STARTUP, QUERY], 'a server without a login is sent none');
  assert.ok(!without.sent().includes(PASSWORD));

  for (const name of [`${marshal}MutualTlsAuthenticator`, 'com.datastax.bdp.cassandra.auth.DseAuthenticator', `${marshal}PasswordAuthenticator.Other`, `${marshal}PasswordAuthenticator\n`, '']) {
    const of = server({ startup: wants(name) });
    assert.match((await asked(of)).stderr, /No password was sent/, name);
    assert.deepEqual(of.ops, [OPTIONS, STARTUP], name);
  }
  for (const supported of [frame(6, short(0)), READY, fault(0x0a, 'no'), all(Buffer.from('HTTP/1.1 400 Bad Request\r\n\r\n'))]) {
    const of = server({ supported });
    await assert.rejects(asked(of), DbLinkError);
    assert.deepEqual(of.sent(), Buffer.from([4, 0, 0, 1, OPTIONS, 0, 0, 0, 0]), 'the greeting has nothing of the entry in it');
  }
});

test('a_login_or_a_keyspace_that_fails_ends_before_the_statement', async () => {
  for (const login of [fault(0x0100, 'Provided username app and/or password are incorrect'), frame(14, int(-1)), READY]) {
    const of = server({ login });
    const { exitCode, stderr } = await asked(of);
    assert.equal(exitCode, 1);
    assert.doesNotMatch(stderr, /app/, 'the text of the server names the user');
    assert.deepEqual(of.statements, []);
  }
  const gone = server({ use: fault(0x2200, "Keyspace 'Shop' does not exist") });
  assert.match((await asked(gone, 'SELECT 1', entry({ database: 'Shop' }))).stderr, /'Shop' does not exist.*letters/);
  assert.deepEqual(gone.statements, ['USE "Shop"'], 'a keyspace is not another one in small letters');
  const odd = server({});
  assert.equal((await asked(odd, 'SELECT 1', entry({ database: 'a"; DROP' }))).exitCode, 1);
  assert.deepEqual([odd.statements, odd.sent().includes(PASSWORD)], [[], false], 'a name with a quote is not put into USE');
});

test('the_keyspace_with_the_password_hashes_is_reached_neither_by_a_statement_nor_by_the_entry', async () => {
  for (const query of ['SELECT * FROM system_auth.roles', 'select * from SYSTEM_AUTH . roles', 'SELECT * FROM "system_auth"./* */roles', 'USE System_Auth', 'DESCRIBE KEYSPACE system_auth', 'SELECT * FROM system."prepared_statements"', 'SELECT * FROM System_Traces.events', 'SELECT * FROM system_views.queries', '  ']) {
    const of = server({});
    assert.notEqual(CASSANDRA_CLIENT.refuseQuery(query), undefined, query);
    assert.equal((await asked(of, query)).exitCode, 1, query);
    assert.deepEqual(of.ops, [OPTIONS], query);
  }
  for (const database of ['system_auth', 'SYSTEM_auth', 'system_traces', 'system_views']) {
    const of = server({});
    assert.ok(!isCassandraKeyspace(database));
    assert.equal((await asked(of, 'SELECT * FROM roles', entry({ database }))).exitCode, 1);
    assert.deepEqual(of.ops, [OPTIONS]);
  }
  assert.equal(CASSANDRA_CLIENT.refuseQuery('SELECT * FROM system.local'), undefined);
  assert.deepEqual(['shop', 'Shop_2', 'a b', 'a/b', 'x'.repeat(49)].map(isCassandraKeyspace), [true, true, false, false, false]);
});

test('a_statement_that_reads_as_a_comment_is_refused', () => {
  ['-- shows the orders\rDROP TABLE shop.orders', 'SELECT a /* \u202e */ FROM p.t'].forEach((cql) => assert.ok(CASSANDRA_CLIENT.refuseQuery(cql), JSON.stringify(cql)));
  assert.equal(CASSANDRA_CLIENT.refuseQuery('-- shows the orders\r\nSELECT a FROM shop.orders'), undefined);
});

test('an_entry_names_one_cassandra_and_a_keyspace_without_logins', () => {
  const addressed = (stored: string) => bridgedDbConnection('cassandra', stored, 'shop', 'container');
  for (const [stored, why] of Object.entries({ 'cassandra://a:b@h/system%5Fauth': /keeps logins/, 'cassandra://a:b@h,h2/shop': /list of hosts/, 'cassandra://a:b@h?tls=false': /only be true/, 'http://a:b@h': /cassandra:\/\//, 'cassandra://h/shop': /no user/ })) {
    const connection = addressed(stored);
    assert.match(connection.ok ? 'it was accepted' : connection.sentence, why, stored);
  }
  const good = addressed('cassandra://a:b@h/shop?tls=true');
  assert.ok(good.ok && entryTlsOf('cassandra', good.settings) === 'required');
});

test('every_type_is_read_as_the_server_wrote_it', async () => {
  assert.deepEqual(dataOf((await answered(EVERY_TYPE)).stdout).split(',\n'), EVERY_TYPE_ROWS);
  assert.deepEqual(dataOf((await answered(VECTORS)).stdout).split(',\n'), VECTOR_ROWS);

  const custom = (name: string): Buffer => all(short(0), text(name));
  const bytes = value(Buffer.from([1, 2]));
  const strange = ['com.example.SomeType', 'org.apache.cassandra.db.marshal.VectorType(com.example.SomeType , 2)', 'com.example.Odd(a=>b)'];
  const { stdout } = await answered(rows([...strange.map((name) => column('same', custom(name))), column('n', short(14))], 1, all(bytes, bytes, bytes, value(Buffer.alloc(5000, 1)))));
  const [first, , , huge] = (JSON.parse(stdout) as { data: unknown[][] }).data[0];
  assert.deepEqual(first, { $base64: 'AQI=' });
  assert.equal(stdout.split('{"$base64":"AQI="}').length, 4);
  assert.deepEqual(huge, { $base64: Buffer.alloc(5000, 1).toString('base64') }, 'a number of thousands of digits is not worked out');
});

test('what_comes_with_an_answer_is_told_and_is_not_taken_for_a_part_of_it', async () => {
  const extras = all(Buffer.alloc(16, 7), short(1), text('reads many partitions'), short(1), text('key'), value(Buffer.from('payload')));
  const plain = rows([column('id', INT), column('id', INT)], 1, all(value(int(7)), int(-1)), 3);
  const told = await answered(frame(8, all(extras, plain.subarray(9)), 0x0e));
  assert.equal(told.stdout, '{"meta":[{"name":"id","type":"int"},{"name":"id","type":"int"}],"data":[[7,null]],"rows":1}\n');
  assert.match(told.stderr, /more rows[^]*reads many partitions/);

  const timeout = await answered(fault(0x1100, 'received only 0 responses', all(short(1), int(0), int(1), text('SIMPLE'))));
  assert.deepEqual([timeout.exitCode, timeout.stdout, timeout.stderr], [1, '', 'Write timeout: received only 0 responses. The write may have been done all the same.']);
  const made = await answered(frame(8, all(int(5), text('CREATED'), text('TABLE'), text('p'), text('t'))));
  assert.equal(made.stdout, '{"ok":true,"change":"CREATED","target":"TABLE","keyspace":"p","name":"t"}\n');
});

test('an_answer_that_lies_about_its_size_or_shape_ends_at_a_limit', async () => {
  const one = (type: Buffer, bytes: Buffer): Buffer => rows([column('x', type)], 1, bytes);
  const inClass = (name: string): Buffer => all(short(0), text(`org.apache.cassandra.db.marshal.${name}`));
  const declares = (length: number): Buffer => all(Buffer.from([0x84, 0, 0, 0, 8]), int(length));
  const wide = all(short(0x31), short(60_000), Buffer.concat(Array.from({ length: 60_000 }, () => INT)));
  const lies: Readonly<Record<string, Buffer>> = {
    'a huge frame': declares(2_000_000_000), 'a frame below zero': declares(-1), 'more rows than there are': rows([column('x', INT)], 2, value(int(1))),
    'endless rows without a column': rows([], 2_000_000_000, Buffer.alloc(0)), 'rows below zero': rows([column('x', INT)], -5, Buffer.alloc(0)),
    'a value behind the end': one(INT, all(int(2_000_000), Buffer.alloc(4))), 'a number of a wrong length': one(INT, value(Buffer.alloc(3))),
    'a huge list': one(all(short(0x20), INT), value(int(2_000_000_000))), 'a list with a rest': one(all(short(0x20), INT), value(all(int(0), int(1)))),
    'a deep type': one(all(...Array.from({ length: 5_000 }, () => short(0x20)), INT), int(-1)), 'short values of a wide type': rows([column('x', wide)], 9, Buffer.concat(Array.from({ length: 9 }, () => value(int(-1))))),
    'long names of an own type in every row': rows([column('x', all(short(0x30), text('p'), text('t'), short(1), text('\u0001'.repeat(60_000)), INT))], 200, Buffer.concat(Array.from({ length: 200 }, () => value(int(-1))))),
    'a huge vector': one(inClass('VectorType(org.apache.cassandra.db.marshal.FloatType , 999999999)'), value(Buffer.alloc(4))), 'a vector of nothing': one(inClass('VectorType()'), value(Buffer.alloc(4))),
    'a type without a name': one(inClass('UserType(p)'), value(Buffer.alloc(4))), 'a deep class': one(inClass(`${'ListType('.repeat(5_000)}x`), int(-1)),
    'an unknown type': one(short(0x7f), int(-1)), 'a prepared statement': frame(8, all(int(4), text('id'))), 'compressed bytes': frame(8, int(1), 0x01), 'no answer to a statement': READY,
  };
  for (const [what, answer] of Object.entries(lies)) {
    await assert.rejects(answered(answer), DbLinkError, what);
  }
  const supported = frame(6, all(short(1), text('CQL_VERSION'), short(0)));
  supported[3] = 1;
  const greeted = (at: number, byte: number): Promise<void> => {
    const shown = Buffer.from(supported);
    shown[at] = byte;
    return CASSANDRA_CLIENT.session(server({ supported: shown, raw: true }).stream).greet();
  };
  await greeted(3, 1);
  for (const [what, at, byte] of [['the answer to another question', 3, 9], ['another version', 0, 0x85], ['a question in place of an answer', 0, 0x04]] as const) {
    await assert.rejects(greeted(at, byte), DbLinkError, what);
  }
});
