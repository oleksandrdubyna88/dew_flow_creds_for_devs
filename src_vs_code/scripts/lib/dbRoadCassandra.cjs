'use strict';
// The legs of Cassandra, which the extension asks itself (issue #519, step 3). They run in the road rig on Linux (`bridged-db-road-itest.cjs cassandra`); on
// Windows `SCRIPTED` runs against a scripted server inside WSL (`bridged-mongo-windows-itest.cjs`).
//
// `kit.cassandra` says where the two servers are as the bridge's server sees them: `ca` is version 5.0 and takes TLS only, with a self-signed certificate; `ca-plain` is version 4.1 and has none.
// Their audit log is in the container's own log: it names the user of every login, good or bad, and has every statement. `kit.cassandraFilesWith(server, text)` names a server's files that hold a text.
const net = require('node:net');
const { need, told, answered } = require('./dbRoadKit.cjs');
const { holdsWord } = require('./dbRoadLeaks.cjs');
const { load } = require('./dbRoadProduct.cjs');
const { MANY } = require('./dbRoadCassandraServers.cjs');
const { filesWithout, mark, questions } = require('./dbRoadClickhouse.cjs');
const { USER } = require('./dbRoadServers.cjs');
const { until, wait } = require('./dbRoadTool.cjs');

const SERVERS = ['ca', 'ca-plain'];
const FIND = 'SELECT big, long FROM c WHERE id = 1';
/** A bigint and a varint that a JavaScript number cannot hold. */
const DIGITS = '[[9007199254740993,123456789012345678901234567890]]';
const PAGE = 1000;
/** The last day a `date` can hold, as CQL writes it. */
const FAR_DAY = 4294967295;
/** The client's own sentence. */
const NO_LOGIN = 'The login failed (Authentication error). The statement was not sent.';

/** `given` is what the entry has in another way than the rig's own: its user, word or database, and `tls` after them. */
const ask = (kit, server, name, { query = FIND, accepts, tls = '', ...given } = {}) =>
  kit.ask({ name, dbType: 'cassandra', stored: `${kit.stored('cassandra', { ...kit.cassandra[server], ...given })}${tls}`, query, accepts });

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

const PREPARE = 0x09;
const TRACED = 0x02;

/** The product's own frames on `stream`, past the client and what it refuses: `{ login, run, prepare }`. `login` is the server's own text when it refuses, and `run(cql, true)` has the statement traced. */
async function framesOn(stream, user, word) {
  const { CassandraLink, CASSANDRA_OP, int, long, textMap } = load('cassandraWire.js');
  const { cassandraText } = load('cassandraAnswer.js');
  const { DbLink } = load('dbLink.js');
  const link = new DbLink(stream);
  let flags = 0;
  const wire = new CassandraLink({
    take: (count) => link.take(count),
    send(frame) {
      frame[1] |= flags;
      link.send(frame);
    },
  });
  await wire.ask(CASSANDRA_OP.startup, textMap({ CQL_VERSION: '3.0.0' }));
  const { op, body } = await wire.ask(CASSANDRA_OP.authResponse, long(`\0${user}\0${word}`));
  return {
    login: op === CASSANDRA_OP.error ? [body.int(), body.text()][1] : 'good',
    async run(cql, traced = false) {
      flags = traced ? TRACED : 0;
      return cassandraText(await wire.askLong(CASSANDRA_OP.query, Buffer.concat([long(cql), Buffer.from([0, 1, 0x04]), int(PAGE)])));
    },
    prepare: async (cql) => (await wire.ask(PREPARE, long(cql))).op === CASSANDRA_OP.result,
  };
}

/** What `work` comes to with a connection of the rig's own, which is closed after it. */
async function past(kit, server, work, { user = USER, word = kit.rig.word } = {}) {
  const { startTls } = load('dbCertProbe.js');
  const plain = net.connect(await kit.reach(kit.cassandra[server]), '127.0.0.1');
  plain.on('error', () => undefined);
  plain.setTimeout(60_000, () => plain.destroy());
  try {
    return await work(await framesOn(server === 'ca' ? (await startTls(plain, { host: server, timeoutMs: 15_000, signals: [] })).socket : plain, user, word));
  } finally {
    plain.destroy();
  }
}

/** 1. Both servers answer, large numbers keep their digits, and a value written through the road is there. */
async function answers(kit) {
  const facts = await onBoth(async (server) => {
    const name = `cassandra answer ${server}`;
    await allowed(kit, server, name);
    const result = await ask(kit, server, name);
    need(answered(result) && result.body.stdout.includes(DIGITS), `${server} did not answer: ${told(result)}`);
    const word = mark('x');
    const wrote = await ask(kit, server, name, { query: `INSERT INTO written (word) VALUES ('${word}')` });
    const read = await ask(kit, server, name, { query: `SELECT word FROM written WHERE word = '${word}'` });
    need(answered(wrote) && answered(read) && read.body.stdout.includes(`"data":[["${word}"]]`), `${server}: a value was not written and read: ${told(wrote)} ${told(read)}`);
    await ask(kit, server, name, { query: `INSERT INTO days (day) VALUES (${FAR_DAY})` });
    const day = await ask(kit, server, name, { query: `SELECT day FROM days WHERE day = ${FAR_DAY}` });
    need(answered(day) && day.body.stdout.includes(`"data":[[${FAR_DAY}]]`), `${server}: a day without a date is not read as it is written: ${told(day)}`);
    return `${server} ${result.ms} ms`;
  });
  return `answered with ${DIGITS}: ${facts.join(', ')}; a value was written and read on both`;
}

/** 1, its control: the user's right to sign in is the password. The server's own text names the user, and the agent is not given it. */
async function wrongWord(kit) {
  await onBoth(async (server) => {
    const [name, given] = [`cassandra wrong word ${server}`, { user: USER, word: 'Another-519-word' }];
    await allowed(kit, server, name, given);
    const result = await ask(kit, server, name, given);
    need(result.status === 200 && result.body.exitCode === 1 && result.body.stdout === '' && result.body.stderr === NO_LOGIN, `${server} did not refuse a wrong password by itself: ${told(result)}`);
    need(await kit.logHas(server, `LOGIN FAILURE; Provided username ${USER} `), `${server}: its log has no failed login of ${USER}`);
    const own = await past(kit, server, ({ login }) => login, given);
    need(own.includes(USER), `${server}: no control: its own text does not name the user: ${own}`);
  });
  return `${SERVERS.join(' and ')} refused a wrong password; the agent reads the client's sentence, and not the server's, which names the user`;
}

/** 2. A table without its keyspace is looked for in the keyspace of the entry: the same statement of an entry with another keyspace does not find it. */
async function ownKeyspace(kit) {
  await onBoth(async (server) => {
    const [name, other] = [`cassandra keyspace ${server}`, `cassandra other keyspace ${server}`];
    await Promise.all([allowed(kit, server, name), allowed(kit, server, other, { database: 'other' })]);
    const [found, lost] = [await ask(kit, server, name), await ask(kit, server, other, { database: 'other' })];
    need(answered(found) && found.body.stdout.includes(DIGITS), `${server}: the table was not found in the entry's keyspace: ${told(found)}`);
    need(!answered(lost) && lost.body.stderr?.includes('table c does not exist'), `${server}: no control: an entry with another keyspace found it: ${told(lost)}`);
  });
  return `${SERVERS.join(' and ')}: a table without its keyspace is found in the entry's (an entry with another one does not find it)`;
}

/** 3. Before the person's word no login is tried: with the checkbox off, and with it on until this server is allowed. The user is a name of its own, so the server's log says whether anybody tried. */
async function noLoginBefore(kit) {
  await onBoth(async (server) => {
    const [name, user] = [`cassandra checkbox ${server}`, mark('nobody')];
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

/** 4. `?tls=true` at a server without TLS: refused, and nobody is asked to allow it. That a login there is in the log is leg 3's control. */
async function mustHaveTls(kit) {
  const [name, user] = ['cassandra must have tls', mark('nobody')];
  const refused = await ask(kit, 'ca-plain', name, { user, tls: '?tls=true' });
  await wait(1_000);
  need(!answered(refused) && kit.window.generalOnly(refused, name) && questions(refused).length === 0 && !(await kit.logHas('ca-plain', user, 0)), `?tls=true without TLS: ${told(refused)}`);
  return 'ca-plain: refused, no login was tried, and the person was not asked to allow it';
}

/** 5. A partition with one row more than a page: the first page comes with the word that there can be more, and what the word advises gives the last row. */
async function moreRows(kit) {
  await onBoth(async (server) => {
    const name = `cassandra more rows ${server}`;
    await allowed(kit, server, name);
    const first = await ask(kit, server, name, { query: 'SELECT n FROM many WHERE part = 1' });
    need(answered(first) && first.body.stdout.endsWith(`"rows":${PAGE}}\n`) && first.body.stderr.startsWith('There can be more rows than these.'), `${server}: a full page was not told as one: ${told(first)}`);
    const rest = await ask(kit, server, name, { query: `SELECT n FROM many WHERE part = 1 AND n > ${PAGE}` });
    need(answered(rest) && rest.body.stdout.endsWith(`"data":[[${MANY}]],"rows":1}\n`) && rest.body.stderr === '', `${server}: the rest was not read, or has the word too: ${told(rest)}`);
    const pairs = [];
    for (const after of ['', ` AND a = 0 AND b > ${PAGE}`, ' AND a > 0']) {
      pairs.push(await ask(kit, server, name, { query: `SELECT a, b FROM pairs WHERE part = 1${after}` }));
    }
    const ends = [`[0,${PAGE}]],"rows":${PAGE}}\n`, `"data":[[0,${MANY}]],"rows":1}\n`, '"data":[[1,1]],"rows":1}\n'];
    need(pairs.every((one, at) => answered(one) && one.body.stdout.endsWith(ends[at])), `${server}: two clustering columns were not read to the end: ${pairs.map(told).join(' ')}`);
  });
  return `${SERVERS.join(' and ')}: ${PAGE} of ${MANY} rows with the word that there can be more, then the last one without it`;
}

const HASH = /\$2[abxy]\$\d\d\$[./\w]{53}/;
/** One statement for each place that the client closes, as the server takes it too. */
const CLOSED = {
  system_auth: 'SELECT role, salted_hash FROM System_Auth."roles"',
  system_traces: 'SELECT parameters FROM "system_traces".sessions',
  system_views: 'SELECT * FROM SYSTEM_VIEWS.clients',
  prepared_statements: 'SELECT query_string FROM system.Prepared_Statements',
};
const RUNNING = 'SELECT task FROM system_views.queries';

/** Whether the list of running statements shows the password of a `CREATE ROLE` while another connection runs it. */
async function seenRunning(kit, server, maker) {
  const word = mark('Running');
  return past(kit, server, async (watcher) => {
    for (let n = 0; n < 20; n += 1) {
      let over = false;
      const made = maker.run(`CREATE ROLE ${mark('running')} WITH PASSWORD = '${word}'`).finally(() => {
        over = true;
      });
      let seen = false;
      while (!over) {
        seen = (await watcher.run(RUNNING)).stdout.includes(word) || seen;
      }
      need((await made).exitCode === 0, `${server}: the role was not made`);
      if (seen) {
        return true;
      }
    }
    return false;
  });
}

/** What the closed places show to a connection that no client guards. */
const shownBy = (kit, server) => past(kit, server, async (wire) => {
  const [prepared, traced] = [mark('Prepared'), mark('Traced')];
  need(await wire.prepare(`CREATE ROLE ${mark('prepared')} WITH PASSWORD = '${prepared}'`), `${server}: the statement was not prepared`);
  await wire.run(`CREATE ROLE ${mark('traced')} WITH PASSWORD = '${traced}'`, true);
  const shows = async (place, found) => need(await until(async () => found((await wire.run(CLOSED[place])).stdout), 10_000), `${server}: no control: ${place} does not show it`);
  await shows('system_auth', (text) => HASH.test(text));
  await shows('system_traces', (text) => text.includes(traced)); // it is written after the answer
  await shows('system_views', (text) => text.includes(`"${USER}"`));
  await shows('prepared_statements', (text) => text.includes(prepared));
  if (server === 'ca') {
    need(await seenRunning(kit, server, wire), `${server}: no control: system_views.queries does not show a running statement`);
  }
  await wire.run('USE system_auth');
  need(HASH.test((await wire.run('SELECT salted_hash FROM roles')).stdout), `${server}: no control: in its keyspace the table of the logins is not found`);
});

/** 6. To a superuser the client still closes the places with password hashes and with the statements of others. The control is the same statement past the client. */
async function closedPlaces(kit) {
  await onBoth(async (server) => {
    const [name, inside] = [`cassandra closed ${server}`, `cassandra inside ${server}`];
    await allowed(kit, server, name);
    for (const [place, query] of Object.entries(CLOSED)) {
      const refused = await ask(kit, server, name, { query });
      need(!answered(refused) && JSON.stringify(refused.body).includes(`${place} cannot be used`), `${server}: the client did not refuse ${place}: ${told(refused)}`);
    }
    const within = await ask(kit, server, inside, { database: 'system_auth', query: 'SELECT salted_hash FROM roles' });
    need(!answered(within) && questions(within).length === 0 && !HASH.test(JSON.stringify(within.body)), `${server}: an entry with the keyspace of the logins: ${told(within)}`);
    await shownBy(kit, server);
  });
  return `${SERVERS.join(' and ')} refused ${Object.keys(CLOSED).join(', ')} and an entry in system_auth; past the client they show hashes and the passwords of a traced and a prepared CREATE ROLE, and on ca system_views.queries that of a running one`;
}

/** 7. The server starts again with a new certificate: refused, the person asked, and good again after their click. */
async function renewed(kit) {
  const name = 'cassandra answer ca';
  await kit.rig.tool.must(['restart', kit.rig.containers.ca]);
  const refused = await until(async () => {
    const result = await ask(kit, 'ca', name);
    return result.told.changed.length === 1 || answered(result) ? result : undefined;
  }, 240_000, 2_000);
  need(refused !== undefined && !answered(refused), `the new certificate was not refused with a notice: ${refused === undefined ? 'no answer' : told(refused)}`);
  refused.told.changed[0].trust();
  const after = await ask(kit, 'ca', name);
  need(answered(after) && after.body.stdout.includes(DIGITS), `after "Trust" the query did not work: ${told(after)}`);
  return 'ca: the new certificate refused with a notice; after "Trust" the query works';
}

/** The tables about its clients and its own settings, which are in no file. */
const ABOUT = ['clients', 'settings', 'system_properties'].map((name) => `SELECT * FROM system_views.${name}`);

/** 8. After all the legs: no log, no table, no file of the server and no file of the window holds the password. The control is a word of a statement, which is in the log and in the server's files. */
async function kept(kit) {
  const tail = kit.rig.word.slice(-18);
  const holds = (text) => holdsWord(text, kit.secret(USER));
  const facts = await onBoth(async (server) => {
    const word = mark('control');
    const about = await past(kit, server, async (wire) => {
      await wire.run(`INSERT INTO rig.written (word) VALUES ('${word}')`);
      const read = [];
      for (const query of ABOUT) {
        read.push(await wire.run(query));
      }
      return read;
    });
    need(about.every(({ exitCode }) => exitCode === 0) && about[0].stdout.includes(`"${USER}"`) && !about.some(({ stdout }) => holds(stdout)), `${server}: a table about its clients or settings holds the password, or was not read`);
    const [log, control, found] = [await kit.rig.tool.logs(kit.rig.containers[server]), await kit.cassandraFilesWith(server, word), await kit.cassandraFilesWith(server, tail)];
    need(log.includes(word) && ['/opt/cassandra/logs/', '/var/lib/cassandra/'].every((folder) => control.includes(folder)), `${server}: no control: a word of a statement is ${log.includes(word) ? '' : 'not '}in the log, and in these files: ${control}`);
    need(!holds(log) && /^of \d+\n$/.test(found), `${server}: the password is ${holds(log) ? '' : 'not '}in its log, and in these files: ${found}`);
    return `${server}: its log of ${Math.round(log.length / 1e3)} KB, ${ABOUT.length} tables and ${found.slice(3).trim()} files`;
  });
  return `the password is in none of ${facts.join('; ')}; nor in any of ${filesWithout(kit)} files of the window`;
}

const LEGS = [
  ['cassandra-answers', answers], ['cassandra-wrong-word', wrongWord], ['cassandra-own-keyspace', ownKeyspace], ['cassandra-no-login-before', noLoginBefore], ['cassandra-must-have-tls', mustHaveTls],
  ['cassandra-more-rows', moreRows], ['cassandra-closed-places', closedPlaces],
].map(([id, run]) => ({ id, run }));

/** On Windows, against the scripted server inside WSL (`dbRoadCassandraScripted.cjs`): the person is asked before a login is tried, a good one is answered with every type, a wrong one is refused. */
async function scripted(kit) {
  const { EVERY_TYPE_ROWS } = load('test/cassandraFrames.js');
  const [server, name, wrong] = ['ca-scripted', 'cassandra scripted', { word: 'Another-519-word' }];
  await allowed(kit, server, name);
  need(!(await kit.logHas(server, `login of ${USER}`, 0)), 'a login was tried before the person\'s word');
  const result = await ask(kit, server, name);
  need(answered(result) && result.body.stdout.includes(`"data":[${EVERY_TYPE_ROWS.join(',\n')}]`), `it did not answer: ${told(result)}`);
  need(await kit.logHas(server, `login of ${USER}: good`), 'no control: its log does not hold the login either');
  await allowed(kit, server, `${name} wrong word`, wrong);
  const refused = await ask(kit, server, `${name} wrong word`, wrong);
  need(refused.body.exitCode === 1 && refused.body.stderr === NO_LOGIN, `a wrong password was not refused: ${told(refused)}`);
  return `no login before the person's word; then ${EVERY_TYPE_ROWS.length} rows of every type in ${result.ms} ms; a wrong password is refused`;
}

/** The `ssh` of this road, by its arguments: a program of the extension that an argument could be seen in. */
const ROAD = { pattern: /-W ca(?:-plain)?:/, words: "the road's ssh" };

module.exports = { LEGS, RENEWED: { id: 'cassandra-renewed', run: renewed }, KEPT: { id: 'cassandra-kept-nowhere', run: kept }, SCRIPTED: { id: 'cassandra-scripted', run: scripted }, ROAD };
