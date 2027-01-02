// The clients of the cloud storages against real servers (issue #519, step 4): the product's own `S3_CLIENT`, `BLOB_CLIENT` and `TABLE_CLIENT` from `out/`, each behind the product's own sending
// (`cloudRoad.ts`), ask VersityGW and Azurite, which check every signature.
//
//   npm run compile && node scripts/cloud-storage-itest.cjs        (Linux with Docker and the openssl program)
//
// The servers are in `lib/cloudServers.cjs`, the made-up data and the rig's own signing in `lib/cloudFill.cjs`, the rows in `lib/cloudRows.cjs`: one line each, PASS or FAIL with its fact. A storage
// whose client is not in the product yet says SKIP; its server is started and filled all the same.
//
// What it cannot show: the error texts of the real clouds, a region or an expired token that is wrong there, and more than 1000 tables. Those are for the check by hand.
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');
const harnessScope = require('./lib/harnessScope.cjs');
const owned = require('./lib/leftovers.cjs');
const { FILLS, PROBES, send } = require('./lib/cloudFill.cjs');
const { ROWS, STORAGES, noSecret } = require('./lib/cloudRows.cjs');
const servers = require('./lib/cloudServers.cjs');
const { ledgerOf, need } = require('./lib/dbRoadKit.cjs');
const { toolOf } = require('./lib/dbRoadTool.cjs');

const SRC = path.join(__dirname, '..', 'src');
const OUT = path.join(__dirname, '..', 'out');

/** The client of a storage; `undefined` while its module is not written. A module without its client is a fault. */
function clientOf({ module, client }) {
  if (!fs.existsSync(path.join(SRC, `${module}.ts`))) {
    return undefined;
  }
  const found = require(path.join(OUT, `${module}.js`))[client];
  need(typeof found?.parse === 'function', `src/${module}.ts has no ${client}`);
  return found;
}

/** Another secret of the same form. */
const wrongKeys = (keys) => ({ ...servers.madeKeys(), s3: { ...servers.madeKeys().s3, keyId: keys.s3.keyId } });
const secretsOf = ({ azure, s3 }) => [azure, s3.secret].flatMap((key) => [key, encodeURIComponent(key)]);

/** The product's sending, led to a port of this computer, with the rig's authority beside the public ones. */
function askOf({ port, ca }) {
  const { cloudAsk } = require(path.join(OUT, 'cloudRoad.js'));
  const connect = (options) => tls.connect({ ...options, host: '127.0.0.1', port, ca: [...options.ca, ca] });
  return cloudAsk({ signals: [], timeoutMs: 30_000, proxyIsSet: false, connect });
}

/** What the rows of one storage get: `say` is one command of an agent, for an entry of `*` unless the row says another. Every text that comes back is kept for the last row. */
function kitOf(storage, { at, keys, client }) {
  const about = STORAGES[storage];
  const store = require(path.join(OUT, 'cloudStore.js'));
  const { boundCommand } = require(path.join(OUT, 'cloudUse.js'));
  const wrong = wrongKeys(keys);
  const told = [];
  const signed = [];
  let asked = 0;
  const send = askOf(at);
  const ask = (host, request) => {
    asked += 1;
    signed.push(...[/Signature=(\w+)/, /SharedKey \w+:(\S+)/].flatMap((shape) => shape.exec(request.headers?.Authorization ?? request.headers?.authorization ?? '')?.[1] ?? []));
    return send(host, request);
  };
  const run = async (query, { scope = '*', wrong: isWrong = false }) => {
    const read = store.readCloudStore(...about.stored(store, isWrong ? wrong : keys, scope));
    need(read.ok, `the entry cannot be read: ${read.sentence}`);
    const command = client.parse(query);
    need(!('refusal' in command), `${query}: refused: ${command.refusal}`);
    const bound = boundCommand(read.store, command);
    return 'refusal' in bound ? { exitCode: 1, stdout: '', stderr: bound.refusal } : bound.send(ask);
  };
  return {
    ...about, storage, asked: () => asked, told: () => told,
    get secrets() {
      return [...secretsOf(keys), ...secretsOf(wrong), ...signed];
    },
    async say(query, given = {}) {
      const end = await run(query, given).catch((error) => {
        told.push(String(error.message));
        throw error;
      });
      told.push(end.stdout, end.stderr);
      return end;
    },
  };
}

/** A server that takes any signature proves nothing. */
async function checksKeys(storage, at, keys) {
  const right = await send(at, PROBES[storage](keys));
  const wrong = await send(at, PROBES[storage](wrongKeys(keys)));
  need(right.status === 200 && wrong.status === 403, `the right key got ${right.status} and the wrong one ${wrong.status}`);
  return 'the right key is let in, and a wrong one is not';
}

async function measuredStorage(storage, { at, keys, leg }) {
  await leg(`${storage} filled`, async () => {
    await FILLS[storage](at, keys);
    return 'the made-up data is there';
  });
  await leg(`${storage} checks-keys`, () => checksKeys(storage, at, keys));
  const client = clientOf(STORAGES[storage]);
  if (client === undefined) {
    console.log(`SKIP  ${storage}: src/${STORAGES[storage].module}.ts is not written yet, so none of its ${ROWS[storage].length + 1} rows ran`);
    return;
  }
  const kit = kitOf(storage, { at, keys, client });
  for (const { id, run } of ROWS[storage]) {
    await leg(`${storage} ${id}`, () => run(kit));
  }
  await leg(`${storage} no-secret`, () => noSecret(kit));
}

/** The run. `start` is Docker's unless a person drives the rig by hand with servers of their own. */
async function measured(scope, { start = (given) => servers.startServers({ tool: toolOf(), ...given }) } = {}) {
  const dir = owned.ownedDir(scope, 'cloudrig');
  const keys = servers.madeKeys();
  const ca = servers.makeCertificates(dir);
  const ports = await start({ scope, dir, keys, ca });
  console.log(`rig: everything is up ${Math.round(process.uptime())} s after the start`);
  const { leg, results } = ledgerOf(keys.azure);
  for (const storage of ['blob', 'table', 's3']) {
    await measuredStorage(storage, { at: { storage, port: ports[storage], ca }, keys, leg });
  }
  const failed = [...results].filter(([, ok]) => !ok).map(([id]) => id);
  console.log(`\n${results.size - failed.length} of ${results.size} rows passed after ${Math.round(process.uptime())} s${failed.length === 0 ? '' : `; failed: ${failed.join(', ')}`}`);
  return failed.length === 0 ? 0 : 1;
}

/** Why this computer does not run the rig, or `undefined`. A CI runner always runs it: there a missing docker is a failure. */
async function whyNotHere() {
  if (process.platform !== 'linux') {
    return `it needs Linux's docker, and this is ${process.platform}`;
  }
  return process.env.CI === 'true' || (await toolOf().call(['version'], { ms: 20_000 })).code === 0 ? undefined : 'docker does not answer';
}

if (require.main === module) {
  harnessScope.run(async (scope) => {
    const why = await whyNotHere();
    if (why !== undefined) {
      console.log(`SKIP — the cloud storages: ${why}`);
      return 0;
    }
    return measured(scope);
  });
}

module.exports = { measured };
