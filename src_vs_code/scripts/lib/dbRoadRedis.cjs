'use strict';
// The legs of Redis, which the extension asks itself (issue #519, step 2). They run in the road rig on Linux (`bridged-db-road-itest.cjs`) and, on Windows, against servers inside WSL
// (`bridged-mongo-windows-itest.cjs`). What a server that lies gets is measured by `src/test/redisRoad.test.ts`, with the same client.
//
// `kit.redis` says where the two servers are as the bridge's server sees them: `re` takes TLS only, with a self-signed certificate; `re-plain` has none. `kit.redisLog(server)` is that server's
// `ACL LOG`: it names the user of every login that failed.
const crypto = require('node:crypto');
const { need, told, answered } = require('./dbRoadKit.cjs');
const { until } = require('./dbRoadTool.cjs');

const SERVERS = ['re', 're-plain'];

const ask = (kit, server, name, { user, word, ...more } = {}) =>
  kit.ask({ name, dbType: 'redis', stored: kit.stored('redis', { ...kit.redis[server], ...(user === undefined ? {} : { user }), ...(word === undefined ? {} : { word }) }), query: 'GET big', ...more });

const newUser = () => `nobody_${crypto.randomBytes(4).toString('hex')}`;
const triedToLogIn = async (kit, server, user) => (await kit.redisLog(server)).includes(user);

/** What the person is asked before a password goes out: about the first certificate of `re`, about no TLS of `re-plain`. */
const questions = (result) => [...result.told.changed.map(({ trust }) => trust), ...result.told.plain.map(({ allow }) => allow)];

/** The first query of an entry is refused, and the person allows it. */
async function allowed(kit, server, name, given) {
  const first = await ask(kit, server, name, given);
  need(!answered(first) && kit.window.generalOnly(first, name) && questions(first).length === 1, `${server}: the person was not asked before the password goes out: ${told(first)}`);
  questions(first)[0]();
}

/** 1. Both servers answer, and a value written through the road is there. */
async function answers(kit) {
  const facts = await Promise.all(SERVERS.map(async (server) => {
    const name = `redis answer ${server}`;
    await allowed(kit, server, name);
    const result = await ask(kit, server, name);
    need(answered(result) && result.body.stdout === '"9007199254740993"\n', `${server} did not answer: ${told(result)}`);
    const word = `x ${crypto.randomBytes(6).toString('hex')}`;
    const wrote = await ask(kit, server, name, { query: `SET written "${word}"` });
    const read = await ask(kit, server, name, { query: 'MGET written big' });
    need(answered(wrote) && answered(read) && read.body.stdout === `["${word}","9007199254740993"]\n`, `${server}: a value was not written and read: ${told(wrote)} ${told(read)}`);
    return `${server} ${result.ms} ms`;
  }));
  return `answered: ${facts.join(', ')}; a value was written and read on both`;
}

/** 1, its control: the user's right to sign in is the password. */
async function wrongWord(kit) {
  await Promise.all(SERVERS.map(async (server) => {
    const [name, given] = [`redis wrong word ${server}`, { word: 'Another-519-word' }];
    await allowed(kit, server, name, given);
    const result = await ask(kit, server, name, given);
    need(result.status === 200 && result.body.exitCode !== 0 && result.body.stderr.includes('WRONGPASS'), `${server} did not refuse a wrong password by itself: ${told(result)}`);
  }));
  return `${SERVERS.join(' and ')} refused a wrong password`;
}

/** 2. Before the person's word no login is tried: with the checkbox off, and with it on until this database is allowed. The user is a name of its own, so the server says whether anybody tried. */
async function noLoginBefore(kit) {
  await Promise.all(SERVERS.map(async (server) => {
    const [name, user] = [`redis checkbox ${server}`, newUser()];
    const off = await ask(kit, server, name, { user, accepts: false });
    need(!answered(off) && kit.window.generalOnly(off, name) && off.told.setting.join() === name, `${server}: with the checkbox off: ${told(off)}`);
    const beforeWord = await ask(kit, server, name, { user });
    need(!answered(beforeWord) && questions(beforeWord).length === 1 && !(await triedToLogIn(kit, server, user)), `${server}: a login was tried before the person's word`);
    questions(beforeWord)[0]();
    await ask(kit, server, name, { user });
    need(await triedToLogIn(kit, server, user), `${server}: no control: with the person's word it was told of no login either`);
  }));
  return `${SERVERS.join(' and ')}: no login before the person's word (after it there is one)`;
}

/** 3. `rediss://` at a server without TLS: refused, whatever was allowed. */
async function mustHaveTls(kit) {
  const [name, user] = ['redis must have tls', newUser()];
  const refused = await ask(kit, 're-plain', name, { user, query: 'PING', stored: kit.stored('redis', { ...kit.redis['re-plain'], user }).replace('redis:', 'rediss:') });
  need(!answered(refused) && kit.window.generalOnly(refused, name) && refused.told.plain.length === 0 && !(await triedToLogIn(kit, 're-plain', user)), `rediss:// without TLS: ${told(refused)}`);
  return 're-plain: refused, no login was tried, and the person was not asked to allow it';
}

/** 4. The server starts again with a new certificate: refused, the person asked, and good again after their click. */
async function renewed(kit) {
  const name = 'redis answer re';
  await kit.rig.tool.must(['restart', kit.rig.containers.re]);
  const refused = await until(async () => {
    const result = await ask(kit, 're', name);
    return result.told.changed.length === 1 || answered(result) ? result : undefined;
  }, 60_000, 1_000);
  need(refused !== undefined && !answered(refused), `the new certificate was not refused with a notice: ${refused === undefined ? 'no answer' : told(refused)}`);
  refused.told.changed[0].trust();
  const after = await until(async () => {
    const result = await ask(kit, 're', name);
    return answered(result) ? result : undefined;
  }, 20_000, 1_000); // its users are made again after it listens
  need(after !== undefined, 'after "Trust" the query did not work');
  return 're: the new certificate refused with a notice; after "Trust" the query works';
}

const LEGS = [['redis-answers', answers], ['redis-wrong-word', wrongWord], ['redis-no-login-before', noLoginBefore], ['redis-must-have-tls', mustHaveTls]].map(([id, run]) => ({ id, run }));

module.exports = { LEGS, RENEWED: { id: 'redis-renewed', run: renewed } };
