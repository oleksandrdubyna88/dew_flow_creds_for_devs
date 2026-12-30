import { isIP } from 'node:net';
import type { DbVendor } from './bridgedDbClient';
import { type BuiltDbConnection, type DbKeyword, PSQL_NO_IDENTITY, PSQL_PASSWORD_LOGINS, psqlString } from './bridgedDbProfile';
import type { JudgedTls } from './bridgedDbRoad';

/**
 * What each client is told on the container road (issue #519): the end of the tunnel in its own container, and the judged TLS and nothing else. Pure.
 *
 * <p>The entry's own TLS setting never reaches a client: the rule judged the server, and the setting would only loosen what was judged. A pair of a
 * client and a kind that cannot be held to its server has no launch.</p>
 */

/** Where the one connection of a call goes, and what its server was judged to be. */
export interface ContainerTarget {
  readonly tls: JudgedTls;
  /** The port the tunnel's listener has on the container's loopback. */
  readonly port: number;
}

/** The certificate of `anchor`, as the road writes it in the container before the client starts. */
export const ANCHOR_IN_CONTAINER = '/tmp/anchor.pem';

export interface ContainerClientWords {
  readonly args: string[];
  readonly env: Readonly<Record<string, string>>;
  /** The name that must mean 127.0.0.1 for this client: the road starts it with `libnss_wrapper` and a hosts file of this one name. */
  readonly hostName?: string;
}

const LOOPBACK = '127.0.0.1';
/** A path the image does not have: the files and the folders a client must not find. */
const NOWHERE = '/nonexistent/none';
const CA_LIST = '/etc/ssl/certs/ca-certificates.crt';
/** The image's public key nobody holds the private half of (the recipe). `mysql` that cannot read it asks the server for a key, so the probe checks it. */
export const NOBODYS_KEY = '/opt/creds/nobodys-key.pem';
const CONNECT_SECONDS = '15';

/** The name goes into arguments and into a hosts file; it may come from a certificate, so its shape is proved here too. */
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/;
const isName = (name: string): boolean => PLAIN_NAME.test(name) || isIP(name) !== 0;

const nameOf = (tls: JudgedTls): string | undefined => ('name' in tls ? tls.name : undefined);

type Builder = (connection: BuiltDbConnection, query: string, target: ContainerTarget) => ContainerClientWords | undefined;

/* psql ------------------------------------------------------------------------------------------------------------ */

const verified = (name: string | undefined, root: string): readonly DbKeyword[] => [
  ['host', name ?? LOOPBACK], ['sslmode', name === undefined ? 'verify-ca' : 'verify-full'], ['sslrootcert', root], ['require_auth', PSQL_PASSWORD_LOGINS],
];

/** No certificate verifies the server, so only SCRAM may log in: the password itself is never sent, and the server must prove that it knows it. */
const PSQL_UNVERIFIED: Readonly<Record<'sent-alone' | 'none', readonly DbKeyword[]>> = {
  'sent-alone': [['host', LOOPBACK], ['sslmode', 'require'], ['require_auth', 'scram-sha-256'], ['channel_binding', 'require']],
  none: [['host', LOOPBACK], ['sslmode', 'disable'], ['require_auth', 'scram-sha-256']],
};

function psqlTls(tls: JudgedTls): readonly DbKeyword[] {
  if (tls.kind === 'public') {
    return verified(tls.name, 'system');
  }
  return tls.kind === 'anchor' ? verified(tls.name, ANCHOR_IN_CONTAINER) : PSQL_UNVERIFIED[tls.kind];
}

/** libpq takes the LAST value of a keyword written twice, so what this road decides stands after the entry's settings. */
const psql: Builder = (connection, query, { tls, port }) => {
  const { sslmode: _judgedInstead, ...settings } = connection.settings;
  const keywords: DbKeyword[] = [
    ['connect_timeout', CONNECT_SECONDS], ...Object.entries(settings),
    ['hostaddr', LOOPBACK], ['port', String(port)], ['dbname', connection.database ?? connection.user], ['user', connection.user],
    ['passfile', NOWHERE], ['sslcert', NOWHERE], ['sslkey', NOWHERE], ...PSQL_NO_IDENTITY, ...psqlTls(tls),
  ];
  // The space before the query: `buildDbQueryLaunch`.
  return { args: ['-X', '-c', ' ' + query, '--', psqlString(keywords)], env: { PGPASSFILE: NOWHERE, PGSSLCERT: NOWHERE, PGSSLKEY: NOWHERE } };
};

/* mysql ----------------------------------------------------------------------------------------------------------- */

interface MysqlServer {
  readonly host: string;
  readonly flags: readonly string[];
}

/** `mysql` has no address apart from the name, so the name must resolve to the tunnel; an IP address is never looked up. */
const canMean127 = (name: string): boolean => name === LOOPBACK || (isIP(name) === 0 && !name.startsWith('_'));

function mysqlVerified(name: string | undefined, ca: string): MysqlServer {
  return name !== undefined && canMean127(name)
    ? { host: name, flags: ['--ssl-mode=VERIFY_IDENTITY', `--ssl-ca=${ca}`] }
    : { host: LOOPBACK, flags: ['--ssl-mode=VERIFY_CA', `--ssl-ca=${ca}`] };
}

const MYSQL_UNVERIFIED: Readonly<Record<'sent-alone' | 'none', MysqlServer | undefined>> = {
  'sent-alone': undefined,
  none: { host: LOOPBACK, flags: ['--ssl-mode=DISABLED'] },
};

function mysqlServer(tls: JudgedTls): MysqlServer | undefined {
  if (tls.kind === 'public') {
    // Without the name, any server with a public certificate would do.
    return canMean127(tls.name) ? mysqlVerified(tls.name, CA_LIST) : undefined;
  }
  return tls.kind === 'anchor' ? mysqlVerified(tls.name, ANCHOR_IN_CONTAINER) : MYSQL_UNVERIFIED[tls.kind];
}

/**
 * The server chooses the login method. Without TLS, `sha256_password` asks the server for an RSA key by itself and sends the password under it, so any
 * server could read it (measured). With a key file it encrypts to that key instead, and nobody can read it: a login that needs the server's key then fails.
 */
const MYSQL_CONTROLS = [`--plugin-dir=${NOWHERE}`, '--skip-enable-cleartext-plugin', `--server-public-key-path=${NOBODYS_KEY}`, '--skip-reconnect', `--connect-timeout=${CONNECT_SECONDS}`];

const mysql: Builder = (connection, query, { tls, port }) => {
  const server = mysqlServer(tls);
  if (server === undefined) {
    return undefined;
  }
  const database = connection.database === undefined ? [] : ['-D', connection.database];
  const args = [
    '--no-defaults', '--protocol=TCP', ...server.flags, ...MYSQL_CONTROLS, '-h', server.host, '-P', String(port), '-u', connection.user, ...database,
    '--skip-named-commands', '--delimiter=;', '--local-infile=0', '-e', query,
  ];
  return { args, env: { MYSQL_TEST_LOGIN_FILE: NOWHERE }, ...(server.host === LOOPBACK ? {} : { hostName: server.host }) };
};

/* sqlcmd ---------------------------------------------------------------------------------------------------------- */

const ONLY_THE_ANCHOR = { SSL_CERT_FILE: ANCHOR_IN_CONTAINER, SSL_CERT_DIR: NOWHERE };

/** `sqlcmd` always checks a name, and it takes its one certificate from OpenSSL's own variables (`-J` does not do it: measured). */
const sqlcmd: Builder = (connection, query, { tls, port }) => {
  const name = nameOf(tls);
  if (name === undefined) {
    return undefined;
  }
  const database = connection.database === undefined ? [] : ['-d', connection.database];
  return {
    args: ['-S', `tcp:${LOOPBACK},${port}`, ...database, '-Q', query, '-b', '-x', '-Nm', '-F', name, '-l', CONNECT_SECONDS],
    env: tls.kind === 'anchor' ? ONLY_THE_ANCHOR : {},
  };
};

/** The vendors the image carries; MariaDB's servers are served by Oracle's client. */
const BUILDERS: Readonly<Partial<Record<DbVendor, Builder>>> = { postgresql: psql, oracle: mysql, 'odbc-sqlcmd': sqlcmd };

/** The arguments and the variables of the client (the password and `sqlcmd`'s user apart), or `undefined` when it cannot be held to this server. */
export function containerClientWords(vendor: DbVendor, connection: BuiltDbConnection, query: string, target: ContainerTarget): ContainerClientWords | undefined {
  const name = nameOf(target.tls);
  return name === undefined || isName(name) ? BUILDERS[vendor]?.(connection, query, target) : undefined;
}
