import { isUtf8 } from 'node:buffer';
import type { Duplex } from 'node:stream';
import type { BuiltDbConnection } from './bridgedDbProfile';
import type { DbOwnClient, DbOwnSession, OwnEnd } from './dbOwnRoad';
import { DbLink, insist } from './dbLink';
import { redisCommandOf } from './redisCommand';
import { type RedisAsk, RedisFault, RedisLink, RedisNumber, type RedisReply } from './redisWire';

/** The extension's own Redis client for a bridged query (issue #519, step 2): a login and one command over the connection it is given. Pure. */

/** JSON; bytes that are no text as `{"$base64": "…"}`. */
function json(reply: RedisReply): string {
  if (Array.isArray(reply)) {
    return `[${reply.map(json).join(',')}]`;
  }
  return reply instanceof RedisNumber ? reply.digits : JSON.stringify(plain(reply as Exclude<RedisReply, readonly RedisReply[]>));
}

function plain(reply: Exclude<RedisReply, readonly RedisReply[]>): unknown {
  if (Buffer.isBuffer(reply)) {
    return isUtf8(reply) ? reply.toString('utf8') : { $base64: reply.toString('base64') };
  }
  return reply instanceof RedisFault ? { $error: reply.said } : reply;
}

const failure = (said: string): OwnEnd => ({ text: { exitCode: 1, stdout: '', stderr: said } });
const answer = (reply: RedisReply): OwnEnd => (reply instanceof RedisFault ? failure(reply.said) : { text: { exitCode: 0, stdout: `${json(reply)}\n`, stderr: '' } });

/** What comes before the command: the login, unless the entry has none, and the database, unless it is the one every connection begins in. */
function stepsOf({ user, password, database }: BuiltDbConnection): readonly (readonly string[])[] {
  const login = [user, password].filter((word) => word !== '');
  const number = Number(database ?? 0);
  return [['AUTH', ...login], ['SELECT', ...(number === 0 ? [] : [String(number)])]].filter((step) => step.length > 1);
}

/** A server that does not know `AUTH` answers with its arguments, so of its words only the first is passed on, and only if it is a code of Redis. */
const wordsOf = (step: string, { said }: RedisFault): string => (step === 'AUTH' ? (/^(?:WRONGPASS|NOPERM|NOAUTH|ERR|LOADING|DENIED)(?= )/.exec(said)?.[0] ?? 'the server refused it') : said);

async function run(ask: RedisAsk, connection: BuiltDbConnection, args: readonly Buffer[]): Promise<OwnEnd> {
  for (const step of stepsOf(connection)) {
    const reply = await ask(step);
    if (reply instanceof RedisFault) {
      return failure(`${step[0]} failed, so the command was not sent: ${wordsOf(step[0], reply)}`);
    }
    insist(reply === 'OK');
  }
  return answer(await ask(args));
}

function session(stream: Duplex): DbOwnSession {
  const link = new RedisLink(new DbLink(stream));
  return {
    greet: () => link.greet(),
    run: async (connection, query) => {
      const asked = redisCommandOf(query);
      return 'refusal' in asked ? failure(asked.refusal) : run(link.ask, connection, asked.args);
    },
  };
}

export const REDIS_CLIENT: DbOwnClient = {
  tlsAloneMs: 1_500,
  refuseQuery: (query) => {
    const asked = redisCommandOf(query);
    return 'refusal' in asked ? asked.refusal : undefined;
  },
  session,
};
