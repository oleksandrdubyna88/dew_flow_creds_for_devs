import type { DbEngine } from './dbEngine';
import type { DbPlatform } from './bridgedDbProfile';
import type { DbAddress, DbTlsRefusal } from './bridgedDbRoad';
import type { DbProbeFailure } from './dbCertProbe';
import type { TunnelFailure } from './dbTunnel';

/**
 * The journal sentences of a bridged database `query` (the E1.6 spec §S6.15 Z3, DR1-DR6). Pure, no `vscode`.
 *
 * <p>The agent reads none of these: on a bridge it reads `BRIDGE_USE_REFUSED(<entry of the call>)` and nothing else. Each sentence says what the code has
 * just checked and nothing about what comes next, and none holds a value or any other text of the stored connection: a setting is named only when it is
 * on a fixed list of the client's own setting names kept here, and by that list's spelling, never by what the connection said.</p>
 */

/** The program each database type is launched as. The others have none here: the extension asks them itself, so a refusal names the database. */
const CLIENT_NAMES: Readonly<Record<DbEngine, string>> = { postgres: 'psql', mysql: 'mysql', mssql: 'sqlcmd', mongodb: 'MongoDB', redis: 'Redis', clickhouse: 'ClickHouse', elasticsearch: 'Elasticsearch', cassandra: 'Cassandra' };

/** The client's program name for a type; a type the code does not know is named by the words `a database client`. */
export function clientNameOf(dbType: DbEngine): string {
  return CLIENT_NAMES[dbType] ?? 'a database client';
}

const SYSTEM_NAMES: Readonly<Partial<Record<DbPlatform, string>>> = { linux: 'Linux', win32: 'Windows', darwin: 'macOS', container: 'a Linux container on this machine' };

/** The system as a person names it: `Linux`, `Windows`, `macOS`, or the platform's own name. */
export function systemNameOf(platform: DbPlatform): string {
  return SYSTEM_NAMES[platform] ?? platform;
}

/** A type the extension asks itself, on a system where that was not measured. */
export function OWN_CLIENT_NOT_HERE(dbType: DbEngine, platform: DbPlatform): string {
  return `${clientNameOf(dbType)} can be queried through a Remote Bridge from Windows and Linux. On ${systemNameOf(platform)} it was not measured yet.`;
}

/** DR1: the pair is not served. */
export function DR1(client: string, platform: DbPlatform): string {
  return `A Remote Bridge runs a database query only with a client and system whose behaviour was measured. ${client} on ${systemNameOf(platform)} is not among them.`;
}

/**
 * The names of the settings each dialect knows, in the spelling a person writes them: the only words a journal sentence may quote of a stored
 * connection. libpq's connection keywords; the mysql client's own options (and a connector's names for the same things); the keys an ADO or an ODBC
 * string uses. A key that is not on its list is named by the words `an unknown setting`, so no sentence holds a word the stored connection chose.
 */
const LIBPQ_KEYS = ['host', 'hostaddr', 'port', 'dbname', 'user', 'password', 'passfile', 'require_auth', 'channel_binding', 'connect_timeout', 'client_encoding', 'options',
  'application_name', 'fallback_application_name', 'keepalives', 'keepalives_idle', 'keepalives_interval', 'keepalives_count', 'tcp_user_timeout', 'replication',
  'gssencmode', 'sslmode', 'sslcompression', 'sslcert', 'sslkey', 'sslpassword', 'sslcertmode', 'sslrootcert', 'sslcrl', 'sslcrldir', 'sslsni', 'sslkeylogfile',
  'requirepeer', 'ssl_min_protocol_version', 'ssl_max_protocol_version', 'min_protocol_version', 'max_protocol_version', 'krbsrvname', 'gsslib', 'gssdelegation',
  'service', 'servicefile', 'target_session_attrs', 'load_balance_hosts'];
const MYSQL_KEYS = ['ssl-mode', 'ssl-ca', 'ssl-capath', 'ssl-cert', 'ssl-key', 'ssl-cipher', 'ssl-crl', 'ssl-crlpath', 'ssl-fips-mode', 'tls-version', 'tls-ciphersuites',
  'get-server-public-key', 'server-public-key-path', 'default-auth', 'plugin-dir', 'enable-cleartext-plugin', 'socket', 'protocol', 'compress', 'connect-timeout',
  'local-infile', 'init-command', 'default-character-set', 'character-sets-dir', 'login-path', 'defaults-file', 'defaults-extra-file', 'usessl', 'requiressl',
  'verifyservercertificate', 'allowpublickeyretrieval', 'sslmode'];
const ADO_KEYS = ['server', 'data source', 'address', 'addr', 'network address', 'port', 'database', 'initial catalog', 'user id', 'uid', 'user', 'username', 'password', 'pwd',
  'encrypt', 'trustservercertificate', 'trust server certificate', 'hostnameincertificate', 'host name in certificate', 'servercertificate', 'connection timeout',
  'connect timeout', 'timeout', 'command timeout', 'integrated security', 'trusted_connection', 'trusted connection', 'authentication', 'application name', 'app',
  'applicationintent', 'application intent', 'multisubnetfailover', 'multiple active result sets', 'multipleactiveresultsets', 'persist security info',
  'persistsecurityinfo', 'packet size', 'pooling', 'attachdbfilename', 'language', 'current language', 'workstation id', 'wsid', 'failover partner', 'failoverpartnerspn',
  'server spn', 'network library', 'network', 'net', 'driver', 'dsn', 'column encryption setting', 'enlist', 'replication', 'transaction binding', 'user instance',
  'type system version', 'connect retry count', 'connect retry interval', 'ip address preference'];

/** The options of a MongoDB connection string, in small letters: MongoDB reads them in any case. */
const MONGODB_KEYS = ['authsource', 'authmechanism', 'authmechanismproperties', 'tls', 'ssl', 'tlscafile', 'tlscertificatekeyfile', 'tlscertificatekeyfilepassword', 'tlsinsecure',
  'tlsallowinvalidcertificates', 'tlsallowinvalidhostnames', 'directconnection', 'replicaset', 'loadbalanced', 'readpreference', 'readpreferencetags', 'readconcernlevel',
  'maxstalenessseconds', 'w', 'wtimeoutms', 'journal', 'retrywrites', 'retryreads', 'appname', 'compressors', 'zlibcompressionlevel', 'connecttimeoutms', 'sockettimeoutms',
  'serverselectiontimeoutms', 'maxpoolsize', 'minpoolsize', 'maxidletimems', 'srvservicename', 'srvmaxhosts', 'proxyhost', 'proxyport', 'proxyusername', 'proxypassword'];

/** What the clients of Redis read from its URL. */
const REDIS_KEYS = ['tls', 'ssl', 'db', 'protocol', 'client_name', 'ssl_cert_reqs', 'ssl_ca_certs', 'ssl_certfile', 'ssl_keyfile', 'ssl_check_hostname', 'sentinelmasterid', 'timeout', 'socket_timeout'];

/** What the clients of ClickHouse read from its URL, in the spelling of each. */
const CLICKHOUSE_KEYS = ['tls', 'ssl', 'secure', 'skip_verify', 'sslmode', 'database', 'username', 'user', 'password', 'protocol', 'compress', 'session_id', 'client_name', 'dial_timeout', 'read_timeout', 'max_execution_time', 'default_format'];

/** What a person may write into the address of an Elasticsearch, from its clients and from Kibana. */
const ELASTICSEARCH_KEYS = ['tls', 'ssl', 'secure', 'verify_certs', 'ca_certs', 'api_key', 'cloud_id', 'timeout', 'pretty'];

/** What a person may write into the address of a Cassandra, from its drivers. */
const CASSANDRA_KEYS = ['tls', 'ssl', 'secure', 'keyspace', 'consistency', 'datacenter', 'localdatacenter', 'loadbalancing', 'compression', 'protocol', 'timeout', 'user', 'password'];

/** The list of names a dialect's keys are looked up in. */
export type KeyDialect = 'libpq' | 'mysql' | 'ado' | 'mongodb' | 'redis' | 'clickhouse' | 'elasticsearch' | 'cassandra';

const KNOWN: Readonly<Record<KeyDialect, ReadonlySet<string>>> = {
  libpq: new Set(LIBPQ_KEYS),
  mysql: new Set([...MYSQL_KEYS, ...ADO_KEYS]),
  ado: new Set([...ADO_KEYS, ...MYSQL_KEYS]),
  mongodb: new Set(MONGODB_KEYS),
  redis: new Set(REDIS_KEYS),
  clickhouse: new Set(CLICKHOUSE_KEYS),
  elasticsearch: new Set(ELASTICSEARCH_KEYS),
  cassandra: new Set(CASSANDRA_KEYS),
};

/** `<key>` of DR2 and DR3: the key in quotes when it is on the dialect's list, otherwise the words `an unknown setting`. */
export function settingWords(dialect: KeyDialect, key: string): string {
  return KNOWN[dialect].has(key) ? `"${key}"` : 'an unknown setting';
}

/** DR2: a setting outside the profile. */
export function DR2(entity: string, settingKey: string): string {
  return `The connection stored in "${entity}" holds the setting ${settingKey}. Through a Remote Bridge the connection is built from the host, port, database, user and password of the entry, and that setting is not carried.`;
}

/** DR3: a setting given twice. */
export function DR3(entity: string, settingKey: string): string {
  return `The connection stored in "${entity}" holds the setting ${settingKey} more than once.`;
}

/** DR4: no user, or no password. */
export function DR4(entity: string, what: 'user' | 'password'): string {
  return `"${entity}" stores no ${what}. Through a Remote Bridge a database client may log in with the entry's own user and password and with nothing else.`;
}

/** DR5: the host. */
export function DR5(entity: string): string {
  return `The host of "${entity}" is missing, or is a socket folder or a list of hosts. Through a Remote Bridge a database is reached over the network by one host name or address.`;
}

/** The words every host constraint shares: what a host name may hold. */
const HOST_WORDS = "it must be one host name of letters, digits, '.', '-' and '_', not beginning with '-', with no control character";
const DATABASE_WORDS = "it must hold no control character and must not begin with '-'";

/** What a connection of each client must be, as DR6 says it: a connection is a URL (or, for `mysql` and `sqlcmd`, a key=value string). */
const CONNECTION_WORDS: Readonly<Record<string, string>> = {
  psql: 'it must be one postgres:// or postgresql:// URL with no "#" and no control character',
  MongoDB: 'it must be one mongodb:// URL (mongodb+srv:// is not carried) with no "#" and no control character',
  Redis: 'it must be one redis:// or rediss:// URL with no "#" and no control character',
  ClickHouse: 'it must be one http://, https:// or clickhouse:// URL with no "#" and no control character',
  Elasticsearch: 'it must be one http:// or https:// URL with no "#" and no control character',
  Cassandra: 'it must be one cassandra:// URL with no "#" and no control character',
};

const DATABASE_OF: Readonly<Record<string, string>> = {
  psql: `${DATABASE_WORDS}, must hold no "=" and must not begin with a postgres URL scheme`,
  Redis: 'it must be the number of a database',
  Elasticsearch: 'its address must end after the host and the port',
  Cassandra: 'it must be the name of one keyspace: at most 48 letters, digits and "_", and none of those where Cassandra keeps logins or the statements of others',
};

/** The constraint each field or profile setting must meet, in fixed words that hold no value of the connection. `sqlcmd` takes no IPv6 address yet (E1.7 measures how its `-S` reads one), and so no `host\\instance` either. Only `psql` reads a database name as a connection string. */
const CONSTRAINTS: Readonly<Record<string, (client: string) => string>> = {
  connection: (client) => CONNECTION_WORDS[client] ?? 'it must be one URL with no "#", or one key=value string, with no control character',
  host: (client) => (client === 'sqlcmd' ? HOST_WORDS : `${HOST_WORDS}, or an IPv6 address in brackets`),
  port: () => 'it must be a whole number from 1 to 65535',
  user: () => 'it must hold no control character',
  password: () => 'it must hold no control character',
  authsource: () => 'it must be the name of one database: at most 63 characters, no "-" at the start, and no space, dot, quote, "$", "/" or "\\"',
  authmechanism: () => 'it must be SCRAM-SHA-256 or SCRAM-SHA-1',
  tls: () => 'it must be true or false',
  ssl: () => 'it must be true or false',
  directconnection: () => 'it must be true or false',
  database: (client) => DATABASE_OF[client] ?? DATABASE_WORDS,
  sslmode: () => 'it must be one of disable, allow, prefer, require, verify-ca or verify-full',
  connect_timeout: () => 'it must be one to four digits',
  application_name: () => 'it must be 1 to 63 letters, digits, spaces, "_", "." or "-"',
  'ssl-mode': () => 'it must be DISABLED, PREFERRED or REQUIRED',
  'connection timeout': () => 'it must be one to five digits',
  'connect timeout': () => 'it must be one to five digits',
  'application name': () => 'it must be 1 to 63 letters, digits, spaces, "_", "." or "-"',
  app: () => 'it must be 1 to 63 letters, digits, spaces, "_", "." or "-"',
  'persist security info': () => 'it must be true or false',
  multipleactiveresultsets: () => 'it must be true or false',
  pooling: () => 'it must be true or false',
  'connect retry count': () => 'it must be one to three digits',
  'connect retry interval': () => 'it must be one to three digits',
};

/** DR6: a field outside its shape, and the constraint it did not meet. `field` is the name of a field or of a profile setting, never a value; the constraint is fixed words, never the stored value. */
export function DR6(entity: string, field: string, client: string): string {
  return DR6Container(entity, field, client, CONSTRAINTS[field]?.(client) ?? 'it must be in the form the profile carries');
}

/** DR6 with a constraint of the container road, which takes values that a client on a system is not given. `constraint` is fixed words. */
export function DR6Container(entity: string, field: string, client: string, constraint: string): string {
  return `The ${field} of "${entity}" has a form that cannot be given to ${client} through a Remote Bridge: ${constraint}.`;
}

/** DR6 for a login that goes in headers. */
export function DR6Header(entity: string, field: string, client: string): string {
  return DR6Container(entity, field, client, 'it must hold only letters, digits and signs of ASCII, with no space at its start or end');
}

/** DR6 for the port of ClickHouse's other protocol. */
export function DR6NativePort(entity: string): string {
  return `The port of "${entity}" is that of ClickHouse's native protocol. Through a Remote Bridge ClickHouse is asked over HTTP: store its HTTP port instead, usually 8123, or 8443 with TLS.`;
}

/** DR6 for `host\\instance`. */
export function DR6Instance(entity: string): string {
  return `The host of "${entity}" names a SQL Server instance. Through a Remote Bridge an instance cannot be looked up: store the host and the port of that instance instead (Server=host,port).`;
}

/** DR6 for a value of a key=value string that begins with a quote, as an ADO string writes one (`Password="a"`): the profile builds from the value as written and does not read that form. */
export function DR6Quoted(entity: string, field: string, client: string): string {
  return `The ${field} of "${entity}" has a form that cannot be given to ${client} through a Remote Bridge: in a key=value string it must not begin with a quote.`;
}

/** The client of each vendor as a sentence names it: DR8 lists builds by these words. */
const VENDOR_WORDS: Readonly<Record<string, string>> = {
  postgresql: 'psql',
  oracle: "Oracle's mysql",
  mariadb: "MariaDB's mysql",
  'go-sqlcmd': 'go-sqlcmd',
  'odbc-sqlcmd': 'the ODBC sqlcmd',
};

/** The vendor's name as DR8 writes it before a recorded build. */
export function vendorWords(vendor: string): string {
  return VENDOR_WORDS[vendor] ?? vendor;
}

/** DR7: the client's word could not be turned into a file, it did not answer its version, or the answer could not be read. `exit` is its exit code, or the word `unknown` when it had none. */
export function DR7(client: string, exit: number | null): string {
  return `${client} did not answer its version under the environment a Remote Bridge gives it (exit ${exit ?? 'unknown'}). No database query can go through a Remote Bridge with ${client} from this computer until it does.`;
}

/** DR8: the answer was read and names no recorded build of a served row. `token` is the words the pattern matched, `builds` the recorded builds (constants of the table). */
export function DR8(client: string, token: string, platform: DbPlatform, builds: string): string {
  return `The ${client} on this computer answered ${token}. A Remote Bridge runs a query with ${client} on ${systemNameOf(platform)} only for the builds that were measured: ${builds}.`;
}

/** DR9: on a bridge the builder answered no launch: it was handed no good verdict, or it refused by a rule of its own. */
export const DR9 = "No launch was built for this call after the profile's rules and the client check had passed it. No query was started.";

/** The image answered the probe, but a program or a library of it is missing. */
export const CLIENTS_UNLOADABLE =
  'The database container is not complete (a program or a library is missing from it), so no query can run there. Run "CredsForDevs: Prepare Database Container" again with the current extension.';

/** `wslc` is there and the image of this extension's recipe is not. */
export const IMAGE_NOT_READY =
  'The database container is not built yet, or an older version of the extension built it. Run "CredsForDevs: Prepare Database Container" once.';

/** Who and where, for a sentence of the road: `server` is the name of the bridge's own SSH entry. */
export interface RoadPlace {
  readonly dbType: DbEngine;
  readonly entry: string;
  readonly address: DbAddress;
  readonly server: string;
}

/** `The database of "prod" at localhost:5432, as seen from "web-1",`: the host and the port are all a sentence holds of the connection. */
function placeWords({ entry, address, server }: RoadPlace): string {
  const host = address.host.includes(':') ? `[${address.host}]` : address.host;
  return `The database of "${entry}" at ${host}:${address.port}, as seen from "${server}",`;
}

const NOTHING_SENT = 'No password was sent.';

/** `NAME` stands for the name of the database. */
const REFUSALS: Readonly<Record<DbTlsRefusal, string>> = {
  'not-accepted-by-setting':
    'shows a self-signed certificate, one of a private CA or one for another name, or uses no TLS. To accept such databases, turn on "Accept Self Signed Database Certificates" in Settings, in the "…" menu of CredsForDevs.',
  changed: 'shows another certificate than the one remembered. If the certificate was replaced on purpose, press "Trust the new one" in the notice and ask again.',
  'tls-missing': 'does not offer TLS. TLS is needed here: the entry asks for it, a certificate of this database is remembered, or it is a SQL Server.',
  'password-in-plain': 'has no TLS, and NAME is sent its password as it is. To allow that for this database, press "Allow for this database" in the notice and ask again, or turn on TLS in NAME.',
  'first-certificate':
    'shows a certificate that no public CA vouches for, and NAME is sent its password as it is. If this is your database, press "Allow for this database" in the notice and ask again.',
  'entry-asks-for-ca': 'has no certificate of a public CA for its name, and the entry itself asks for a checked one (sslmode verify-ca or verify-full, ssl-mode VERIFY_CA or VERIFY_IDENTITY).',
  'cannot-be-held':
    "has a certificate that its client cannot be held to. A server with a private CA must send that CA's certificate together with its own, and the certificate of a SQL Server needs a plain host name. For a public certificate, store the name it is made out to as the host of the entry.",
};

/** The entry was edited since its dialog was shown. `shown` is the address the dialog named. */
export function addressChanged(place: RoadPlace, shown: string): string {
  return `${placeWords(place)} is not the one the question named (${shown}): the entry was changed since. ${NOTHING_SENT} Ask again.`;
}

/** Why the server at the end of the tunnel was not accepted. */
export function roadRefusal(why: DbTlsRefusal, place: RoadPlace): string {
  return `${placeWords(place)} ${REFUSALS[why].replaceAll('NAME', clientNameOf(place.dbType))} ${NOTHING_SENT}`;
}

/** Why the extension's own client stopped at a server it had accepted, before the command was sent. */
export type OwnRefusal = 'weak-login' | 'not-proved' | 'hangs-up';

const OWN_REFUSALS: Readonly<Record<OwnRefusal, string>> = {
  'weak-login': 'asked for a login with fewer than 4096 rounds, or with far too many. Fewer rounds make a password easy to guess, so the login was not finished.',
  'not-proved': 'took the login but did not prove that it knows the password itself. Something else may be answering in its place. No command was sent.',
  'hangs-up': `ends the connection after its first answer. A login on another connection could reach another program, so the query was not run. ${NOTHING_SENT} If this is the right server, let it, or the proxy in front of it, keep an HTTP/1.1 connection open (keep-alive).`,
};

export function ownRefusal(why: OwnRefusal, place: RoadPlace): string {
  return `${placeWords(place)} ${OWN_REFUSALS[why]}`;
}

/** What can end the road before the client runs. */
export type RoadFailure = TunnelFailure | Exclude<DbProbeFailure, 'aborted'> | 'image-not-ready';

const FAILURES: Readonly<Record<RoadFailure, (place: RoadPlace) => string>> = {
  'forwarding-forbidden': ({ server }) => `"${server}" does not allow TCP forwarding, which a database query needs. Allow it in the server's sshd_config (AllowTcpForwarding, PermitOpen). ${NOTHING_SENT}`,
  'nothing-answers': (place) => `${placeWords(place)} does not answer. Check the host and the port, and that the database runs. ${NOTHING_SENT}`,
  'ssh-failed': ({ server }) => `The ssh connection to "${server}" for the database query failed. ${NOTHING_SENT}`,
  closed: (place) => `${placeWords(place)} closed the connection before it showed a certificate. ${NOTHING_SENT}`,
  'not-the-protocol': (place) => `${placeWords(place)} does not answer as this type of database does. Check the port and the type of the entry. ${NOTHING_SENT}`,
  'tls-failed': (place) => `${placeWords(place)} could not set up TLS. ${NOTHING_SENT}`,
  timeout: (place) => `${placeWords(place)} did not answer in time. ${NOTHING_SENT}`,
  'image-not-ready': () => IMAGE_NOT_READY,
};

/** Why the road could not be used. */
export function roadFailure(why: RoadFailure, place: RoadPlace): string {
  return FAILURES[why](place);
}
