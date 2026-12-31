'use strict';
// The legs of MongoDB, which the extension asks itself (issue #519, step 2): no program, no image. They run in the road rig on Linux (`bridged-db-road-itest.cjs`) and, on Windows, against servers
// inside WSL (`bridged-mongo-windows-itest.cjs`). What a server that lies gets is measured by `src/test/dbOwnRoad.test.ts`, with the same client.
//
// `kit.mongo` says where the two servers are as the bridge's server sees them: `mo` takes TLS only, with a self-signed certificate; `mo-plain` has none.
const crypto = require('node:crypto');
const { need, told, answered } = require('./dbRoadKit.cjs');
const { until, wait } = require('./dbRoadTool.cjs');

const SERVERS = ['mo', 'mo-plain'];
const FIND = '{"find": "c", "sort": {"_id": 1}, "limit": 2}';
/** Two documents, with a number that a JavaScript number cannot hold. */
const FOUND = '"firstBatch":[{"_id":1,"big":{"$numberLong":"9007199254740993"}},{"_id":2,"big":{"$numberLong":"9007199254740993"}}]';

const ask = (kit, server, name, { user, word, query = FIND, ...more } = {}) =>
  kit.ask({ name, dbType: 'mongodb', stored: kit.stored('mongodb', { ...kit.mongo[server], ...(user === undefined ? {} : { user }), ...(word === undefined ? {} : { word }) }), query, ...more });

/** 1. Both servers answer, by both kinds of login, and a document written through the road is there. The first takes TLS only and the second has none, so an answer says which way it came. */
async function answers(kit) {
  const facts = await Promise.all(SERVERS.flatMap((server) => [undefined, 'by_sha1'].map(async (user) => {
    const result = await ask(kit, server, `answer ${server} ${user ?? 'road'}`, { user });
    need(answered(result) && result.body.stdout.includes(FOUND), `${server} did not answer ${user ?? 'road'}: ${told(result)}`);
    return `${server} (${user ?? 'road'}) ${result.ms} ms`;
  })));
  const id = crypto.randomBytes(6).toString('hex');
  const wrote = await ask(kit, 'mo', 'answer mo road', { query: JSON.stringify({ insert: 'written', documents: [{ _id: id }] }) });
  const read = await ask(kit, 'mo', 'answer mo road', { query: JSON.stringify({ find: 'written', filter: { _id: id } }) });
  need(answered(wrote) && answered(read) && read.body.stdout.includes(`[{"_id":"${id}"}]`), `a document was not written and read: ${told(wrote)} ${told(read)}`);
  return `answered: ${facts.join(', ')}; a document was written and read`;
}

/** 1, its control: the user's right to sign in is the password. */
async function wrongWord(kit) {
  await Promise.all(SERVERS.map(async (server) => {
    const result = await ask(kit, server, `wrong word ${server}`, { word: 'Another-519-word' });
    need(result.status === 200 && result.body.exitCode !== 0 && result.body.stderr.includes('Authentication failed'), `${server} did not refuse a wrong password by itself: ${told(result)}`);
  }));
  return `${SERVERS.join(' and ')} refused a wrong password`;
}

/** 2. The checkbox off: refused before any login. The entry's user is a name of its own, so the server's log says whether anybody tried; with the checkbox on the same log says so. */
async function checkboxOff(kit) {
  await Promise.all(SERVERS.map(async (server) => {
    const user = `nobody_${crypto.randomBytes(4).toString('hex')}`;
    const name = `checkbox ${server}`;
    const off = await ask(kit, server, name, { user, accepts: false });
    need(!answered(off) && kit.window.generalOnly(off, name) && off.told.setting.join() === name, `${server}: with the checkbox off: ${told(off)}`);
    await wait(1_000);
    need(!(await kit.logHas(server, user, 0)), `${server}: with the checkbox off its log holds a login attempt`);
    await ask(kit, server, name, { user });
    need(await kit.logHas(server, user), `${server}: no control: with the checkbox on its log holds no login attempt either`);
  }));
  return `${SERVERS.join(' and ')}: refused, the person told of the setting, no login attempt in the server's log (with the checkbox on there is one)`;
}

/** 3. The server starts again with a new certificate: refused, the person asked, and good again after their click. */
async function renewed(kit) {
  const name = 'answer mo road';
  await kit.rig.tool.must(['restart', kit.rig.containers.mo]);
  // Until it listens again a call ends with another reason, and tells the person of no certificate.
  const refused = await until(async () => {
    const result = await ask(kit, 'mo', name);
    return result.told.changed.length === 1 || answered(result) ? result : undefined;
  }, 60_000, 1_000);
  need(refused !== undefined && !answered(refused), `the new certificate was not refused with a notice: ${refused === undefined ? 'no answer' : told(refused)}`);
  refused.told.changed[0].trust();
  const after = await ask(kit, 'mo', name);
  need(answered(after), `after "Trust" the query did not work: ${told(after)}`);
  return 'mo: the new certificate refused with a notice; after "Trust" the query works';
}

const LEGS = [['mongodb-answers', answers], ['mongodb-wrong-word', wrongWord], ['mongodb-checkbox-off', checkboxOff]].map(([id, run]) => ({ id, run }));

module.exports = { LEGS, RENEWED: { id: 'mongodb-renewed', run: renewed } };
