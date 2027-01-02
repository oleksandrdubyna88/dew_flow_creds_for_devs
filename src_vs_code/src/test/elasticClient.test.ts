import * as assert from 'node:assert/strict';
import * as net from 'node:net';
import { after, test } from 'node:test';
import { bridgedDbAddress } from '../bridgedDbAddress';
import { type BuiltDbConnection, bridgedDbConnection, entryTlsOf } from '../bridgedDbProfile';
import { DbLinkError } from '../dbLink';
import type { DbOwnSession, OwnEnd } from '../dbOwnRoad';
import { ELASTIC_CLIENT } from '../elasticClient';

/** The extension's own Elasticsearch client against a scripted server (issue #519, step 3): who gets the login, what is sent, and what the agent is told. */

const ENTRY = { user: 'üser', password: 'pw-of-the-entry:ж' } as unknown as BuiltDbConnection;
const LOGIN = Buffer.from('üser:pw-of-the-entry:ж', 'utf8').toString('base64');

const answer = (status: number, body: string, ...headers: readonly string[]): string => [`HTTP/1.1 ${status} X`, ...headers, `Content-Length: ${Buffer.byteLength(body)}`, '', body].join('\r\n');
/** As 9.6.0 sends it; 6.8.23 has the first one only, without the comma. */
const ASKS = answer(401, '{}', 'WWW-Authenticate: Basic realm="security", charset="UTF-8"', 'WWW-Authenticate: Bearer realm="security"', 'WWW-Authenticate: ApiKey');
const VERSION = '{"cluster_name": "c", "version": {"number": "8.17.0"}}';

const servers: net.Server[] = [];
const sockets: net.Socket[] = [];
after(() => {
  sockets.forEach((socket) => socket.destroy());
  servers.forEach((server) => server.close());
});

interface World {
  readonly session: DbOwnSession;
  /** Everything the server got. */
  got(): string;
}

/** A server that gives its answers in order, one to each request, and ends the connection after the last when `ends`. */
async function world(answers: readonly string[], ends = false): Promise<World> {
  const left = [...answers];
  const got: Buffer[] = [];
  const server = net.createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      got.push(chunk);
      socket.write(left.shift() ?? '');
      if (ends && left.length === 0) {
        socket.end();
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const stream = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
  sockets.push(stream);
  return { session: ELASTIC_CLIENT.session(stream), got: () => Buffer.concat(got).toString('utf8') };
}

async function asked(query: string, said: string, ends = false): Promise<Extract<OwnEnd, { text: unknown }>['text'] & { readonly got: string }> {
  const w = await world([ASKS, said], ends);
  await w.session.greet();
  const end = await w.session.run(ENTRY, query);
  assert.ok('text' in end);
  return { ...end.text, got: w.got() };
}

test('only_an_elasticsearch_is_greeted_and_the_greeting_has_no_login_in_it', async () => {
  const good = [ASKS, answer(401, '', 'www-authenticate: Basic realm="security" charset="UTF-8"'), answer(200, VERSION)];
  for (const said of good) {
    const w = await world([said]);
    await w.session.greet();
    assert.equal(w.session.isOver?.(), false);
    assert.match(w.got(), /^GET \/ HTTP\/1\.1\r\n/);
    assert.doesNotMatch(w.got(), /authorization/i);
  }
  const closing = await world([answer(200, VERSION, 'Connection: close')]);
  await closing.session.greet();
  assert.ok(closing.session.isOver?.(), 'the login must not go to another connection');
});

test('another_server_than_an_elasticsearch_is_not_greeted', async () => {
  const others = [
    answer(200, '{"cluster_name": "c", "version": {"number": "2.19.0", "distribution": "opensearch"}}'), answer(401, '', 'WWW-Authenticate: Basic realm="OpenSearch Security"'), answer(401, '{}'), answer(200, '<html>'), answer(200, '[]'),
    answer(302, VERSION, 'Location: http://other/'), answer(503, VERSION), 'SSH-2.0-x\r\n', `HTTP/1.1 401 X\r\n${'WWW-Authenticate: Basic realm="security"\r\n'.repeat(1_000)}\r\n`,
  ];
  for (const said of others) {
    await assert.rejects((await world([said])).session.greet(), DbLinkError, said.slice(0, 120));
  }
});

test('the_server_gets_the_text_that_the_person_read_and_the_login_as_utf8', async () => {
  const body = '{"n": 9007199254740993,  "d": 1.50, "s": "ü \\u00fc"}';
  const { got, exitCode, stdout } = await asked(`put /orders/_doc/a%2Fb?refresh=true\n${body}`, answer(201, '{"n":9007199254740993}'));
  const [, sent] = got.split('\r\n\r\nPUT ');
  assert.equal(sent, `/orders/_doc/a%2Fb?refresh=true HTTP/1.1\r\nHost: localhost\r\nAuthorization: Basic ${LOGIN}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  assert.deepEqual([exitCode, stdout], [0, '{"n":9007199254740993}']);

  const bulk = await asked('POST /orders/_bulk\r\n{"delete": {"_id": "1"}}', answer(200, '{"errors":false,"items":[{"delete":{"status":200}}]}'));
  assert.match(bulk.got, /Content-Type: application\/x-ndjson\r\nContent-Length: 25\r\n\r\n\{"delete": \{"_id": "1"\}\}\n$/, 'without its last line end the last action is lost');
  assert.equal(bulk.exitCode, 0);

  const refused = await asked('GET /.security/_search', '');
  assert.equal(refused.exitCode, 1);
  assert.doesNotMatch(refused.got, /security|Authorization/, 'nothing is sent for a request that is not on the list');
});

test('a_bulk_that_failed_in_part_says_which_part_first_and_one_that_cannot_be_read_is_unknown', async () => {
  const bulk = 'POST /orders/_bulk\n{"delete": {"_id": "1"}}\n{"index": {"_id": "2"}}\n{}';
  const items = '{"items":[{"delete":{"_id":"1","status":200}},{"index":{"_id":"2","status":400,"error":{"type":"mapper_parsing_exception","reason":"failed to parse"}}}],"errors":true}';
  const partly = await asked(bulk, answer(200, items));
  assert.equal(partly.exitCode, 1);
  assert.match(partly.stdout, /^1 of 2 actions failed.*\nAction 2 \(index, _id "2"\): mapper_parsing_exception: failed to parse\n/);
  assert.match(partly.stderr, /^1 of 2 actions failed/);

  const nested = `{"errors":true,"items":[{"delete":{"_id":"1","error":{"type":${'['.repeat(100_000)}${']'.repeat(100_000)}}}}]}`;
  assert.match((await asked(bulk, answer(200, nested))).stderr, /^1 of 1 actions failed/);
  const late = await asked('DELETE /orders', answer(200, '{"acknowledged":false}'));
  assert.equal(late.exitCode, 1);
  assert.match(late.stderr, /not confirmed the change in time/);
  for (const page of ['<html>Sign in</html>', '{"error":"session expired"}']) {
    const proxy = await asked('PUT /orders/_doc/1\n{}', answer(200, page));
    assert.equal(proxy.exitCode, 1);
    assert.match(proxy.stderr, /not known whether the request was carried out/);
  }
  assert.equal((await asked('GET /_cat/count', answer(200, '1767301200 21:00:00 5\n'))).exitCode, 0);

  for (const said of ['{"took":1}', '{"errors":false', '']) {
    const { exitCode, stderr } = await asked(bulk, answer(200, said));
    assert.equal(exitCode, 1);
    assert.match(stderr, /not known which actions were carried out/);
  }
  await assert.rejects(asked(bulk, 'HTTP/1.1 200 OK\r\nContent-Length: 5000\r\n\r\n{"errors":false,"items":[]}', true), DbLinkError);
  await assert.rejects(asked(bulk, 'HTTP/1.1 200 OK\r\nContent-Length: 2000000000\r\n\r\n{'), DbLinkError);
});

test('only_a_status_of_success_is_one_and_a_refused_login_is_not_repeated_to_the_agent', async () => {
  const missing = await asked('GET /orders/_doc/1', answer(404, '{"found":false}'));
  assert.deepEqual([missing.exitCode, missing.stdout, missing.stderr], [1, '', '{"found":false}']);
  const moved = await asked('GET /orders/_doc/1', answer(307, '', 'Location: http://other/'));
  assert.equal(moved.exitCode, 1);
  const refused = await asked('GET /', answer(401, `Authorization: Basic ${LOGIN}`));
  assert.equal(refused.exitCode, 1);
  assert.match(refused.stderr, /refused the login/);
  assert.ok(!refused.stderr.includes(LOGIN));
});

test('an entry whose login or address Elasticsearch would read as another is refused before anything is sent', () => {
  const read = (stored: string) => bridgedDbConnection('elasticsearch', stored, 'logs', 'container');
  const good = read('https://app:p%3Aw%C3%A4@h:443/');
  assert.ok(good.ok);
  assert.deepEqual([good.user, good.password, good.port, entryTlsOf('elasticsearch', good.settings)], ['app', 'p:wä', '443', 'required']);
  const refusals = { 'http://a%3Ab:p@h': /":"/, 'http://a:p@h/_search': /must end after the host/, 'http://a:p@h?api_key=x': /"api_key"/, 'elasticsearch://a:p@h': /http:\/\//, 'http://h': /no user/ };
  for (const [stored, why] of Object.entries(refusals)) {
    const connection = read(stored);
    assert.match(connection.ok ? 'it was accepted' : connection.sentence, why, stored);
  }
  assert.equal(bridgedDbAddress('elasticsearch', 'https://a:p@h', 'logs')?.port, 9200);
});
