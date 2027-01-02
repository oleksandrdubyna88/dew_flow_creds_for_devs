// A bridged query of MongoDB, of Redis and of ClickHouse on Windows (issue #519, steps 2 and 3): the product's own `runBridgedDbQuery` from `out/` in a Windows process, Windows' own `ssh.exe -W`, and real servers inside WSL
// (`lib/mongoInWsl.sh`). Elasticsearch and Cassandra have one leg each, against a server that is a script (`lib/elasticScripted.cjs`, `lib/dbRoadCassandraScripted.cjs`): what differs on Windows is `ssh.exe`, and the real servers need a gigabyte each. The legs are the ones of the road rig on Linux (`lib/dbRoadMongo.cjs`, `lib/dbRoadRedis.cjs`, `lib/dbRoadClickhouse.cjs`); a leg that was not measured is a FAIL.
//
//   npm run compile && node scripts/bridged-mongo-windows-itest.cjs        (Windows with WSL 2; in the default distribution OpenSSH's server, openssl, node, redis-server, the mongod that BRIDGED_MONGOD names and the clickhouse that BRIDGED_CLICKHOUSE names)
const path = require('node:path');
const fs = require('node:fs');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const harnessScope = require('./lib/harnessScope.cjs');
const owned = require('./lib/leftovers.cjs');
const { openWindow } = require('./lib/dbRoadProduct.cjs');
const { kitOf, ledgerOf, freePort } = require('./lib/dbRoadKit.cjs');
const { newWord } = require('./lib/dbRoadServers.cjs');
const { finished, until } = require('./lib/dbRoadTool.cjs');
const clickhouse = require('./lib/dbRoadClickhouse.cjs');
const elasticsearch = require('./lib/dbRoadElastic.cjs');
const cassandra = require('./lib/dbRoadCassandra.cjs');
const LEGS = [...['Mongo', 'Redis'].flatMap((type) => require(`./lib/dbRoad${type}.cjs`).LEGS), ...clickhouse.LEGS, elasticsearch.SCRIPTED, cassandra.SCRIPTED];

/** Why this computer does not run it, or `undefined`. In CI a missing piece is a failure. */
function whyNotHere() {
  if (process.platform !== 'win32') {
    return `it needs Windows, and this is ${process.platform}`;
  }
  const missing = ['BRIDGED_MONGOD', 'BRIDGED_CLICKHOUSE'].filter((name) => process.env[name] === undefined);
  return missing.length === 0 ? undefined : `${missing.join(' and ')}: no server inside WSL is named`;
}

/** The servers inside WSL: `{ hostPin, log(name), tables(name) }`. The scope ends them. */
async function startInWsl(scope, { word, publicKey, ports }) {
  // WSL starts in the same folder, so the scripts go by their names.
  const child = spawn('wsl.exe', ['-u', 'root', '-e', 'bash', 'mongoInWsl.sh', process.env.BRIDGED_MONGOD, 'mongoSetup.cjs', process.env.BRIDGED_CLICKHOUSE, ...ports.map(String)], { cwd: path.join(__dirname, 'lib'), windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] }); // NOSONAR: the rig's own tool
  const over = new Promise((resolve) => {
    child.once('close', resolve);
    child.once('error', resolve);
  });
  child.stdin.on('error', () => undefined);
  scope.after(() => {
    child.stdin.end();
    return over;
  });
  const lines = [];
  readline.createInterface({ input: child.stdout }).on('line', (line) => lines.push(line));
  child.stdin.write(`${word}\n${publicKey}\n`);
  const said = await until(() => lines.find((line) => line === 'READY' || line.startsWith('FAILED')) ?? (child.exitCode === null ? undefined : 'it ended'), 120_000, 100);
  if (said !== 'READY') {
    throw new Error(`rig: the servers inside WSL did not start: ${said} ${lines.join(' | ').slice(-800)}`);
  }
  const hostPin = lines.find((line) => line.startsWith('HOSTKEY ')).slice('HOSTKEY '.length);
  let turn = Promise.resolve();
  const read = async (order) => {
    lines.length = 0;
    child.stdin.write(`${order}\n`);
    await until(() => lines.at(-1) === 'END', 20_000, 50);
    return lines.join('\n');
  };
  const inTurn = (order) => {
    turn = turn.then(() => read(order));
    return turn;
  };
  return { hostPin, log: (name) => inTurn(`log ${name}`), tables: (name) => inTurn(`tables ${name}`) };
}

async function measured(scope) {
  const dir = owned.ownedDir(scope, 'mongo-windows');
  const keyFile = path.join(dir, 'user_key');
  const made = await finished('ssh-keygen.exe', ['-q', '-t', 'ed25519', '-N', '', '-C', 'rig', '-f', keyFile]);
  if (made.code !== 0) {
    throw new Error(`rig: the key was not made: ${made.err}`);
  }
  const ports = [];
  while (ports.length < 10) {
    ports.push(await freePort());
  }
  const word = newWord();
  const wsl = await startInWsl(scope, { word, publicKey: fs.readFileSync(`${keyFile}.pub`, 'utf8').trim(), ports });
  const storageDir = path.join(dir, 'storage dir');
  fs.mkdirSync(storageDir);
  const window = await openWindow({ storageDir, ports: { road: ports[0], closed: ports[0] }, user: 'root', keyText: fs.readFileSync(keyFile, 'utf8'), hostPin: wsl.hostPin });
  const rig = { scope, word, containers: { mo: 'mo', 'mo-plain': 'mo-plain', ch: 'ch', 'ch-plain': 'ch-plain', 'es-plain': 'es-plain', 'ca-scripted': 'ca-scripted' }, tool: { logs: wsl.log } };
  const kit = Object.assign(kitOf({ rig, window, at: { storageDir } }), {
    mongo: { mo: { host: '127.0.0.1', port: ports[1] }, 'mo-plain': { host: '127.0.0.1', port: ports[2] } },
    redis: { re: { host: '127.0.0.1', port: ports[3] }, 're-plain': { host: '127.0.0.1', port: ports[4] } }, redisLog: wsl.log,
    clickhouse: { ch: { host: '127.0.0.1', port: ports[5] }, 'ch-plain': { host: '127.0.0.1', port: ports[6] } }, clickhouseTables: wsl.tables, reach: ({ port }) => port,
    elasticsearch: { 'es-plain': { host: '127.0.0.1', port: ports[8] } },
    cassandra: { 'ca-scripted': { host: '127.0.0.1', port: ports[9] } },
  });
  const { leg, results } = ledgerOf(word);
  console.log(`rig: everything is up ${Math.round(process.uptime())} s after the start`);
  await Promise.all(LEGS.map(({ id, run }) => leg(id, () => run(kit))));
  await leg(clickhouse.KEPT.id, () => clickhouse.KEPT.run(kit));
  await leg('password-kept', async () => {
    const said = JSON.stringify([kit.calls, window.journal]);
    if (kit.calls.length === 0 || said.includes(word.slice(-18))) {
      throw new Error('an answer or the journal holds the password');
    }
    return `${kit.calls.length} calls: no answer and no journal line holds the password`;
  });
  const failed = [...results].filter(([, ok]) => !ok).map(([id]) => id);
  console.log(`\n${results.size - failed.length} of ${results.size} legs passed after ${Math.round(process.uptime())} s${failed.length === 0 ? '' : `; failed: ${failed.join(', ')}`}`);
  return failed.length === 0 ? 0 : 1;
}

if (require.main === module) {
  harnessScope.run(async (scope) => {
    const why = whyNotHere();
    if (why === undefined) {
      return measured(scope);
    }
    console.log(`SKIP: MongoDB, Redis, ClickHouse and Cassandra through a bridge on Windows: ${why}`);
    return process.env.CI === 'true' ? 1 : 0;
  });
}
