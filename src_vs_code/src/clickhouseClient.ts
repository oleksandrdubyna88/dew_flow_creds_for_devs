import type { Duplex } from 'node:stream';
import type { BuiltDbConnection } from './bridgedDbProfile';
import { type HttpAnswer, askHttp, greetHttp } from './dbHttp';
import { DbLink, insist } from './dbLink';
import type { DbOwnClient, DbOwnSession, OwnEnd } from './dbOwnRoad';

/**
 * The extension's own ClickHouse client for a bridged query (issue #519, step 3): one SQL statement over HTTP on the connection it is given. Pure.
 *
 * <p>The password goes in ClickHouse's own headers and never as HTTP Basic: `getClientHTTPHeader('Authorization')` of version 24.8 gives an agent the latter back (measured
 * 2027-01-01). The function is refused too, which is only a
 * hint to the agent: a quoted name with an escape in it passes, and finds nothing.</p>
 */

const HEADER_READER = /getClientHTTPHeader/i;

const NO_QUERY = 'The query is empty. Send one SQL statement.';
const NO_HEADER_READER = 'getClientHTTPHeader cannot be used through a Remote Bridge: it reads the headers of the login.';

function refusalOf(query: string): string | undefined {
  if (query.trim() === '') {
    return NO_QUERY;
  }
  return HEADER_READER.test(query) ? NO_HEADER_READER : undefined;
}

/** `wait_end_of_query`: without it an error after the first rows comes inside an answer that says 200. */
function targetOf(database: string | undefined): string {
  const parameters = new URLSearchParams({ default_format: 'JSONCompact', wait_end_of_query: '1', ...(database === undefined ? {} : { database }) });
  return `/?${parameters.toString()}`;
}

const LOGIN_REFUSED = 'ClickHouse refused the login of the entry, so the query did not run.';
/** The codes of a failed login. Its words name the user of the entry, so they are not passed on. */
const refusesLogin = (said: string): boolean => /^Code: (?:192|193|194|516)\./.test(said);

/** The words of an error, without the user of the entry. */
const wordsOf = (said: string, status: number): string => (refusesLogin(said) ? LOGIN_REFUSED : said || `ClickHouse answered with the status ${status}.`);

const failure = (said: string): OwnEnd => ({ text: { exitCode: 1, stdout: '', stderr: said } });

function endOf({ status, headers, body }: HttpAnswer): OwnEnd {
  const said = body.toString('utf8');
  return status === 200 && !headers.has('x-clickhouse-exception-code') ? { text: { exitCode: 0, stdout: said, stderr: '' } } : failure(wordsOf(said, status));
}

const asked = (link: DbLink, { user, password, database }: BuiltDbConnection, query: string): Promise<HttpAnswer> =>
  askHttp(link, { method: 'POST', target: targetOf(database), headers: { 'X-ClickHouse-User': user, 'X-ClickHouse-Key': password }, body: Buffer.from(query, 'utf8') });

/** ClickHouse says `Ok.` to anybody. */
async function greeting(link: DbLink): Promise<HttpAnswer> {
  const answer = await greetHttp(link, '/ping', 256);
  insist(answer.status === 200 && answer.body.toString('latin1') === 'Ok.\n');
  return answer;
}

function session(stream: Duplex): DbOwnSession {
  const link = new DbLink(stream);
  let greeted: HttpAnswer | undefined;
  return {
    greet: async () => {
      greeted = await greeting(link);
    },
    isOver: () => greeted?.last === true,
    run: async (connection, query) => {
      const refusal = refusalOf(query);
      return refusal === undefined ? endOf(await asked(link, connection, query)) : failure(refusal);
    },
  };
}

export const CLICKHOUSE_CLIENT: DbOwnClient = { greetsOverTls: true, refuseQuery: refusalOf, session };
