import type { Duplex } from 'node:stream';
import type { BuiltDbConnection } from './bridgedDbProfile';
import { type HttpAnswer, askHttp, greetHttp } from './dbHttp';
import { DbLink, insist } from './dbLink';
import type { DbOwnClient, DbOwnSession, OwnEnd } from './dbOwnRoad';
import { type ElasticRequest, elasticRequestOf } from './elasticCommand';
import { isObject } from './elasticJson';

/** The extension's own Elasticsearch client for a bridged query (issue #519, step 3): one request over HTTP on the connection it is given. Pure. */

/** HTTP Basic ends the user at the first ":", and has no place for a control character. */
export const fitsElasticUser = (user: string): boolean => !/[:\p{Cc}]/u.test(user);

const failure = (said: string, stdout = ''): OwnEnd => ({ text: { exitCode: 1, stdout, stderr: said } });

function json(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const fieldOf = (value: unknown, name: string): unknown => (isObject(value) ? value[name] : undefined);

/** An OpenSearch answers in the same form and says so in `distribution`. */
function saysElastic(body: unknown): boolean {
  const version = fieldOf(body, 'version');
  return typeof fieldOf(version, 'number') === 'string' && typeof fieldOf(body, 'cluster_name') === 'string' && fieldOf(version, 'distribution') === undefined;
}

function isElastic({ status, headers, body }: HttpAnswer): boolean {
  return status === 401 ? /\brealm="security"/.test(headers.get('www-authenticate') ?? '') : status === 200 && saysElastic(json(body.toString('utf8')));
}

const MAX_FAILURES = 100;
const MAX_REASON = 300;

const shownError = (error: unknown): string => [fieldOf(error, 'type'), fieldOf(error, 'reason')].filter((part) => typeof part === 'string').join(': ').slice(0, MAX_REASON);

const shownId = (id: unknown): string => (typeof id === 'string' ? JSON.stringify(id) : 'unknown');

/** One action that failed: its place in the request, counted from 1, and what the server says about it. */
function failedAction(item: unknown, at: number): readonly string[] {
  const [action, result] = Object.entries(isObject(item) ? item : {})[0] ?? [];
  const error = fieldOf(result, 'error');
  return error === undefined ? [] : [`Action ${at + 1} (${action}, _id ${shownId(fieldOf(result, '_id'))}): ${shownError(error)}`];
}

const UNKNOWN = 'The answer of Elasticsearch to _bulk could not be read, so it is not known which actions were carried out.';

/** The failed actions come before the server's own text, which can be longer than what an agent is shown. */
function partlyFailed(items: readonly unknown[], said: string): OwnEnd {
  const failed = items.flatMap(failedAction);
  const more = failed.length > MAX_FAILURES ? [`… and ${failed.length - MAX_FAILURES} more`] : [];
  const summary = `${failed.length} of ${items.length} actions failed. The others were carried out.`;
  return failure(summary, [summary, ...failed.slice(0, MAX_FAILURES), ...more, '', said].join('\n'));
}

function bulkEnd(said: string): OwnEnd {
  const body = json(said);
  const [errors, items] = [fieldOf(body, 'errors'), fieldOf(body, 'items')];
  if (typeof errors !== 'boolean' || !Array.isArray(items)) {
    return failure(UNKNOWN, said);
  }
  return errors ? partlyFailed(items, said) : success(said);
}

const success = (said: string): OwnEnd => ({ text: { exitCode: 0, stdout: said, stderr: '' } });
const isGood = (status: number): boolean => status >= 200 && status < 300;

/** What a 401 says is not passed on: a proxy could answer with the header of the login in it. */
function refusedWords(status: number, said: string): string {
  return status === 401 ? 'Elasticsearch refused the login of this entry (401).' : said || `Elasticsearch answered with the status ${status}.`;
}

const NOT_ELASTIC = 'The answer is not one of Elasticsearch, so it is not known whether the request was carried out.';

/** A change of an index that not every server of the cluster confirmed in time answers 200 as well. */
const NOT_CONFIRMED = 'Elasticsearch has not confirmed the change in time. It may still be carried out: look at the index before you send it again.';

/** Only `_cat` answers with something else than a JSON object. */
const isAnswer = (target: string, said: string): boolean => target.startsWith('/_cat/') || isObject(json(said));

function goodEnd({ isBulk, target }: ElasticRequest, said: string): OwnEnd {
  if (isBulk) {
    return bulkEnd(said);
  }
  if (!isAnswer(target, said)) {
    return failure(NOT_ELASTIC, said);
  }
  return fieldOf(json(said), 'acknowledged') === false ? failure(NOT_CONFIRMED, said) : success(said);
}

function endOf({ status, body }: HttpAnswer, request: ElasticRequest): OwnEnd {
  const said = body.toString('utf8');
  return isGood(status) ? goodEnd(request, said) : failure(refusedWords(status, said));
}

/** A server without logins is sent none. */
function login({ user, password }: BuiltDbConnection): Readonly<Record<string, string>> {
  return user === '' && password === '' ? {} : { Authorization: `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}` };
}

const contentType = (isBulk: boolean): string => (isBulk ? 'application/x-ndjson' : 'application/json');

function asked(link: DbLink, connection: BuiltDbConnection, { method, target, body, isBulk }: ElasticRequest): Promise<HttpAnswer> {
  const about: Readonly<Record<string, string>> = body === undefined ? {} : { 'Content-Type': contentType(isBulk) };
  return askHttp(link, { method, target, headers: { ...login(connection), ...about }, body: body ?? Buffer.alloc(0) });
}

/** It says what it is to anybody, or asks for a login in its own words. */
async function greeting(link: DbLink): Promise<HttpAnswer> {
  const answer = await greetHttp(link, '/', 16 * 1024);
  insist(isElastic(answer));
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
      const ask = elasticRequestOf(query);
      return 'refusal' in ask ? failure(ask.refusal) : endOf(await asked(link, connection, ask.request), ask.request);
    },
  };
}

export const ELASTIC_CLIENT: DbOwnClient = {
  greetsOverTls: true,
  refuseQuery: (query) => {
    const ask = elasticRequestOf(query);
    return 'refusal' in ask ? ask.refusal : undefined;
  },
  session,
};
