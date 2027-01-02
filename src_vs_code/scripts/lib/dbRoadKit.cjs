'use strict';
// What the legs of the road rig share: the ledger (one line a leg; a leg that was not measured is a failure), the way a leg fails, a liar or a relay put on the bridge's server, and the words of
// what a server saw. The legs themselves are in `dbRoadLegs.cjs` (the certificate, the password, the refusals) and `dbRoadLeftovers.cjs` (what is left behind).
const fs = require('node:fs');
const net = require('node:net');
const { startFake, startRelay } = require('./dbRoadFakes.cjs');
const { leaksIn, masked } = require('./dbRoadLeaks.cjs');
const { carry, REDIS_LOG, USER } = require('./dbRoadServers.cjs');
const { CLICKHOUSE_TABLES } = require('./dbRoadClickhouseServers.cjs');
const { CASSANDRA_FILES_WITH } = require('./dbRoadCassandraServers.cjs');
const { storedOf } = require('./dbRoadProduct.cjs');
const { until } = require('./dbRoadTool.cjs');

/** Fails the leg with `text` unless `holds`. */
function need(holds, text) {
  if (!holds) {
    throw new Error(text);
  }
}

/** The ledger: `leg(id, run)` prints `PASS  <id>  <fact>` or `FAIL  <id>  <why>`; `word` is masked in what is printed. */
function ledgerOf(word, log = console.log) {
  const results = new Map();
  const printed = (text) => masked(word, String(text)).replaceAll(/\s*\n\s*/g, ' | ');
  return {
    results,
    async leg(id, run) {
      const began = Date.now();
      const [ok, fact] = await run().then((text) => [true, text], (error) => [false, error.message]);
      results.set(id, ok);
      log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${printed(fact)} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
    },
  };
}

/** What a call came to, for the words of a failure. */
const told = (result) => {
  const { exitCode, stdout, stderr, timedOut, error } = result.body ?? {};
  return JSON.stringify({ status: result.status, threw: result.threw, exitCode, timedOut, stdout: stdout?.slice(0, 200), stderr: stderr?.slice(0, 400), error, notes: result.notes?.map((line) => line.slice(0, 400)), ms: result.ms });
};
const answered = (result) => result.status === 200 && result.body.exitCode === 0;

/** Every process argument on this computer, one text a process: what any other user's program can read. */
function commandLines() {
  need(process.platform === 'linux', 'not measured: the arguments of every process are read from /proc');
  return fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
    try {
      const text = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      return text === '' ? [] : [text.replaceAll('\0', ' ')];
    } catch {
      return []; // it ended meanwhile
    }
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const asked = net.createServer();
    asked.once('error', reject);
    asked.listen(0, '127.0.0.1', () => {
      const { port } = asked.address();
      asked.close(() => resolve(port));
    });
  });
}

/** What one connection of a liar saw, in words. */
const seenIn = (record) => {
  const size = record.raw.reduce((sum, chunk) => sum + chunk.length, 0);
  const extra = [record.login ? 'a login began' : 'no login began', ...(record.proof ? ['a SCRAM proof'] : []), ...(record.askedForKey ? ['a request for its RSA key'] : [])];
  return `${size} bytes, TLS ${record.secured ? 'finished' : 'not finished'}, ${extra.join(', ')}`;
};

/** The kit of a run: `{ rig, window, at }` with the shorthands of the legs. */
function kitOf({ rig, window, at, processes = commandLines }) {
  let nextPort = 21000;
  const secret = (user, nonces = []) => ({ user, word: rig.word, nonces });
  const kit = {
    rig, window, at, processes, calls: [],
    mongo: { mo: { host: 'mo', port: 27017 }, 'mo-plain': { host: 'mo-plain', port: 27017 } },
    redis: { re: { host: 're', port: 6379 }, 're-plain': { host: 're-plain', port: 6379 } },
    redisLog: async (name) => (await rig.tool.exec(rig.containers[name], REDIS_LOG)).out,
    clickhouse: { ch: { host: 'ch', port: 8443 }, 'ch-plain': { host: 'ch-plain', port: 8123 } },
    clickhouseTables: async (name) => (await rig.tool.exec(rig.containers[name], CLICKHOUSE_TABLES)).out,
    elasticsearch: { es: { host: 'es', port: 9200 }, 'es-plain': { host: 'es-plain', port: 9200 } },
    cassandra: { ca: { host: 'ca', port: 9042 }, 'ca-plain': { host: 'ca-plain', port: 9042 } },
    cassandraFilesWith: async (name, text) => (await rig.tool.exec(rig.containers[name], CASSANDRA_FILES_WITH, { input: text })).out,
    /** An entry's connection, by the rig's own user and password unless the leg says another. */
    stored: (dbType, given) => storedOf(dbType, { user: USER, word: rig.word, database: { postgres: 'postgres', mysql: '', mssql: 'master', mongodb: 'rig', redis: '0', clickhouse: 'rig', elasticsearch: '', cassandra: 'rig' }[dbType], ...given }),
    /** One query; `call.onStart` runs when its turn comes. */
    async ask(call) {
      const result = await window.ask(call);
      kit.calls.push(result);
      return result;
    },
    /** A liar at `127.0.0.1:<there>` of the bridge's server; `shows` is how it meets each connection, the last one from then on. */
    async liar(type, shows) {
      const liar = await startFake(rig.scope, type, (n) => shows[Math.min(n, shows.length - 1)]);
      liar.there = nextPort;
      nextPort += 1;
      await carry(rig, { backward: [[liar.there, liar.port]] });
      return liar;
    },
    /** A relay in front of a real server, at `127.0.0.1:<there>` of the bridge's server. */
    async relay(host, port) {
      const here = await freePort();
      const relay = await startRelay(rig.scope, { host: '127.0.0.1', port: here });
      relay.there = nextPort;
      nextPort += 1;
      await carry(rig, { backward: [[relay.there, relay.port]], onward: [[here, host, port]] });
      return relay;
    },
    /** A port of this computer that leads to a server as the bridge's server sees it, for what the rig says to it by itself. */
    async reach({ host, port }) {
      const here = await freePort();
      await carry(rig, { onward: [[here, host, port]] });
      return here;
    },
    /** Asks the liar as its entry `name`. */
    askLiar: (liar, name, more = {}) => kit.ask({ name, dbType: liar.type, stored: kit.stored(liar.type, { host: '127.0.0.1', port: liar.there }), query: 'select 519', ...more }),
    leaks: (liar) => leaksIn(liar.received(), secret(USER, liar.nonces())),
    secret,
    /** Fails the leg when a liar holds the password in any form but the `allowed` ones. */
    keepsNothing(liar, what, allowed = []) {
      const found = kit.leaks(liar).filter((name) => !allowed.includes(name));
      need(found.length === 0, `${what}: the server got ${found.join(', ')}`);
    },
    logHas: async (name, text, ms = 3_000) => (await until(async () => (await rig.tool.logs(rig.containers[name])).includes(text), ms)) === true,
  };
  return kit;
}

module.exports = { need, ledgerOf, told, answered, seenIn, kitOf, commandLines, freePort };
