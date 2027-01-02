'use strict';
// The legs of ClickHouse, which the extension asks itself (issue #519, step 3). They run in the road rig on Linux (`bridged-db-road-itest.cjs clickhouse`) and, on Windows, against a server inside WSL
// (`bridged-mongo-windows-itest.cjs`).
//
// `kit.clickhouse` says where the two servers are as the bridge's server sees them: `ch` takes TLS, with a self-signed certificate; `ch-plain` has none there and is version 24.8.
// `kit.reach(server)` is a port of this computer that leads to one, and `kit.clickhouseTables(name)` is what its log tables hold. Its log names the user of every login that failed.
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { Duplex } = require('node:stream');
const { need, told, answered } = require('./dbRoadKit.cjs');
const { holdsWord } = require('./dbRoadLeaks.cjs');
const { load } = require('./dbRoadProduct.cjs');
const { USER } = require('./dbRoadServers.cjs');
const { until, wait } = require('./dbRoadTool.cjs');

const SERVERS = ['ch', 'ch-plain'];
const FIND = 'SELECT big FROM c WHERE id = 1';
/** A number that a JavaScript number cannot hold. */
const BIG = '9007199254740993';

const mark = (what) => `${what}_${crypto.randomBytes(4).toString('hex')}`;
const storedFor = (kit, server, given) => kit.stored('clickhouse', { ...kit.clickhouse[server], ...given });
const ask = (kit, server, name, { query = FIND, accepts, stored, ...given } = {}) => kit.ask({ name, dbType: 'clickhouse', stored: stored ?? storedFor(kit, server, given), query, accepts });

/** What the person is asked before a password goes out: about the first certificate of `ch`, about no TLS of `ch-plain`. */
const questions = (result) => [...result.told.changed.map(({ trust }) => trust), ...result.told.plain.map(({ allow }) => allow)];

/** The first query of an entry is refused, and the person allows it. */
async function allowed(kit, server, name, given) {
  const first = await ask(kit, server, name, given);
  need(!answered(first) && kit.window.generalOnly(first, name) && questions(first).length === 1, `${server}: the person was not asked before the password goes out: ${told(first)}`);
  questions(first)[0]();
}

/** Each leg on both servers, side by side; it fails with what is wrong on each. */
async function onBoth(run) {
  const ended = await Promise.allSettled(SERVERS.map(run));
  const wrong = ended.flatMap(({ reason }) => (reason === undefined ? [] : [reason.message]));
  need(wrong.length === 0, wrong.join('; '));
  return ended.map(({ value }) => value);
}

/** 1. Both servers answer, a large number keeps its digits, and a value written through the road is there. */
async function answers(kit) {
  const facts = await onBoth(async (server) => {
    const name = `clickhouse answer ${server}`;
    await allowed(kit, server, name);
    const result = await ask(kit, server, name);
    need(answered(result) && result.body.stdout.includes(BIG), `${server} did not answer: ${told(result)}`);
    const word = mark('x');
    const wrote = await ask(kit, server, name, { query: `INSERT INTO written VALUES ('${word}')` });
    const read = await ask(kit, server, name, { query: `SELECT word FROM written WHERE word = '${word}' FORMAT TSV` });
    need(answered(wrote) && answered(read) && read.body.stdout === `${word}\n`, `${server}: a value was not written and read: ${told(wrote)} ${told(read)}`);
    return `${server} ${result.ms} ms`;
  });
  return `answered with ${BIG}: ${facts.join(', ')}; a value was written and read on both`;
}

/** 1, its control: the user's right to sign in is the password. */
async function wrongWord(kit) {
  await onBoth(async (server) => {
    const [name, given] = [`clickhouse wrong word ${server}`, { word: 'Another-519-word' }];
    await allowed(kit, server, name, given);
    const result = await ask(kit, server, name, given);
    need(result.status === 200 && result.body.exitCode !== 0 && result.body.stderr === 'ClickHouse refused the login of the entry, so the query did not run.', `${server} did not refuse a wrong password by itself: ${told(result)}`);
  });
  return `${SERVERS.join(' and ')} refused a wrong password`;
}

/** 2. A table without its database is looked for in the database of the entry: the same query of an entry with another database does not find it. */
async function ownDatabase(kit) {
  await onBoth(async (server) => {
    const [name, other] = [`clickhouse database ${server}`, `clickhouse other database ${server}`];
    await Promise.all([allowed(kit, server, name), allowed(kit, server, other, { database: 'default' })]);
    const [found, lost] = [await ask(kit, server, name), await ask(kit, server, other, { database: 'default' })];
    need(answered(found) && found.body.stdout.includes(BIG), `${server}: the table was not found in the entry's database: ${told(found)}`);
    need(!answered(lost) && lost.body.stderr?.includes('UNKNOWN_TABLE'), `${server}: no control: an entry with another database found it: ${told(lost)}`);
  });
  return `${SERVERS.join(' and ')}: a table without its database is found in the entry's (an entry with another one does not find it)`;
}

/** 3. Before the person's word no login is tried: with the checkbox off, and with it on until this server is allowed. The user is a name of its own, so the server's log says whether anybody tried. */
async function noLoginBefore(kit) {
  await onBoth(async (server) => {
    const [name, user] = [`clickhouse checkbox ${server}`, mark('nobody')];
    const off = await ask(kit, server, name, { user, accepts: false });
    need(!answered(off) && kit.window.generalOnly(off, name) && off.told.setting.join() === name, `${server}: with the checkbox off: ${told(off)}`);
    const beforeWord = await ask(kit, server, name, { user });
    await wait(1_000);
    need(!answered(beforeWord) && questions(beforeWord).length === 1 && !(await kit.logHas(server, user, 0)), `${server}: a login was tried before the person's word: ${told(beforeWord)}`);
    questions(beforeWord)[0]();
    await ask(kit, server, name, { user });
    need(await kit.logHas(server, user), `${server}: no control: with the person's word its log holds no login attempt either`);
  });
  return `${SERVERS.join(' and ')}: no login before the person's word (after it there is one)`;
}

/** 4. `https://` at a server without TLS: refused, and nobody is asked to allow it. That a login there is in the log is leg 3's control. */
async function mustHaveTls(kit) {
  const [name, user] = ['clickhouse must have tls', mark('nobody')];
  const refused = await ask(kit, 'ch-plain', name, { stored: storedFor(kit, 'ch-plain', { user }).replace('clickhouse:', 'https:') });
  await wait(1_000);
  need(!answered(refused) && kit.window.generalOnly(refused, name) && questions(refused).length === 0 && !(await kit.logHas('ch-plain', user, 0)), `https:// without TLS: ${told(refused)}`);
  return 'ch-plain: refused, no login was tried, and the person was not asked to allow it';
}

/** The bytes that the product's own client writes for `query`. The query is put in afterwards, so this works for one that the client refuses. */
async function requestFor(kit, query) {
  const { CLICKHOUSE_CLIENT } = load('clickhouseClient.js');
  const sent = [];
  const nobody = new Duplex({
    read: () => undefined,
    write(chunk, _encoding, done) {
      sent.push(chunk);
      done();
      this.destroy();
    },
  });
  const body = Buffer.from(query);
  await CLICKHOUSE_CLIENT.session(nobody).run({ user: USER, password: kit.rig.word, database: 'rig' }, 'q'.repeat(body.length)).catch(() => undefined); // the connection ends without an answer
  const request = Buffer.concat(sent);
  return Buffer.concat([request.subarray(0, request.length - body.length), body]).toString('latin1');
}

/** Everything that a server answers to `request`, sent as it stands but for the word that the connection ends after it. */
async function answerTo(kit, server, request) {
  const { startTls } = load('dbCertProbe.js');
  const plain = net.connect(await kit.reach(kit.clickhouse[server]), '127.0.0.1');
  plain.on('error', () => undefined);
  plain.setTimeout(60_000, () => plain.destroy());
  try {
    const stream = server === 'ch' ? (await startTls(plain, { host: server, timeoutMs: 15_000, signals: [] })).socket : plain;
    stream.write(Buffer.from(request.replace('\r\n', '\r\nConnection: close\r\n'), 'latin1'));
    const parts = [];
    for await (const part of stream) {
      parts.push(part);
    }
    return Buffer.concat(parts).toString('latin1');
  } finally {
    plain.destroy();
  }
}

const isGood = (answer) => answer.startsWith('HTTP/1.1 200 ');

/** 5. A query that fails after 23 MB of rows is an error with no row in it. The control: with `wait_end_of_query=0` the same request is answered 200, with rows. */
const LATE = 'SELECT number, throwIf(number=4000000) FROM numbers(5000000) SETTINGS max_block_size=65536 FORMAT CSV';
async function lateError(kit) {
  const facts = await onBoth(async (server) => {
    const name = `clickhouse late error ${server}`;
    await allowed(kit, server, name);
    const result = await ask(kit, server, name, { query: LATE });
    need(result.status === 200 && result.body.exitCode === 1 && result.body.stdout === '' && result.body.stderr.includes('FUNCTION_THROW_IF_VALUE_IS_NON_ZERO'), `${server}: a late error was not told as one: ${told(result)}`);
    const request = await requestFor(kit, LATE);
    const control = await answerTo(kit, server, request.replace('wait_end_of_query=1', 'wait_end_of_query=0'));
    need(isGood(control) && control.length > 20_000_000, `${server}: no control: without waiting for its end the query gave ${control.length} bytes and ${control.slice(0, 30)}`);
    return `${server} (without it: 200 and ${Math.round(control.length / 1e6)} MB)`;
  });
  return `an error and no row: ${facts.join(', ')}`;
}

const SPELLINGS = ['Authorization', 'X-ClickHouse-Key', 'x-clickhouse-key', 'X-CLICKHOUSE-KEY', 'X_ClickHouse_Key', ' X-ClickHouse-Key', 'X-ClickHouse-Key:'];
/** `Host` is the function's own control: it is given back. */
const HEADERS = `SELECT ${[...SPELLINGS, 'Host'].map((name) => `getClientHTTPHeader('${name}')`).join(', ')} SETTINGS allow_get_client_http_header=1 FORMAT TSV`;

/** The login as HTTP Basic has it: the word in it stands in another place than in its own base64. */
const basicOf = (kit) => Buffer.from(`${USER}:${kit.rig.word}`).toString('base64');
const holds = (kit, text) => holdsWord(text, kit.secret(USER)) || text.includes(basicOf(kit));

/** 6. The password is not given back: the client refuses the function that reads headers, and a request that gets past this has nothing for it to read. The control is the same request with HTTP Basic. */
async function headers(kit) {
  const facts = await onBoth(async (server) => {
    const name = `clickhouse headers ${server}`;
    await allowed(kit, server, name);
    const refused = await ask(kit, server, name, { query: HEADERS });
    need(!answered(refused) && JSON.stringify(refused.body).includes('getClientHTTPHeader cannot be used'), `${server}: the client did not refuse the function: ${told(refused)}`);
    const request = await requestFor(kit, HEADERS);
    const answer = await answerTo(kit, server, request);
    need(isGood(answer) && answer.includes('localhost'), `${server}: not measured: the function did not read the headers: ${answer.slice(0, 600)}`);
    need(!holds(kit, answer), `${server}: the function gave the password back`);
    const basic = request.replace(/X-ClickHouse-User: .*\r\nX-ClickHouse-Key: .*\r\n/, () => `Authorization: Basic ${basicOf(kit)}\r\n`);
    need(basic !== request, 'no control: the client has other headers than the rig knows');
    const control = await answerTo(kit, server, basic);
    need(isGood(control) && (server === 'ch' || holds(kit, control)), `${server}: no control: HTTP Basic was not given back: ${control.slice(0, 600)}`);
    return `${server} gives ${holds(kit, control) ? 'the password' : 'nothing'} back after HTTP Basic`;
  });
  return `the function is refused, and past that it finds no password in the client's own headers (${facts.join(', ')})`;
}

/** 7. The server starts again with a new certificate: refused, the person asked, and good again after their click. */
async function renewed(kit) {
  const name = 'clickhouse answer ch';
  await kit.rig.tool.must(['restart', kit.rig.containers.ch]);
  const refused = await until(async () => {
    const result = await ask(kit, 'ch', name);
    return result.told.changed.length === 1 || answered(result) ? result : undefined;
  }, 60_000, 1_000);
  need(refused !== undefined && !answered(refused), `the new certificate was not refused with a notice: ${refused === undefined ? 'no answer' : told(refused)}`);
  refused.told.changed[0].trust();
  const after = await ask(kit, 'ch', name);
  need(answered(after) && after.body.stdout.includes(BIG), `after "Trust" the query did not work: ${told(after)}`);
  return 'ch: the new certificate refused with a notice; after "Trust" the query works';
}

/** The names of the log tables in `dump` whose rows hold what `found` looks for. */
const tablesWith = (dump, found) => dump.split(/^TABLE /m).filter(found).map((part) => part.slice(0, part.indexOf('\n')));

/** 8. After all the legs: no log, no log table and no file of the window holds the password. The control is a word in a query, which is in both tables and in the log. */
async function kept(kit) {
  const facts = await onBoth(async (server) => {
    const word = mark('control');
    await answerTo(kit, server, await requestFor(kit, `SELECT '${word}', query, http_user_agent FROM system.processes FORMAT TSV`)).then((answer) =>
      need(isGood(answer) && answer.includes(word) && !holds(kit, answer), `${server}: its list of queries holds the password, or was not read`));
    const [tables, log] = [await kit.clickhouseTables(server), await kit.rig.tool.logs(kit.rig.containers[server])];
    const seen = tablesWith(tables, (part) => part.includes(word));
    need(seen.includes('query_log') && seen.includes('text_log') && log.includes(word), `${server}: no control: a word of a query is in ${seen.join(', ') || 'no table'}, and ${log.includes(word) ? '' : 'not '}in the log`);
    const bad = [...tablesWith(tables, (part) => holds(kit, part)), ...(holds(kit, log) ? ['its log'] : [])];
    need(bad.length === 0, `${server}: the password is in ${bad.join(', ')}`);
    return `${server}: ${tablesWith(tables, (part) => part !== '').length} log tables and its log of ${Math.round(log.length / 1e3)} KB`;
  });
  return `the password is in none of ${facts.join('; ')}; nor in any of ${filesWithout(kit)} files of the window`;
}

/** How many files the window wrote, none of them with the password. */
function filesWithout(kit) {
  const files = fs.readdirSync(kit.at.storageDir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name));
  const bad = files.filter((file) => holds(kit, fs.readFileSync(file, 'latin1')));
  need(files.length > 0 && bad.length === 0, `of ${files.length} files the password is in ${bad.map((file) => path.basename(file)).join(', ')}`);
  return files.length;
}

const LEGS = [
  ['clickhouse-answers', answers], ['clickhouse-wrong-word', wrongWord], ['clickhouse-own-database', ownDatabase], ['clickhouse-no-login-before', noLoginBefore], ['clickhouse-must-have-tls', mustHaveTls],
  ['clickhouse-late-error', lateError], ['clickhouse-headers', headers],
].map(([id, run]) => ({ id, run }));

/** The `ssh` of this road, by its arguments: a program of the extension that an argument could be seen in. */
const ROAD = { pattern: /-W ch(?:-plain)?:/, words: "the road's ssh" };

module.exports = { filesWithout, mark, questions, LEGS, RENEWED: { id: 'clickhouse-renewed', run: renewed }, KEPT: { id: 'clickhouse-kept-nowhere', run: kept }, ROAD };
