// The road of a bridged database query, from the entry to the answer, against real servers (issue #519): the product's own `runBridgedDbQuery` from `out/`, its `ssh -W`, its look at the
// certificate, its rule and its clients in the image built from the shipped recipe. Docker stands in for wslc: the product gives both the same words.
//
//   npm run compile && node scripts/bridged-db-road-itest.cjs        (Linux with Docker and OpenSSH's client)
//
// MongoDB and Redis have no client in the image: the extension asks them itself (`lib/dbRoadMongo.cjs`, `lib/dbRoadRedis.cjs`).
//
// The rig is `lib/dbRoadServers.cjs` (PostgreSQL, MySQL, MariaDB, SQL Server, MongoDB, Redis and the bridge's server on a private network) and `lib/dbRoadFakes.cjs` (servers that lie). The legs are in
// `lib/dbRoadLegs.cjs` and `lib/dbRoadLeftovers.cjs`: one line each, PASS or FAIL with its fact; a leg that was not measured, or whose control did not show the danger, is a FAIL.
//
// The lock (`lib/dbServedJobs.cjs`, the job `bridged-db-container`): the list and the product's table must name the same builds of the platform `container`, the product's own check must read each in the
// image, and every leg of its list must have passed here. So a served row without a proof of this run is red.
const fs = require('node:fs');
const path = require('node:path');
const harnessScope = require('./lib/harnessScope.cjs');
const owned = require('./lib/leftovers.cjs');
const { toolOf } = require('./lib/dbRoadTool.cjs');
const servers = require('./lib/dbRoadServers.cjs');
const { product, openWindow } = require('./lib/dbRoadProduct.cjs');
const { kitOf, ledgerOf, freePort } = require('./lib/dbRoadKit.cjs');
const { SERVED_JOBS, servedBuilds, keyOf, wordsOf } = require('./lib/dbServedJobs.cjs');
const roadLegs = require('./lib/dbRoadLegs.cjs');
const mongo = require('./lib/dbRoadMongo.cjs');
const redis = require('./lib/dbRoadRedis.cjs');
const { leftovers, LEFTOVER_LEGS, watchArguments } = require('./lib/dbRoadLeftovers.cjs');

const { TYPES, legsOf, noWay } = roadLegs;
const LAST_LEGS = [...roadLegs.LAST_LEGS, mongo.RENEWED, redis.RENEWED];

const COMMON = ['no-way', 'secrets', ...LEFTOVER_LEGS];
const FIRST_LEGS = [...TYPES.flatMap(legsOf), ...mongo.LEGS, ...redis.LEGS];
const LEGS = [...FIRST_LEGS.map(({ id }) => id), ...LAST_LEGS.map(({ id }) => id), ...COMMON];

/** The client image, built from the shipped recipe by the product's own words. */
async function clientImage(tool, scope) {
  const { imageTagOf, buildArgv, DB_CONTAINERFILE } = product();
  const recipe = path.join(__dirname, '..', 'containers', DB_CONTAINERFILE);
  const image = imageTagOf(fs.readFileSync(recipe, 'utf8'));
  scope.after(() => tool.call(['rmi', '-f', image]));
  const began = Date.now();
  await tool.must(buildArgv({ tool: tool.exe, image }, recipe), { ms: 600_000 });
  console.log(`rig: the client image ${image} was built by the product's words in ${Math.round((Date.now() - began) / 1000)} s`);
  return image;
}

const BUILDS = SERVED_JOBS['bridged-db-container'];

/** What is wrong with one build of the job's list: it is not the image's, or a leg of its list did not pass. */
async function lockedBuild(window, results, build) {
  const verdict = await window.check(build.client);
  if (!verdict.ok) {
    return [`${wordsOf(build)}: the product's check refused the image: ${verdict.sentence}`];
  }
  const found = { client: build.client, platform: 'container', vendor: verdict.vendor, version: verdict.version, tag: verdict.tag, driver: verdict.driver?.version };
  console.log(`BUILD ${wordsOf(found)}`);
  const other = keyOf(found) === keyOf(build) ? [] : [`${wordsOf(build)}: the image holds another build`];
  return [...other, ...build.legs.filter((id) => results.get(id) !== true).map((id) => `${wordsOf(build)}: the leg ${id} did not pass`)];
}

/** The lock: the list of this job (`lib/dbServedJobs.cjs`) against the product's table, the image and the legs of this run. */
async function lock(window, results) {
  const served = servedBuilds(product().profile.BRIDGED_DB_PROFILES).filter((build) => build.platform === 'container').map(keyOf);
  const listed = BUILDS.map(keyOf);
  const differ = [...served.filter((key) => !listed.includes(key)).map((key) => `${key}: served, and not in the list of this job`), ...listed.filter((key) => !served.includes(key)).map((key) => `${key}: in the list of this job, and not served`)];
  return [...differ, ...(await Promise.all(BUILDS.map((build) => lockedBuild(window, results, build)))).flat()];
}

/** The run: `tool`, `images` and `processes` are the CI's unless a person drives the rig by hand from another computer. */
async function measured(scope, { tool = toolOf(), dir = owned.ownedDir(scope, 'dbroad'), images, processes } = {}) {
  const ports = [await freePort(), await freePort()];
  const [rig, image] = await Promise.all([servers.startServers({ tool, scope, dir, ports, images }), clientImage(tool, scope)]);
  const storageDir = path.join(dir, 'storage dir');
  fs.mkdirSync(storageDir, { mode: 0o700 });
  const at = { storageDir, image, tool: tool.exe, ports: { road: ports[0], closed: ports[1] }, keyText: rig.userKey.text, hostPin: rig.hostKey.pin };
  const window = await openWindow(at);
  const kit = Object.assign(kitOf({ rig, window, at, processes }), await servers.certificates(rig));
  const { leg, results } = ledgerOf(rig.word);
  console.log(`rig: everything is up ${Math.round(process.uptime())} s after the start`);
  const secrets = watchArguments(kit);
  await Promise.all([...FIRST_LEGS.map(({ id, run }) => leg(id, () => run(kit))), leg('no-way', () => noWay(kit))]);
  await Promise.all([leftovers(kit, leg), ...LAST_LEGS.map(({ id, run }) => leg(id, () => run(kit)))]);
  await leg('secrets', secrets);
  const problems = await lock(window, results);
  problems.forEach((line) => console.log(`LOCK  ${line}`));
  const failed = LEGS.filter((id) => results.get(id) !== true);
  console.log(`\n${LEGS.length - failed.length} of ${LEGS.length} legs passed after ${Math.round(process.uptime())} s${failed.length === 0 ? '' : `; failed: ${failed.join(', ')}`}`);
  return failed.length === 0 && problems.length === 0 ? 0 : 1;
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
      console.log(`SKIP — the road rig: ${why}`);
      return 0;
    }
    return measured(scope);
  });
}

module.exports = { measured };
