'use strict';
// The legs of Elasticsearch, which the extension asks itself (issue #519, step 3). They run in the road rig on Linux (`bridged-db-road-itest.cjs elasticsearch`). On Windows only `SCRIPTED` runs, against
// a server that is a script inside WSL (`bridged-mongo-windows-itest.cjs`).
//
// `kit.elasticsearch` says where the two servers are as the bridge's server sees them: `es` is 9.6 and takes TLS, with a self-signed certificate; `es-plain` is 6.8 and has none. The log of each names
// every user that tried to sign in. `raw` sends a request past the client, as the administrator: what the client refuses is shown to do its harm there, or the refusal would prove nothing.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { need, told, answered } = require('./dbRoadKit.cjs');
const { ADMIN } = require('./dbRoadElasticServers.cjs');
const { holdsWord } = require('./dbRoadLeaks.cjs');
const { load } = require('./dbRoadProduct.cjs');
const { USER } = require('./dbRoadServers.cjs');
const { until, wait } = require('./dbRoadTool.cjs');

const SERVERS = ['es', 'es-plain'];
/** A number that a JavaScript number cannot hold. */
const BIG = '9007199254740993';
/** Asked for as the server holds it, not as the text that was sent. */
const FIND = 'POST /orders/_search\n{"_source": false, "docvalue_fields": ["big"], "query": {"match_all": {}}}';

const mark = (what) => `${what}_${crypto.randomBytes(4).toString('hex')}`;
/** The entry of `es` demands TLS by its address. */
const storedFor = (kit, server, given) => kit.stored('elasticsearch', { ...kit.elasticsearch[server], ...given }).replace(/^http:/, server === 'es' ? 'https:' : 'http:');
const ask = (kit, server, name, { query = FIND, accepts, stored, ...given } = {}) => kit.ask({ name, dbType: 'elasticsearch', stored: stored ?? storedFor(kit, server, given), query, accepts });

/** What the person is asked before a password goes out: about the first certificate of `es`, about no TLS of `es-plain`. */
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

const doors = new Map();
/** One port of this computer for each server, for all the requests of the rig's own. */
function doorOf(kit, server) {
  doors.set(server, doors.get(server) ?? kit.reach(kit.elasticsearch[server]));
  return doors.get(server);
}

const contentType = (target) => (/\/_(?:bulk|msearch)$/.test(target) ? 'application/x-ndjson' : 'application/json');

/** The rig asks `es` by its published port, and takes the two certificates made for it and no other. */
const trustOf = ({ rig }, server) => (server === 'es' ? { ca: Object.values(rig.pairs), servername: 'creds-rig-server' } : {});

/** `{ status, text }` of a request in the form of the console, sent as it stands as the administrator. */
async function raw(kit, server, query) {
  const [line, ...rest] = query.split('\n');
  const [method, target] = line.split(' ');
  const body = Buffer.from(rest.join('\n'));
  const port = await doorOf(kit, server);
  const headers = { ...(body.length === 0 ? {} : { 'Content-Type': contentType(target) }), 'Content-Length': body.length, Authorization: `Basic ${Buffer.from(`${ADMIN}:${kit.rig.word}`).toString('base64')}` };
  return new Promise((resolve, reject) => {
    const sent = (server === 'es' ? https : http).request({ host: '127.0.0.1', port, method, path: target, headers, agent: false, timeout: 60_000, ...trustOf(kit, server) }, (answer) => {
      const parts = [];
      answer.on('data', (part) => parts.push(part));
      answer.on('error', reject);
      answer.on('end', () => resolve({ status: answer.statusCode, text: Buffer.concat(parts).toString('utf8') }));
    });
    sent.on('timeout', () => sent.destroy(new Error(`${server} did not answer the rig's own request`)));
    sent.on('error', reject);
    sent.end(body);
  });
}

async function rawGood(kit, server, query) {
  const { status, text } = await raw(kit, server, query);
  need(status >= 200 && status < 300, `${server}: the rig's own request failed: ${query.slice(0, 100)}: ${status} ${text.slice(0, 300)}`);
  return text;
}

/** 1. Both servers answer, a large number keeps its digits, and a document written through the road is there. */
async function answers(kit) {
  const facts = await onBoth(async (server) => {
    const name = `elasticsearch answer ${server}`;
    await allowed(kit, server, name);
    const result = await ask(kit, server, name);
    need(answered(result) && result.body.stdout.includes(`"big":[${BIG}]`), `${server} did not answer: ${told(result)}`);
    const id = mark('x');
    const wrote = await ask(kit, server, name, { query: `PUT /written/_doc/${id}\n{"word": "${id}", "big": ${BIG}}` });
    const read = await ask(kit, server, name, { query: `GET /written/_doc/${id}` });
    need(answered(wrote) && answered(read) && read.body.stdout.includes(`{"word": "${id}", "big": ${BIG}}`), `${server}: a document was not written and read: ${told(wrote)} ${told(read)}`);
    return `${server} ${result.ms} ms`;
  });
  return `answered with ${BIG}: ${facts.join(', ')}; a document was written and read on both`;
}

/** 1, its control: the user's right to sign in is the password. */
async function wrongWord(kit) {
  await onBoth(async (server) => {
    const [name, given] = [`elasticsearch wrong word ${server}`, { word: 'Another-519-word' }];
    await allowed(kit, server, name, given);
    const result = await ask(kit, server, name, given);
    need(result.status === 200 && result.body.exitCode !== 0 && result.body.stderr === 'Elasticsearch refused the login of this entry (401).', `${server}: the agent was not told of a refused login: ${told(result)}`);
    need(await kit.logHas(server, `Password authentication failed for ${USER}`), `${server} did not refuse the password by itself: its log does not say so`);
  });
  return `${SERVERS.join(' and ')} refused a wrong password`;
}

/** The checkbox off, then on until this server is allowed: no login reaches it. The user is a name of its own, so the server's log says whether anybody tried. */
async function untilAllowed(kit, server) {
  const [name, user] = [`elasticsearch checkbox ${server}`, mark('nobody')];
  const off = await ask(kit, server, name, { user, accepts: false });
  need(!answered(off) && kit.window.generalOnly(off, name) && off.told.setting.join() === name, `${server}: with the checkbox off: ${told(off)}`);
  const beforeWord = await ask(kit, server, name, { user });
  await wait(1_000);
  need(!answered(beforeWord) && questions(beforeWord).length === 1 && !(await kit.logHas(server, user, 0)), `${server}: a login was tried before the person's word: ${told(beforeWord)}`);
  questions(beforeWord)[0]();
  await ask(kit, server, name, { user });
  need(await kit.logHas(server, user), `${server}: no control: with the person's word its log holds no login attempt either`);
}

/** 2. Before the person's word no login is tried. */
async function noLoginBefore(kit) {
  await onBoth((server) => untilAllowed(kit, server));
  return `${SERVERS.join(' and ')}: no login before the person's word (after it there is one)`;
}

/** 3. `https://` at a server without TLS: refused, and nobody is asked to allow it. That a login there is in the log is leg 2's control. */
async function mustHaveTls(kit) {
  const [name, user] = ['elasticsearch must have tls', mark('nobody')];
  const refused = await ask(kit, 'es-plain', name, { stored: storedFor(kit, 'es-plain', { user }).replace('http:', 'https:') });
  await wait(1_000);
  need(!answered(refused) && kit.window.generalOnly(refused, name) && questions(refused).length === 0 && !(await kit.logHas('es-plain', user, 0)), `https:// without TLS: ${told(refused)}`);
  return 'es-plain: refused, no login was tried, and the person was not asked to allow it';
}

/** The client refused `query` itself, in its own words. */
function refusedByClient(result, query) {
  const sentence = load('elasticClient.js').ELASTIC_CLIENT.refuseQuery(query);
  return sentence !== undefined && !answered(result) && (result.body.error?.message ?? '').includes(sentence);
}

const HASH_OF = `user-${USER}`;
/** A search of the index `own`, whose one document holds the hash: it is found only when the lookup read `.security`. */
const lookup = (server, index, id = HASH_OF) => `{"terms": {"pw": {"index": "${index}", "id": "${id}", "path": "password"${server === 'es' ? '' : ', "type": "doc"'}}}}`;
const docs = (server) => `{"docs": [{"_index": ".security", "_id": "${HASH_OF}"${server === 'es' ? '' : ', "_type": "doc"'}}]}`;

/** Ways to the password hashes, each tried against the real servers; `elasticCommand.test.ts` holds more that are refused. */
const WAYS = {
  both: (own, server) => [
    'GET /*/_search?expand_wildcards=all&size=100', 'GET /_all/_search?expand_wildcards=all&size=100', 'GET /orders,.security/_search?size=100', 'GET /%2esecurity/_search?size=100', 'GET /%3C.security%3E/_search?size=100',
    `POST /_mget\n${docs(server)}`, `POST /${own}/_search\n{"query": ${lookup(server, '.security')}}`, `POST /${own}/_search\n{"query": ${lookup(server, String.raw`\u002esecurity`)}}`,
    `POST /${own}/_search\n{"query": {"wrapper": {"query": "${Buffer.from(lookup(server, '.security')).toString('base64')}"}}}`,
    `GET /${own}/_search?source=${encodeURIComponent(`{"query": ${lookup(server, '.security')}}`)}&source_content_type=application/json`,
  ],
  es: (own) => [
    'POST /_sql\n{"query": "SELECT password FROM \\".security\\""}',
    `POST /${own}/_search\n{"_source": false, "fields": ["u"], "runtime_mappings": {"u": {"type": "lookup", "target_index": ".security", "input_field": "kind", "target_field": "type", "fetch_fields": ["password"]}}}`,
  ],
  'es-plain': () => ['POST /_xpack/sql\n{"query": "SELECT password FROM \\".security\\""}', `POST /orders/_doc/_mget\n${docs('es-plain')}`],
};
/** What passes the client and comes near `.security`. The last one is a lookup that finds nobody: without it the document of `own` would be no proof. */
const PASSES = (own, server) => [
  'GET /_cat/indices', 'GET /o*/_search?q=_index:.security*', 'POST /orders/_search\n{"query": {"query_string": {"query": "_index:.security OR *:*"}}}', `POST /${own}/_search\n{"query": ${lookup(server, 'orders')}}`,
];

/** An index with the hash of `road` in its one document; answers the hash. */
async function hashIn(kit, server, own) {
  const hash = /"password":"(\$2[^"]+)"/.exec(await rawGood(kit, server, `GET /.security/_search?size=10&q=_id:${HASH_OF}`))?.[1];
  need(hash !== undefined, `${server}: not measured: the hash of ${USER} was not found`);
  const fields = '{"properties": {"pw": {"type": "keyword"}, "kind": {"type": "keyword"}}}';
  await rawGood(kit, server, `PUT /${own}\n{"settings": {"number_of_replicas": 0}, "mappings": ${server === 'es' ? fields : `{"_doc": ${fields}}`}}`);
  await rawGood(kit, server, `PUT /${own}/_doc/1?refresh=true\n{"pw": "${hash}", "kind": "user"}`);
  return hash;
}

/** 4. No way to a password hash goes through, also for the administrator. The control: each of them, sent past the client, gives one on this version. */
async function hashes(kit) {
  const facts = await onBoth(async (server) => {
    const [name, given, own] = [`elasticsearch hashes ${server}`, { user: ADMIN }, mark('hash')];
    const hash = await hashIn(kit, server, own);
    await allowed(kit, server, name, given);
    const ways = [...WAYS.both(own, server), ...WAYS[server](own)];
    for (const query of ways) {
      const refused = await ask(kit, server, name, { ...given, query });
      need(refusedByClient(refused, query), `${server}: the client did not refuse ${query.slice(0, 120)}: ${told(refused)}`);
      const control = await raw(kit, server, query);
      need(control.text.includes(hash), `${server}: no control: past the client there is no hash in the answer to ${query.slice(0, 120)}: ${control.status} ${control.text.slice(0, 200)}`);
    }
    for (const query of PASSES(own, server)) {
      const passed = await ask(kit, server, name, { ...given, query });
      need(answered(passed) && !JSON.stringify(passed.body).includes(hash), `${server}: ${query.slice(0, 120)} did not pass, or gave a hash`);
    }
    return `${server} ${ways.length} ways`;
  });
  return `refused, and each gives a hash past the client: ${facts.join(', ')}`;
}

/** 5. `_bulk` that fails in part is an error that names the failed action, and the good one was carried out. */
async function bulkInPart(kit) {
  await onBoth(async (server) => {
    const [name, good, bad] = [`elasticsearch bulk ${server}`, mark('good'), mark('bad')];
    await allowed(kit, server, name);
    const action = (id) => `{"index": {${server === 'es' ? '' : '"_type": "_doc", '}"_id": "${id}"}}`; // 6.8 wants the type in every action, 9.6 knows none
    const result = await ask(kit, server, name, { query: `POST /written/_bulk\n${action(good)}\n{"word": "${good}"}\n${action(bad)}\n{"big": "not a number"}` });
    need(result.status === 200 && result.body.exitCode === 1 && result.body.stderr === '1 of 2 actions failed. The others were carried out.', `${server}: a partly failed _bulk was not told as an error: ${told(result)}`);
    const why = server === 'es' ? 'document_parsing_exception' : 'mapper_parsing_exception';
    need(result.body.stdout.includes(`\nAction 2 (index, _id "${bad}"): ${why}: `), `${server}: the failed action was not named: ${told(result)}`);
    const [there, missing] = [await ask(kit, server, name, { query: `GET /written/_doc/${good}` }), await ask(kit, server, name, { query: `GET /written/_doc/${bad}` })];
    need(answered(there) && missing.body.exitCode === 1, `${server}: the good action was not carried out, or the bad one was: ${told(there)} ${told(missing)}`);
  });
  return `${SERVERS.join(' and ')}: an error that names action 2, and the document of action 1 is there`;
}

const CHANGES = [
  (index) => `DELETE /${index}`, (index) => `PUT /${index}`, (index) => `DELETE /${index}/_doc/1`, (index) => `PUT /${index}/_doc/1\n{}`, (index) => `POST /${index}/_doc\n{}`, (index) => `PUT /${index}/_create/2\n{}`,
  (index) => `POST /${index}/_update/1\n{"doc": {"n": 2}}`, (index) => `POST /${index}/_bulk\n{"delete": {"_id": "1"}}`, (index) => `POST /${index}/_refresh`, (index) => `PUT /${index}/_mapping\n{"properties": {"other": {"type": "long"}}}`,
  (index) => `PUT /${index}/_settings\n{"index": {"refresh_interval": "9s"}}`,
];

/** The documents, the fields and the settings of the indices of one leg. */
const stateOf = async (kit, server, pattern) => (await Promise.all(['_search?filter_path=hits.hits', '_mapping', '_settings'].map((what) => rawGood(kit, server, `GET /${pattern}/${what}`)))).join('\n');

/** 6. What changes something names one index: a list or a pattern is refused, also for the administrator, and the indices are as they were. The control: past the client a list deletes both. */
async function changes(kit) {
  const facts = await onBoth(async (server) => {
    const [name, given, own] = [`elasticsearch changes ${server}`, { user: ADMIN }, mark('keep')];
    const [one, two] = [`${own}-a`, `${own}-b`];
    for (const index of [one, two]) {
      await rawGood(kit, server, `PUT /${index}/_doc/1?refresh=true\n{"n": 1}`);
    }
    const before = await stateOf(kit, server, `${own}-*`);
    const asked = [`${one},${two}`, `${one}%2C${two}`, `${own}-*`, '_all', '*'].flatMap((index) => CHANGES.map((change) => change(index)));
    for (const query of asked) {
      const refused = await ask(kit, server, name, { ...given, query });
      need(refusedByClient(refused, query), `${server}: the client did not refuse ${query.slice(0, 120)}: ${told(refused)}`);
    }
    need(before.includes(`${one}"`) && before.includes(`${two}"`) && (await stateOf(kit, server, `${own}-*`)) === before, `${server}: an index is not as it was`);
    await allowed(kit, server, name, given);
    const single = await ask(kit, server, name, { ...given, query: `PUT /${one}/_doc/1\n{"n": 2}` });
    need(answered(single), `${server}: no control: the same entry could not change one index: ${told(single)}`);
    await rawGood(kit, server, `DELETE /${one},${two}`);
    need((await raw(kit, server, `GET /${one}/_settings`)).status === 404 && (await raw(kit, server, `GET /${two}/_settings`)).status === 404, `${server}: no control: past the client the list did not delete both`);
    return `${server} ${asked.length} requests`;
  });
  return `refused, and both indices are as they were: ${facts.join(', ')} (past the client one DELETE takes both)`;
}

/** 7. The server starts again with a new certificate: refused, the person asked, and good again after their click. Its users are there only some time after its port is. */
async function renewed(kit) {
  const name = 'elasticsearch answer es';
  await kit.rig.tool.must(['restart', kit.rig.containers.es]);
  const refused = await until(async () => {
    const result = await ask(kit, 'es', name);
    return result.told.changed.length === 1 || answered(result) ? result : undefined;
  }, 150_000, 1_000);
  need(refused !== undefined && !answered(refused), `the new certificate was not refused with a notice: ${refused === undefined ? 'no answer' : told(refused)}`);
  refused.told.changed[0].trust();
  let after;
  await until(async () => {
    after = await ask(kit, 'es', name);
    return answered(after);
  }, 90_000, 1_000);
  need(answered(after) && after.body.stdout.includes(BIG) && after.told.changed.length === 0, `after "Trust" the query did not work: ${told(after)}`);
  return 'es: the new certificate refused with a notice; after "Trust" the query works';
}

/** 8. After all the legs: neither the log, nor what the server tells its administrator of itself, nor a file of the window holds the password. The control is a word of a search, which is in the log. */
async function kept(kit) {
  const facts = await onBoth(async (server) => {
    const word = mark('control');
    const asked = await ask(kit, server, `elasticsearch answer ${server}`, { query: `POST /written/_search\n{"query": {"match": {"word": "${word}"}}}` });
    need(answered(asked) && (await kit.logHas(server, word, 10_000)), `${server}: no control: a word of a search is not in the log: ${told(asked)}`);
    const files = await kit.rig.tool.exec(kit.rig.containers[server], ['bash', '-c', 'cat /usr/share/elasticsearch/logs/*']);
    const said = [['its log', await kit.rig.tool.logs(kit.rig.containers[server])], ['the files of its log', files.out]];
    for (const about of ['GET /_tasks?detailed=true', 'GET /_nodes', 'GET /_nodes/hot_threads', 'GET /_cluster/state']) {
      said.push([about, await rawGood(kit, server, about)]);
    }
    const bad = said.filter(([, text]) => holdsWord(text, kit.secret(USER))).map(([what]) => what);
    need(files.out !== '' && bad.length === 0, `${server}: the password is in ${bad.join(', ') || 'no answer: the files of its log were not read'}`);
    return `${server}: its log of ${Math.round(said[0][1].length / 1e3)} KB and ${said.length - 1} more`;
  });
  return `the password is in none of ${facts.join('; ')}; nor in any of ${filesWithout(kit)} files of the window`;
}

/** How many files the window wrote, none of them with the password. */
function filesWithout(kit) {
  const files = fs.readdirSync(kit.at.storageDir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name));
  const bad = files.filter((file) => holdsWord(fs.readFileSync(file, 'latin1'), kit.secret(USER)));
  need(files.length > 0 && bad.length === 0, `of ${files.length} files the password is in ${bad.map((file) => path.basename(file)).join(', ')}`);
  return files.length;
}

/** For a server that is a script (`elasticScripted.cjs`): no login before the person's word, and then an answer. */
async function scripted(kit) {
  await untilAllowed(kit, 'es-plain');
  const name = 'elasticsearch scripted';
  await allowed(kit, 'es-plain', name);
  const result = await ask(kit, 'es-plain', name);
  need(answered(result) && result.body.stdout.includes(`"big":[${BIG}]`), `the scripted server did not answer: ${told(result)}`);
  return `no login before the person's word, and then the answer with ${BIG} after ${result.ms} ms`;
}

const LEGS = [
  ['elasticsearch-answers', answers], ['elasticsearch-wrong-word', wrongWord], ['elasticsearch-no-login-before', noLoginBefore], ['elasticsearch-must-have-tls', mustHaveTls], ['elasticsearch-hashes', hashes],
  ['elasticsearch-bulk-in-part', bulkInPart], ['elasticsearch-changes', changes],
].map(([id, run]) => ({ id, run }));

/** The `ssh` of this road, by its arguments: a program of the extension that an argument could be seen in. */
const ROAD = { pattern: /-W es(?:-plain)?:/, words: "the road's ssh" };

module.exports = { LEGS, SCRIPTED: { id: 'elasticsearch-scripted', run: scripted }, RENEWED: { id: 'elasticsearch-renewed', run: renewed }, KEPT: { id: 'elasticsearch-kept-nowhere', run: kept }, ROAD };
