'use strict';
// The real servers of the road rig (`bridged-db-road-itest.cjs`): one private container network with the databases and two OpenSSH servers. Only the OpenSSH servers are published, on this
// computer's loopback, and a database is named by a word only the network knows, so an entry's host means something on the bridge's server and nowhere else.
//
//   pg         PostgreSQL 17 in the OpenSSH server's own network, on ITS loopback alone: an entry's `localhost`. Its own self-signed certificate; a user each for SCRAM, md5 and `password`.
//   pg-leaf    PostgreSQL 17 whose certificate a private CA signed; it sends the CA's certificate too.
//   pg-plain   PostgreSQL 17 with no TLS.
//   my         MySQL 8.4 with the certificates it makes itself.
//   my-plain   MySQL 8.4 with no TLS.
//   maria      MariaDB 11 with the certificate it makes itself.
//   ms         SQL Server 2022 with the certificate it makes itself.
//   mo         MongoDB 8 that takes TLS only, with a self-signed certificate that each start makes anew; a user each for SCRAM-SHA-256 and SCRAM-SHA-1.
//   mo-plain   MongoDB 7 with no TLS.
//   re         Redis 8 that takes TLS only, with a self-signed certificate; its second start has another one.
//   re-plain   Redis 7.2 with no TLS.
//
// That is the group `clients`, which runs when no group is named. Each other group (`GROUPS`) is a job of its own in CI, so that the servers of all do not share one runner:
//   clickhouse      `dbRoadClickhouseServers.cjs`
//   elasticsearch   `dbRoadElasticServers.cjs`
//   cassandra       `dbRoadCassandraServers.cjs`
//
// Every password is made at run time. The liars of `dbRoadFakes.cjs` run in this process; `ssh -R` of the rig's own puts each at `127.0.0.1:<port>` of the bridge's server.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { masked } = require('./dbRoadLeaks.cjs');
const { until, finished } = require('./dbRoadTool.cjs');
const { CLICKHOUSE_IMAGES, clickhouseServers } = require('./dbRoadClickhouseServers.cjs');
const { ELASTIC_IMAGES, elasticServers } = require('./dbRoadElasticServers.cjs');
const { CASSANDRA_IMAGES, cassandraServers } = require('./dbRoadCassandraServers.cjs');

const IMAGES = {
  postgres: 'postgres:17@sha256:00bac32e99d4924150fa2a55aa5ae7ef0cea493b04f9484af55219ca20152a57',
  mysql: 'mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea',
  mariadb: 'mariadb:11.8@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8',
  mssql: 'mcr.microsoft.com/mssql/server:2022-CU24-ubuntu-22.04@sha256:49b45a911dc535e9345fbfd7101a1bd8a1e190a5f29b877ef75387a061e5fcf0',
  mongo8: 'mongo:8.3.18@sha256:34be06c7f5c32c92e765027e9a06b6dd7765906e724a809e3e988155695bf236',
  mongo7: 'mongo:7.0.50@sha256:2e7d41a1f44c2298ee549ab9be485f1e09fc80864b39d55b2a738d7bd8651208',
  redis8: 'redis:8.12.2@sha256:1a83f8503a70bf0197c8a1dbf96a12ade5954714e9170955cc6e9159431b7a71',
  redis7: 'redis:7.2.17@sha256:6a8e28edea75d4d5e9c98447447cc6c69f5ddb451f79177b10d76e877a6bdee5',
  ...CLICKHOUSE_IMAGES,
  ...ELASTIC_IMAGES,
  ...CASSANDRA_IMAGES,
};

/** The users of every database: `road` signs in by the server's usual method, `cold` signs in once and by one leg only. */
const USER = 'road';
const COLD = 'cold';
/** A word of the kinds that break a command line, an env file or a connection string, and that every server's rules admit; `holdsWord` (`dbRoadLeaks.cjs`) knows it by its last 18 letters. */
const newWord = () => `Aa1 =#"'$HOME%;&${crypto.randomBytes(9).toString('hex')}`;
const quoted = (word) => `'${word.replaceAll("'", "''")}'`;

const SSHD_FILE = [
  'FROM ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b',
  'RUN apt-get -o Acquire::Retries=3 update && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends openssh-server openssl'
  + " && mkdir -p /run/sshd /rig && useradd -m -p '*' bridge && rm -rf /var/lib/apt/lists/*",
  '',
].join('\n');

const SSHD_START = [
  'umask 077', 'printf "%s\\n" "$RIG_HOST_KEY" > /rig/host', 'umask 022', 'printf "%s\\n" "$RIG_AUTHORIZED" > /rig/authorized',
  'printf "%s\\n" "Port 22" "HostKey /rig/host" "AuthorizedKeysFile /rig/authorized" "StrictModes no" "UsePAM no" "PasswordAuthentication no" "PermitRootLogin no" "X11Forwarding no"'
  + ' "MaxStartups 300" "LogLevel VERBOSE" "AllowTcpForwarding $RIG_FORWARDING" > /rig/config',
  'exec /usr/sbin/sshd -D -e -f /rig/config',
].join('\n');

/** A self-signed pair `<name>.key`, `<name>.crt` in the current folder. */
const selfSigned = (name, subject) => `openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=${subject} -addext subjectAltName=DNS:${subject} -keyout ${name}.key -out ${name}.crt 2>/dev/null`;
/** A pair signed by a private CA; the CA's own certificate stands beside it in `ca.crt`. */
const caSigned = (name, subject) => [
  'openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=creds-rig-ca -addext basicConstraints=critical,CA:TRUE -keyout ca.key -out ca.crt 2>/dev/null',
  `openssl req -new -newkey rsa:2048 -nodes -subj /CN=${subject} -keyout ${name}.key -out ${name}.csr 2>/dev/null`,
  `printf "subjectAltName=DNS:${subject}\\nbasicConstraints=CA:FALSE\\n" > ${name}.ext`,
  `openssl x509 -req -in ${name}.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 2 -extfile ${name}.ext -out ${name}.crt 2>/dev/null`,
].join('\n');

const PG_RULES = ['local all all trust', 'host all by_md5 all md5', 'host all by_password all password', 'host all all all scram-sha-256'].join('\n');
const pgUsers = (word) => [
  `create user ${USER} password ${quoted(word)};`, `create user by_password password ${quoted(word)};`, "set password_encryption='md5';", `create user by_md5 password ${quoted(word)};`,
].join('\n');
const myUsers = (word) => [USER, COLD].map((user) => `create user '${user}'@'%' identified by ${quoted(word)};`).join('\n');
/** `ran` counts the runs of a query that leaves a mark. */
const MARK_TABLE = 'create table ran (at int); ';
const MY_MARK = `create database rig; use rig; ${MARK_TABLE} grant all on rig.* to '${USER}'@'%';`;

const pgStart = (certificates, options) => [
  'set -e', 'mkdir -p /rig && cd /rig', certificates, 'printf "%s\\n" "$RIG_RULES" > rules', 'printf "%s\\n" "$RIG_SQL" > /docker-entrypoint-initdb.d/rig.sql', 'chown -R postgres /rig',
  `exec docker-entrypoint.sh postgres -c hba_file=/rig/rules -c log_statement=all -c log_connections=on ${options}`,
].join('\n');
const PG_TLS = '-c ssl=on -c ssl_cert_file=/rig/server.crt -c ssl_key_file=/rig/server.key';
const myStart = (program, options) => ['set -e', 'printf "%s\\n" "$RIG_SQL" > /docker-entrypoint-initdb.d/rig.sql', `exec docker-entrypoint.sh ${program} --skip-name-resolve --general-log=1 --general-log-file=/tmp/general.log ${options}`].join('\n');

const shell = (script) => ['-c', script];

/** The users of the database `rig`, and three documents. The password is in the environment of the container. */
const MONGO_SETUP = [
  "db.createUser({ user: '" + USER + "', pwd: process.env.RIG_WORD, roles: ['readWrite'] });", "db.createUser({ user: 'by_sha1', pwd: process.env.RIG_WORD, roles: ['read'], mechanisms: ['SCRAM-SHA-1'] });",
  "db.c.insertMany([1, 2, 3].map((n) => ({ _id: n, big: Long('9007199254740993') })));",
].join('\n');
const MONGO_TLS = '--tlsMode requireTLS --tlsCertificateKeyFile /rig/server.pem --tlsCAFile /rig/server.crt --tlsAllowConnectionsWithoutCertificates';
const mongoStart = (certificates, options) => [
  'set -e', 'mkdir -p /rig && cd /rig', certificates, 'printf "%s\\n" "$RIG_SETUP" > /docker-entrypoint-initdb.d/rig.js', 'chown -R mongodb /rig', `exec docker-entrypoint.sh mongod --bind_ip_all ${options}`,
].join('\n');
/** The first start runs a server of its own for the setup, so the question goes to the process that stays. */
const mongoUp = (options) => ['bash', '-c', `[ "$(cat /proc/1/comm)" = mongod ] && mongosh --quiet ${options} --eval 'db.hello().ok'`];

/** Its image has no `openssl`, so both certificates come in the environment. The user is made once it listens; the password goes in by standard input, because arguments can be read from outside. */
const REDIS_START = [
  'mkdir -p /rig && cd /rig', 'if [ -e started ]; then printf "%s\n" "$RIG_SECOND" > server.pem; else printf "%s\n" "$RIG_FIRST" > server.pem; fi', 'touch started',
  '(until [ "$(redis-cli $RIG_ASK ping 2> /dev/null)" = PONG ]; do sleep 0.1; done',
  ` printf ">%s" "$RIG_WORD" | redis-cli $RIG_ASK -x acl setuser ${USER} on "~*" "&*" "+@all"; redis-cli $RIG_ASK set big 9007199254740993; redis-cli $RIG_ASK acl setuser default off) &`,
  'exec redis-server --save "" --protected-mode no $RIG_OPTIONS',
].join('\n');
const REDIS_TLS = '--port 0 --tls-port 6379 --tls-cert-file /rig/server.pem --tls-key-file /rig/server.pem --tls-ca-cert-file /rig/server.pem --tls-auth-clients no';
const redisAsk = (command) => ['bash', '-c', `REDISCLI_AUTH="$RIG_WORD" redis-cli $RIG_ASK --no-auth-warning --user ${USER} ${command}`];
const REDIS_LOG = redisAsk('acl log');

/** What each database is: its image, its environment, its start and the question that says it is up. */
function databases(word, adminWord) {
  const pg = (certificates, options) => ({
    image: 'postgres', entry: 'bash', env: { POSTGRES_PASSWORD: adminWord, RIG_RULES: PG_RULES, RIG_SQL: `${pgUsers(word)}\n${MARK_TABLE} grant all on ran to public;` },
    command: shell(pgStart(certificates, options)), up: ['pg_isready', '-q', '-h', '127.0.0.1'],
  });
  const my = (options) => ({
    image: 'mysql', entry: 'bash', env: { MYSQL_ROOT_PASSWORD: adminWord, RIG_SQL: `${myUsers(word)}\n${MY_MARK}` },
    command: shell(myStart('mysqld', `--log-error-verbosity=3 ${options}`)), up: ['mysqladmin', 'ping', '-h', '127.0.0.1', '--silent'],
  });
  const mongo = (image, certificates, options, asked) => ({
    image, entry: 'bash', env: { MONGO_INITDB_ROOT_USERNAME: 'rig_admin', MONGO_INITDB_ROOT_PASSWORD: adminWord, MONGO_INITDB_DATABASE: 'rig', RIG_WORD: word, RIG_SETUP: MONGO_SETUP },
    command: shell(mongoStart(certificates, options)), up: mongoUp(asked),
  });
  const redis = (image, options, asked) => ({
    image, entry: 'bash', certified: true, env: { RIG_WORD: word, RIG_OPTIONS: options, RIG_ASK: asked }, command: shell(REDIS_START), up: redisAsk('get big | grep -q 9007199254740993'),
  });
  return {
    re: redis('redis8', REDIS_TLS, '--tls --insecure'),
    're-plain': redis('redis7', '', ''),
    mo: mongo('mongo8', `${selfSigned('server', 'mo')}\ncat server.key server.crt > server.pem`, MONGO_TLS, '--tls --tlsAllowInvalidCertificates'),
    'mo-plain': mongo('mongo7', 'true', '', ''),
    pg: { ...pg(`${selfSigned('server', 'creds-rig-pg')}\n${selfSigned('next', 'creds-rig-pg')}`, `${PG_TLS} -c listen_addresses=127.0.0.1`), beside: 'road' },
    'pg-leaf': pg(`${caSigned('server', 'pg-leaf')}\ncat ca.crt >> server.crt`, PG_TLS),
    'pg-plain': pg('true', ''),
    my: my(''),
    'my-plain': my('--tls-version= --auto-generate-certs=OFF'),
    maria: {
      image: 'mariadb', entry: 'bash', env: { MARIADB_ROOT_PASSWORD: adminWord, RIG_SQL: `${myUsers(word)}\n${MY_MARK}` },
      command: shell(myStart('mariadbd', '--log-warnings=4')), up: ['mariadb-admin', 'ping', '-h', '127.0.0.1', '--silent'],
    },
    ms: { image: 'mssql', env: { ACCEPT_EULA: 'Y', MSSQL_SA_PASSWORD: adminWord, SQLCMDPASSWORD: adminWord }, command: [], up: msAsk('select 1') },
  };
}

/** A question to SQL Server as its administrator, inside its own container; the administrator's word is in that container's environment. */
const msAsk = (sql) => ['/opt/mssql-tools18/bin/sqlcmd', '-S', '127.0.0.1', '-U', 'sa', '-C', '-b', '-h', '-1', '-W', '-Q', `set nocount on; ${sql}`];

async function keyPair(dir, name) {
  const file = path.join(dir, name);
  const made = await finished('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'rig', '-f', file]);
  if (made.code !== 0) {
    throw new Error(`rig: the key ${name} was not made: ${made.err}`);
  }
  return { file, text: fs.readFileSync(file, 'utf8'), pin: fs.readFileSync(`${file}.pub`, 'utf8').trim().split(/\s+/).slice(0, 2).join(' ') };
}

/** One published OpenSSH server; `forwarding` is its `AllowTcpForwarding`. */
async function startSshd(rig, name, forwarding, port) {
  const env = { RIG_HOST_KEY: rig.hostKey.text.trim(), RIG_AUTHORIZED: rig.userKey.pin, RIG_FORWARDING: forwarding };
  const container = await rig.tool.start(rig.scope, name, { args: ['--network', rig.network, '-p', `127.0.0.1:${port}:22`], env }, rig.sshdImage, ['sh', '-c', SSHD_START]);
  const up = await until(async () => /Server listening/.test(await rig.tool.logs(container)), 20_000);
  if (up === undefined) {
    throw new Error(`rig: the OpenSSH server ${name} did not start: ${(await rig.tool.logs(container)).slice(-400)}`);
  }
  return { container, port };
}

async function startDatabase(rig, name, given) {
  const began = Date.now();
  const joined = given.beside === undefined ? ['--network', rig.network, '--network-alias', name] : ['--network', `container:${rig.sshd.container}`];
  const container = await rig.tool.start(rig.scope, name, { args: [...joined, ...(given.entry === undefined ? [] : ['--entrypoint', given.entry])], env: given.env }, rig.images[given.image], given.command);
  rig.containers[name] = container;
  const up = await until(async () => (await rig.tool.exec(container, given.up, { ms: 15_000 })).code === 0, given.upMs ?? 150_000, 500);
  if (up === undefined) {
    throw new Error(masked(rig.word, `rig: ${name} did not come up: ${(await rig.tool.logs(container)).slice(-800)}`));
  }
  console.log(`rig: ${name} is up after ${Math.round((Date.now() - began) / 1000)} s`);
}

/** What SQL Server and the MySQL with no TLS still need once they are up: SQL Server has no start scripts, and a login without TLS works only for a user the server has met. */
async function finishDatabases(rig) {
  const word = rig.word;
  const sql = `create login ${USER} with password = ${quoted(word)}, check_policy = off; grant view server state to ${USER}; create table ran (at int); create user ${USER} for login ${USER}; grant insert, select on ran to ${USER};`;
  const made = await rig.tool.exec(rig.containers.ms, msAsk(sql).with(-1, sql));
  const met = await rig.tool.exec(rig.containers['my-plain'], ['bash', '-c', `MYSQL_PWD="$(cat)" mysql -u ${USER} -N -e "select 1"`], { input: word });
  for (const [what, answer] of [['the login of SQL Server', made], ['the first login of MySQL without TLS', met]]) {
    if (answer.code !== 0) {
      throw new Error(masked(rig.word, `rig: ${what} was not made: ${answer.out} ${answer.err}`));
    }
  }
}

/** The liars' certificates, made in the OpenSSH container (this computer may have no `openssl`): two self-signed ones, and one that a private CA signed, each `{ cert, key }` without its CA. */
async function certificates(rig) {
  const names = ['one', 'other', 'leaf'];
  const script = ['cd /tmp', selfSigned('one', 'creds-rig-liar'), selfSigned('other', 'creds-rig-liar'), caSigned('leaf', 'creds-rig-liar'), ...names.map((name) => `cat ${name}.crt ${name}.key`)].join('\n');
  const made = await rig.tool.exec(rig.sshd.container, ['sh', '-c', script]);
  const parts = made.out.match(/-----BEGIN [^-]+-----[^-]+-----END [^-]+-----\n?/g) ?? [];
  if (parts.length !== names.length * 2) {
    throw new Error(`rig: the liars' certificates were not made: ${made.err}`);
  }
  const [one, other, leaf] = names.map((_, at) => ({ cert: parts[at * 2], key: parts[at * 2 + 1] }));
  return { certs: [one, other], leaf };
}

/** Two pairs for a server whose image cannot make them, each in one text, by the names of their variables. */
async function certificatePairs(rig) {
  const names = ['RIG_FIRST', 'RIG_SECOND'];
  const script = ['cd /tmp', ...names.map((name) => `${selfSigned(name, 'creds-rig-server')}\ncat ${name}.key ${name}.crt; echo @@`)].join('\n');
  const made = (await rig.tool.exec(rig.sshd.container, ['sh', '-c', script])).out.split('@@\n');
  return Object.fromEntries(names.map((name, at) => [name, made[at].trim()]));
}

/** One `ssh` of the rig's own that brings `backward` (`[port there, port here]`) to the server and takes `onward` (`[port here, host there, port there]`) from it. */
async function carry(rig, { backward = [], onward = [] }) {
  const child = spawn('ssh', [
    '-F', process.platform === 'win32' ? 'NUL' : '/dev/null', '-N', '-T', '-v', '-i', rig.userKey.file, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no',
    '-o', `UserKnownHostsFile=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`, '-o', 'ExitOnForwardFailure=yes', '-p', String(rig.sshd.port),
    ...backward.flatMap(([there, here]) => ['-R', `127.0.0.1:${there}:127.0.0.1:${here}`]), ...onward.flatMap(([here, host, there]) => ['-L', `127.0.0.1:${here}:${host}:${there}`]), 'bridge@127.0.0.1',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); // NOSONAR: the PATH's own ssh, the rig's tool
  let said = '';
  child.stderr.on('data', (chunk) => {
    said += chunk;
  });
  const over = new Promise((resolve) => {
    child.once('close', resolve);
    child.once('error', resolve);
  });
  rig.scope.after(() => {
    child.kill();
    return over;
  });
  const ready = await until(() => (said.match(/remote forward success/g) ?? []).length >= backward.length && /Entering interactive session/.test(said), 20_000, 50);
  if (ready === undefined) {
    throw new Error(`rig: the liars' own ssh did not open: ${said.slice(-600)}`);
  }
}

/** What a job can start: its databases, and what they need once they are up. */
const GROUPS = {
  clients: { databases, finish: finishDatabases },
  clickhouse: { databases: clickhouseServers, finish: () => undefined },
  elasticsearch: { databases: elasticServers, finish: () => undefined },
  cassandra: { databases: cassandraServers, finish: () => undefined },
};

/**
 * Everything of one group up: `{ tool, scope, dir, group }` in, the rig out: `word` (the entries' password), `userKey`, `hostKey`, `sshd` and `closed` (`{ container, port }`; the second forbids forwarding), `containers`, and
 * `adminWord`. `ports` is two free loopback ports.
 */
async function startServers({ tool, scope, dir, ports, images = IMAGES, group = 'clients' }) {
  const rig = { tool, scope, dir, images, containers: {}, word: newWord(), network: tool.nameOf('dbroad-net') };
  const adminWord = `Aa1!${crypto.randomBytes(12).toString('hex')}`;
  [rig.hostKey, rig.userKey] = await Promise.all([keyPair(dir, 'host_key'), keyPair(dir, 'user_key')]);
  const folder = path.join(dir, 'sshd-image');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'Containerfile'), SSHD_FILE);
  rig.sshdImage = `creds-dbroad-sshd:${crypto.randomBytes(6).toString('hex')}`;
  scope.after(() => tool.call(['rmi', '-f', rig.sshdImage]));
  scope.after(() => tool.call(['network', 'rm', rig.network]));
  const { databases: ofGroup, finish } = GROUPS[group];
  const given = ofGroup(rig.word, adminWord);
  const built = (async () => {
    await Promise.all([tool.must(['build', ...tool.label, '-t', rig.sshdImage, '-f', path.join(folder, 'Containerfile'), folder], { ms: 300_000 }), tool.must(['network', 'create', rig.network])]);
    [rig.sshd, rig.closed] = await Promise.all([startSshd(rig, 'road', 'yes', ports[0]), startSshd(rig, 'closed', 'no', ports[1])]);
  })();
  const network = until(async () => (await tool.call(['network', 'inspect', rig.network])).code === 0, 60_000);
  let made;
  const pairs = () => (made ??= certificatePairs(rig));
  await Promise.all([built, ...Object.entries(given).map(async ([name, one]) => {
    await (one.beside === undefined && !one.certified ? network : built);
    rig.pairs = one.certified ? await pairs() : rig.pairs;
    await startDatabase(rig, name, one.certified ? { ...one, env: { ...one.env, ...rig.pairs } } : one);
  })]);
  await finish(rig);
  return rig;
}

module.exports = { startServers, certificates, carry, msAsk, IMAGES, REDIS_LOG, USER, COLD, newWord };
