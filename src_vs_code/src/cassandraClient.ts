import type { Duplex } from 'node:stream';
import type { BuiltDbConnection } from './bridgedDbProfile';
import { type CassandraText, cassandraFailure, cassandraText, faultOf } from './cassandraAnswer';
import { CASSANDRA_OP, CassandraLink, type CassandraReply, int, long, textMap } from './cassandraWire';
import { DbLink, insist } from './dbLink';
import type { DbOwnClient, DbOwnSession } from './dbOwnRoad';

/** The extension's own Cassandra client for a bridged query (issue #519, step 3): a login, the keyspace of the entry and one CQL statement. Pure. */

const LOGINS = 'system_auth';
const NO_LOGINS = `${LOGINS} holds the password hashes of Cassandra and cannot be used through a Remote Bridge, so its name may stand neither in the statement nor in the entry.`;
const NO_QUERY = 'The statement is empty. Send one CQL statement.';

/** The keyspace with the password hashes. To be refused as the keyspace of an entry too, where a statement would not have to name it. */
export const isCassandraLoginKeyspace = (keyspace: string): boolean => keyspace.toLowerCase() === LOGINS;

/** CQL has no escape for a letter, and a comment ends a name, so whoever wants this keyspace has to write its name (measured on 4.1 and 5.0). */
function refusalOf(query: string): string | undefined {
  if (query.trim() === '') {
    return NO_QUERY;
  }
  return query.toLowerCase().includes(LOGINS) ? NO_LOGINS : undefined;
}

/** What `cqlsh` uses. A write is sent to every replica at any level; this is how many have to confirm it. */
const ONE = 0x0001;
const WITH_PAGE_SIZE = 0x04;
const PAGE = 1000;

const queryBody = (cql: string): Buffer => Buffer.concat([long(cql), Buffer.from([0, ONE, WITH_PAGE_SIZE]), int(PAGE)]);

/** Classes of the server that take a user and a password in one answer: `PasswordAuthenticator`, those named after it, and the one that wants a certificate or else a password. */
const TAKES_PASSWORD = /^(?:[\w$]+\.)*(?:\w*PasswordAuthenticator|MutualTlsWithPasswordFallbackAuthenticator)$/;

const NOT_SENT = 'The statement was not sent.';

/** Why there is no login, or `undefined` once the server lets the client in. */
type LoggedIn = Promise<string | undefined>;

function unlessOurs(asked: string, { user, password }: BuiltDbConnection): string | undefined {
  if (!TAKES_PASSWORD.test(asked)) {
    return `Cassandra asks for a login of the kind ${JSON.stringify(asked.slice(0, 120))}. Only a login with user and password can be used. No password was sent.`;
  }
  return [user, password].some((word) => word === '' || word.includes('\0')) ? 'Cassandra asks for a login, and the entry has no user and password that it could take.' : undefined;
}

/** The server's text about a failed login names the user, so only the kind of the error is passed on. */
function loginEnd({ op, body }: CassandraReply): string | undefined {
  if (op === CASSANDRA_OP.authSuccess) {
    return undefined;
  }
  return op === CASSANDRA_OP.error ? `The login failed (${faultOf(body).kind}).` : 'Cassandra asks for more than a user and a password, so the login was not finished.';
}

async function proved(link: CassandraLink, asked: string, connection: BuiltDbConnection): LoggedIn {
  const refusal = unlessOurs(asked, connection);
  return refusal ?? loginEnd(await link.ask(CASSANDRA_OP.authResponse, long(`\0${connection.user}\0${connection.password}`)));
}

/** A server that is ready at once wants no login, and is sent none. */
async function logIn(link: CassandraLink, connection: BuiltDbConnection): LoggedIn {
  const { op, body } = await link.ask(CASSANDRA_OP.startup, textMap({ CQL_VERSION: '3.0.0' }));
  if (op === CASSANDRA_OP.error) {
    return `Cassandra refused the connection (${faultOf(body).kind}).`;
  }
  insist(op === CASSANDRA_OP.ready || op === CASSANDRA_OP.authenticate);
  return op === CASSANDRA_OP.ready ? undefined : proved(link, body.text(), connection);
}

const LETTERS = 'Capital and small letters count in its name.';

/** In quotes the name is taken letter by letter, as the drivers do it: `Shop` and `shop` can be two keyspaces. */
async function enter(link: CassandraLink, { database: keyspace = '' }: BuiltDbConnection): Promise<string | undefined> {
  if (keyspace === '') {
    return undefined;
  }
  const { exitCode, stderr } = cassandraText(await link.ask(CASSANDRA_OP.query, queryBody(`USE "${keyspace.replaceAll('"', '""')}"`)));
  return exitCode === 0 ? undefined : `The keyspace of the entry cannot be used (${stderr}). ${LETTERS}`;
}

const refusedBefore = ({ database = '' }: BuiltDbConnection, query: string): string | undefined => (isCassandraLoginKeyspace(database) ? NO_LOGINS : refusalOf(query));

async function run(link: CassandraLink, connection: BuiltDbConnection, query: string): Promise<CassandraText> {
  const stopped = refusedBefore(connection, query) ?? (await logIn(link, connection)) ?? (await enter(link, connection));
  return stopped === undefined ? cassandraText(await link.askLong(CASSANDRA_OP.query, queryBody(query))) : cassandraFailure(`${stopped} ${NOT_SENT}`);
}

function session(stream: Duplex): DbOwnSession {
  const link = new CassandraLink(new DbLink(stream));
  return {
    greet: () => link.greet(),
    run: async (connection, query) => ({ text: await run(link, connection, query) }),
  };
}

export const CASSANDRA_CLIENT: DbOwnClient = { greetsOverTls: true, refuseQuery: refusalOf, session };
