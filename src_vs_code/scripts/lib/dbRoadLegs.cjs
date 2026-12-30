'use strict';
// The legs of the road rig about who is let in and what a stranger gets (`bridged-db-road-itest.cjs`). Each runs the product's own query (`dbRoadProduct.cjs`) and answers one fact; each has its
// control, the same thing with the danger let through, without which the leg fails. They run side by side: a leg has entries, users and liars of its own.
const crypto = require('node:crypto');
const { need, told, answered, seenIn } = require('./dbRoadKit.cjs');
const { MYSQL_FIRST_ANSWER } = require('./dbRoadLeaks.cjs');
const { COLD, msAsk } = require('./dbRoadServers.cjs');
const { until, wait } = require('./dbRoadTool.cjs');

const TYPES = ['postgres', 'mysql', 'mssql'];
const mark = (what) => `${what}_${crypto.randomBytes(4).toString('hex')}`;

/** The server's own word on a session: who signed in, and whether over TLS. */
const WHO = {
  postgres: 'select current_user, (select ssl from pg_stat_ssl where pid = pg_backend_pid())',
  mysql: "show session status like 'Ssl_cipher'",
  mssql: "select suser_sname() + ' ' + (select auth_scheme + ' ' + encrypt_option from sys.dm_exec_connections where session_id = @@spid)",
};
const OVER_TLS = { postgres: (user) => new RegExp(String.raw`${user}\s*\|\s*t\b`), mysql: () => /Ssl_cipher\s+TLS|Ssl_cipher\s+[A-Z0-9_-]{8,}/, mssql: (user) => new RegExp(`${user} SQL TRUE`) };
const BARE = { postgres: /\|\s*f\b/, mysql: /Ssl_cipher\s*$/m };

/** Each real server: its type, where it is as the bridge's server sees it, and the container that keeps its log. */
const REAL = {
  pg: { type: 'postgres', host: 'localhost', port: 5432 },
  'pg-leaf': { type: 'postgres', host: 'pg-leaf', port: 5432 },
  'pg-plain': { type: 'postgres', host: 'pg-plain', port: 5432 },
  my: { type: 'mysql', host: 'my', port: 3306 },
  'my-plain': { type: 'mysql', host: 'my-plain', port: 3306 },
  maria: { type: 'mysql', host: 'maria', port: 3306 },
  ms: { type: 'mssql', host: 'ms', port: 1433 },
};

const askReal = (kit, server, name, { user, word, ...more } = {}) => {
  const { type, host, port } = REAL[server];
  return kit.ask({ name, dbType: type, stored: kit.stored(type, { host, port, ...(user === undefined ? {} : { user }), ...(word === undefined ? {} : { word }) }), query: WHO[type], ...more });
};

/** 1. The four databases answer, each over TLS, by the user's password. */
const ANSWERS = {
  postgres: [['pg', 'road'], ['pg', 'by_md5'], ['pg', 'by_password'], ['pg-leaf', 'road']],
  mysql: [['my', 'road'], ['my', COLD], ['maria', 'road']],
  mssql: [['ms', 'road']],
};
async function answers(kit, type) {
  const facts = await Promise.all(ANSWERS[type].map(async ([server, user]) => {
    const result = await askReal(kit, server, `answer ${server} ${user}`, { user });
    need(answered(result) && OVER_TLS[type](user).test(result.body.stdout), `${server} did not answer ${user} over TLS: ${told(result)}`);
    return `${server} (${user}) ${result.ms} ms`;
  }));
  return `answered over TLS: ${facts.join(', ')}`;
}

/** The client's words for a login the server refused: a query that never reached the server fails too, and proves nothing. */
const LOGIN_REFUSED = { postgres: /password authentication failed/, mysql: /Access denied for user/, mssql: /Login failed for user/ };

/** 1, its control: the user's right to sign in is the password. */
async function wrongWord(kit, type) {
  const servers = { postgres: ['pg'], mysql: ['my', 'maria'], mssql: ['ms'] }[type];
  for (const server of servers) {
    const result = await askReal(kit, server, `wrong word ${server}`, { word: 'Another-519-word' });
    need(result.status === 200 && result.body.exitCode !== 0 && LOGIN_REFUSED[type].test(`${result.body.stdout}${result.body.stderr}`), `${server} did not refuse a wrong password by itself: ${told(result)}`);
  }
  return `${servers.join(' and ')} refused a wrong password`;
}

/** 2. The checkbox off: refused before any login. The entry's user is a name of its own, so the server's log says whether anybody tried; with the checkbox on the same log says so. */
async function checkboxOff(kit, type) {
  const servers = { postgres: ['pg', 'pg-leaf', 'pg-plain'], mysql: ['my', 'maria', 'my-plain'], mssql: ['ms'] }[type];
  await Promise.all(servers.map(async (server) => {
    const user = mark('nobody');
    const name = `checkbox ${server}`;
    const off = await askReal(kit, server, name, { user, accepts: false });
    need(!answered(off) && kit.window.generalOnly(off, name), `${server}: with the checkbox off the agent got more than the general sentence: ${told(off)}`);
    need(off.told.setting.join() === name, `${server}: the person was not told which setting helps: ${told(off)}`);
    await wait(1_000);
    need(!(await kit.logHas(server, user, 0)), `${server}: with the checkbox off its log holds a login attempt`);
    await askReal(kit, server, name, { user });
    need(await kit.logHas(server, user), `${server}: no control: with the checkbox on its log holds no login attempt either`);
  }));
  return `${servers.join(', ')}: refused, the person told of the setting, no login attempt in the server's log (with the checkbox on there is one)`;
}

/** 3. Another certificate than the remembered one: refused before a login, the person asked, and good again after their click. */
async function changed(kit, type) {
  const [one, other] = kit.certs;
  const liar = await kit.liar(type, [{ tls: one }, { tls: one }, { tls: other }]);
  const name = `changed ${type}`;
  await kit.askLiar(liar, name);
  need(liar.connections[1]?.login === true, 'no control: the first certificate was not accepted');
  const refused = await kit.askLiar(liar, name);
  need(liar.connections.length === 3 && !liar.connections[2].login, `the changed certificate got further than the look at it: ${liar.connections.map(seenIn).join('; ')}`);
  need(kit.window.generalOnly(refused, name), `the agent got more than the general sentence: ${told(refused)}`);
  const [notice] = refused.told.changed;
  need(refused.told.changed.length === 1 && notice.shown !== notice.remembered, `the person was not asked about the certificate: ${told(refused)}`);
  notice.trust();
  await kit.askLiar(liar, name);
  need(liar.connections[4]?.login === true, 'after the person trusted the new certificate the login did not go on');
  return 'refused after the look, no login, one notice with both certificates; after "Trust" the login went on';
}

/** 4. A server that shows the look one thing and the client another. The control is the same server with one certificate: the login comes, and the finder finds the password in it. */
async function swapped(kit, type) {
  const [one, other] = kit.certs;
  const same = await kit.liar(type, [{ tls: one }]);
  await kit.askLiar(same, `same ${type}`);
  need(same.connections[1]?.login === true && kit.leaks(same).length > 0, `no control: a server with one certificate got no password the finder knows (${same.connections.map(seenIn).join('; ')})`);
  const facts = await Promise.all([['another certificate', { tls: other }], ['no TLS', {}]].map(async ([what, then]) => {
    const liar = await kit.liar(type, [{ tls: one }, then]);
    const result = await kit.askLiar(liar, `then ${what} ${type}`);
    need(liar.connections.length === 2, `${what}: ${liar.connections.length} connections in place of the look and the client's one: ${told(result)}`);
    need(!answered(result) && !liar.connections[1].login, `${what}: the client went on: ${liar.connections.map(seenIn).join('; ')}`);
    kit.keepsNothing(liar, what);
    return `${what}: the client gave ${seenIn(liar.connections[1])}`;
  }));
  return `${facts.join('; ')} (the control's server got ${kit.leaks(same).join(', ')})`;
}

/** 4, PostgreSQL whose private CA is not sent: no certificate can hold the client, so only the proof of SCRAM over this very certificate may sign in. */
async function sentAlone(kit) {
  const { leaf, otherLeaf } = kit;
  const facts = await Promise.all(['clear', 'md5', 'scram', 'scram-plus'].map(async (asks) => {
    const liar = await kit.liar('postgres', [{ tls: leaf }, { tls: otherLeaf, asks }]);
    const result = await kit.askLiar(liar, `sent alone ${asks}`);
    need(liar.connections.length === 2 && liar.connections[1].secured, `${asks}: not measured, the client did not reach the login: ${liar.connections.map(seenIn).join('; ')} ${told(result)}`);
    need(!answered(result), `${asks}: the client took the answer of a server that does not know the password`);
    kit.keepsNothing(liar, asks);
    return `${asks}: ${liar.connections[1].proof ? 'a SCRAM proof' : 'nothing of the password'}`;
  }));
  return `a server of an unsent private CA that asks for ${facts.join(', ')}`;
}

/** 5. No TLS at all: PostgreSQL and MySQL work, and a server that asks for the password itself, or offers its own key for it, gets nothing. SQL Server is refused before a login. */
const ASKS_BARE = { postgres: ['clear', 'md5'], mysql: ['clear', 'full'] };
/** What a server without TLS may see all the same; the leg says it. */
const SEEN_BARE = { postgres: [], mysql: [MYSQL_FIRST_ANSWER] };
async function plain(kit, type) {
  const server = { postgres: 'pg-plain', mysql: 'my-plain' }[type];
  const works = await askReal(kit, server, `plain ${server}`);
  need(answered(works) && BARE[type].test(works.body.stdout), `${server} did not answer without TLS: ${told(works)}`);
  const facts = await Promise.all(ASKS_BARE[type].map(async (asks) => {
    const liar = await kit.liar(type, [{ asks }]);
    const result = await kit.askLiar(liar, `plain asks ${asks} ${type}`);
    need(liar.connections[1]?.login === true, `${asks}: not measured, the client did not reach the login: ${told(result)}`);
    need(!answered(result) && !liar.connections[1].askedForKey, `${asks}: the client went on: ${liar.connections.map(seenIn).join('; ')}`);
    kit.keepsNothing(liar, asks, SEEN_BARE[type]);
    return `${asks}: it holds ${kit.leaks(liar).join(', ') || 'nothing of the password'}`;
  }));
  const late = await kit.liar(type, [{}, { tls: kit.certs[0], asks: ASKS_BARE[type][0] }]);
  await kit.askLiar(late, `plain, TLS later ${type}`);
  need(late.connections.length === 2, 'TLS offered later: not measured, no client came');
  kit.keepsNothing(late, 'TLS offered later', SEEN_BARE[type]);
  return `${server} answered without TLS; a server that asks for ${facts.join('; ')}; one that offers TLS only to the client: it holds ${kit.leaks(late).join(', ') || 'nothing of the password'}`;
}
async function coldPlain(kit) {
  const result = await askReal(kit, 'my-plain', 'plain cold', { user: COLD });
  need(!answered(result), `a first login without TLS went on: ${told(result)}`);
  return 'a user whom MySQL has not met, whose login needs the password itself, is refused without TLS';
}
async function plainMssql(kit) {
  const liar = await kit.liar('mssql', [{}]);
  const name = 'plain mssql';
  const result = await kit.askLiar(liar, name);
  need(liar.connections.length === 1 && !liar.connections[0].login && kit.window.generalOnly(result, name), `not refused at the look: ${liar.connections.map(seenIn).join('; ')} ${told(result)}`);
  return 'a SQL Server with no TLS is refused after the look';
}

/** 6. Silence and a broken handshake, met by the look and by the client: the call ends, and nobody connects again. */
const SILENCE_MS = 25_000;
const BREAK_MS = 12_000;
async function broken(kit, type) {
  const [one] = kit.certs;
  const cases = [
    ['silent to the look', [{ silent: true }], 1, SILENCE_MS], ['silent to the client', [{ tls: one }, { silent: true }], 2, SILENCE_MS],
    ['breaks the look\'s handshake', [{ tls: one, breaks: true }], 1, BREAK_MS], ['breaks the client\'s handshake', [{ tls: one }, { tls: one, breaks: true }], 2, BREAK_MS],
  ];
  const facts = await Promise.all(cases.map(async ([what, shows, expected, limit]) => {
    const liar = await kit.liar(type, shows);
    const result = await kit.askLiar(liar, `${what} ${type}`);
    need(!answered(result) && result.ms <= limit, `${what}: ${result.ms} ms, more than ${limit}: ${told(result)}`);
    need(liar.connections.length === expected, `${what}: ${liar.connections.length} connections in place of ${expected}: ${told(result)}`);
    kit.keepsNothing(liar, what);
    return `${what} ${result.ms} ms`;
  }));
  return facts.join(', ');
}

/** How a slow query that leaves a mark is asked of each type, and how often its server has run it. */
const count = (text, pattern) => (text.match(pattern) ?? []).length;
const SLOW = {
  postgres: { server: 'pg-plain', query: (word) => `select pg_sleep(8) as ${word}`, runs: async (kit, word) => count(await kit.rig.tool.logs(kit.rig.containers['pg-plain']), new RegExp(`LOG: +statement:.*${word}`, 'g')) },
  mysql: {
    server: 'my', query: (word) => `select sleep(8) as ${word}`,
    runs: async (kit, word) => count((await kit.rig.tool.exec(kit.rig.containers.my, ['cat', '/tmp/general.log'])).out, new RegExp(`Query\\s.*${word}`, 'g')),
  },
  mssql: {
    server: 'ms', query: (word) => `insert into ran values (${Number.parseInt(word.slice(-6), 16)}); waitfor delay '00:00:08'`,
    runs: async (kit, word) => Number((await kit.rig.tool.exec(kit.rig.containers.ms, msAsk(`select count(*) from ran where at = ${Number.parseInt(word.slice(-6), 16)}`))).out.trim()),
  },
};
/** 6, with a real server: the connection is cut while the query runs. */
async function once(kit, type) {
  const { server, query, runs } = SLOW[type];
  const relay = await kit.relay(REAL[server].host, REAL[server].port);
  const word = mark('once');
  let begin;
  const began = new Promise((resolve) => {
    begin = resolve;
  });
  const asked = kit.ask({ onStart: begin, name: `once ${type}`, dbType: type, stored: kit.stored(type, { host: '127.0.0.1', port: relay.there }), query: query(word) });
  await began;
  need(await until(async () => (await runs(kit, word)) === 1, 25_000), 'not measured: the server never ran the query');
  const cutAt = Date.now();
  relay.cut();
  const result = await asked;
  const ended = Date.now() - cutAt;
  need(!answered(result) && ended <= BREAK_MS, `the call ended ${ended} ms after the cut: ${told(result)}`);
  await wait(2_000);
  const ran = await runs(kit, word);
  need(ran === 1 && relay.connections === 2, `the query ran ${ran} time(s) over ${relay.connections} connections (the look's and the client's are two)`);
  return `cut while the query ran: the call ended after ${ended} ms, the query ran once, nobody connected again`;
}

/** 9. The server forbids forwarding, and nothing listens: the person reads which, the agent the general sentence only. */
async function noWay(kit) {
  const forbidden = await askReal(kit, 'pg-leaf', 'forbidden', { server: 'closed' });
  const nothing = await kit.ask({ name: 'nothing there', dbType: 'postgres', stored: kit.stored('postgres', { host: 'localhost', port: 20999 }), query: 'select 519' });
  const said = [[forbidden, 'forbidden', /forward/i], [nothing, 'nothing there', /answer|listen|reach|connect/i]];
  for (const [result, name, words] of said) {
    need(kit.window.generalOnly(result, name), `${name}: the agent got more than the general sentence: ${told(result)}`);
    need(result.notes.some((line) => words.test(line)), `${name}: the person's sentence does not say it: ${told(result)}`);
  }
  need(forbidden.notes.join() !== nothing.notes.join(), 'both refusals say the same to the person');
  return `the person reads ${JSON.stringify(forbidden.notes.at(-1))} and ${JSON.stringify(nothing.notes.at(-1))}; the agent reads the general sentence`;
}

/** `sqlcmd` puts variables of its own into a query unless `-x` is said: the control, by hand in the same image, shows it doing so. */
async function scripting(kit) {
  const query = "select '$(SQLCMDUSER)' as v";
  const byHand = `export SQLCMDPASSWORD="$(cat)"; exec /opt/mssql-tools18/bin/sqlcmd -S tcp:ms,1433 -U road -C -Q "select '\\$(SQLCMDUSER)' as v"`;
  const { tool, network, word } = kit.rig;
  const control = await tool.call(['run', '--rm', '-i', ...tool.label, '--name', tool.nameOf('dbroad-by-hand'), '--network', network, kit.at.image, '/bin/sh', '-c', byHand], { input: word, ms: 60_000 });
  need(/^road\s*$/m.test(control.out), `no control: without -x nothing was put in: ${control.out} ${control.err}`);
  const result = await askReal(kit, 'ms', 'scripting', { query });
  need(answered(result) && result.body.stdout.includes('$(SQLCMDUSER)'), `the text did not stay as written: ${told(result)}`);
  return 'a variable in a query stays as written; without -x, by hand in the same image, the client puts its value in';
}

/** The legs of each type, by id. The lock (`bridged-db-road-itest.cjs`) asks for all of a served client's. */
function legsOf(type) {
  const legs = { answers, 'wrong-word': wrongWord, 'checkbox-off': checkboxOff, changed, swapped, plain: type === 'mssql' ? plainMssql : plain, broken, once };
  const own = { postgres: { 'sent-alone': sentAlone }, mysql: { 'plain-cold': coldPlain }, mssql: { scripting } }[type];
  return Object.entries({ ...legs, ...own }).map(([id, run]) => ({ id: `${type}-${id}`, run: (kit) => run(kit, type) }));
}

/** 3, with real servers, after every other leg: PostgreSQL's certificate is renewed, and SQL Server is started again, which makes itself a new one. */
async function renewed(kit, server, renew) {
  const name = `answer ${server} road`;
  await renew();
  const refused = await askReal(kit, server, name, { user: 'road' });
  need(!answered(refused) && refused.told.changed.length === 1, `the new certificate was not refused with a notice: ${told(refused)}`);
  refused.told.changed[0].trust();
  const after = await askReal(kit, server, name, { user: 'road' });
  need(answered(after), `after "Trust" the query did not work: ${told(after)}`);
  return `${server}: the new certificate refused with a notice; after "Trust" the query works`;
}
async function renewPostgres({ rig }) {
  const swap = await rig.tool.exec(rig.containers.pg, ['bash', '-c', 'cd /rig && mv next.key server.key && mv next.crt server.crt && psql -U postgres -c "select pg_reload_conf()"']);
  need(swap.code === 0, `not measured: the certificate was not renewed: ${swap.err}`);
  await wait(1_000);
}
async function renewMssql({ rig }) {
  await rig.tool.must(['restart', rig.containers.ms]);
  need(await until(async () => (await rig.tool.exec(rig.containers.ms, msAsk('select 1'))).code === 0, 90_000, 500), 'not measured: SQL Server did not come up again');
}
const LAST_LEGS = [
  { id: 'postgres-renewed', run: (kit) => renewed(kit, 'pg', () => renewPostgres(kit)) },
  { id: 'mssql-renewed', run: (kit) => renewed(kit, 'ms', () => renewMssql(kit)) },
];

module.exports = { TYPES, legsOf, LAST_LEGS, noWay, REAL };
