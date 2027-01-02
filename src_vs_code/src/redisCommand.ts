/**
 * The one Redis command an agent may send through a Remote Bridge (issue #519, step 2), written as for `redis-cli`. Pure.
 *
 * <p>A list of what is allowed: Redis can hand out its own password (`CONFIG GET requirepass`, `ACL GETUSER`) or send its replication password to another host, and new versions
 * and modules add commands. On Redis 6.2, 7.2 and 8 and Valkey 8 no reading command of the list gave a password or its hash (3186 calls, 2026-12-31).</p>
 */

export type RedisAsked = { readonly args: readonly Buffer[] } | { readonly refusal: string };

const words = (text: string): readonly string[] => text.trim().split(/\s+/);

/** Commands that read or change keys, by the groups of Redis, and four about the server. None waits for another client, runs a script, or leaves the database of the entry. */
const PLAIN: ReadonlySet<string> = new Set(words(`
  append decr decrby delex digest get getdel getex getrange getset incr incrby incrbyfloat increx lcs mget mset msetex msetnx psetex set setex setnx setrange strlen substr
  bitcount bitfield bitfield_ro bitop bitpos getbit setbit
  geoadd geodist geohash geopos georadius georadius_ro georadiusbymember georadiusbymember_ro geosearch geosearchstore
  hdel hexists hexpire hexpireat hexpiretime hget hgetall hgetdel hgetex hincrby hincrbyfloat hkeys hlen hmget hmset hpersist hpexpire hpexpireat hpexpiretime hpttl hrandfield hscan hset
  hsetex hsetnx hstrlen httl hvals
  lindex linsert llen lmove lmpop lpop lpos lpush lpushx lrange lrem lset ltrim rpop rpoplpush rpush rpushx
  pfadd pfcount pfmerge
  sadd scard sdiff sdiffstore sinter sintercard sinterstore sismember smembers smismember smove spop srandmember srem sscan sunion sunionstore
  xack xackdel xadd xautoclaim xclaim xdel xdelex xgroup xinfo xlen xpending xrange xrevrange xsetid xtrim
  zadd zcard zcount zdiff zdiffstore zincrby zinter zintercard zinterstore zlexcount zmpop zmscore zpopmax zpopmin zrandmember zrange zrangebylex zrangebyscore zrangestore zrank zrem
  zremrangebylex zremrangebyrank zremrangebyscore zrevrange zrevrangebylex zrevrangebyscore zrevrank zscan zscore zunion zunionstore
  del dump exists expire expireat expiretime persist pexpire pexpireat pexpiretime pttl randomkey rename renamenx scan sort sort_ro touch ttl type unlink
  dbsize info ping time`));

type Rule = (args: readonly string[]) => string | undefined;

/** Redis reads the word of an option only up to a zero byte: `DB\0` is `DB` to it. */
const asRedisReads = (arg: string): string => arg.split('\0')[0];

const onlyWith = (command: string, subcommands: readonly string[]): Rule => ([first = '']) =>
  subcommands.includes(first) ? undefined : `Of ${command} only ${subcommands.map((word) => word.toUpperCase()).join(', ')} can be used through a Remote Bridge.`;

const noWaiting: Rule = (args) => (args.includes('block') ? 'BLOCK waits for other clients and cannot be used through a Remote Bridge.' : undefined);

/** The commands that are allowed only in part. */
const IN_PART: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  ['object', onlyWith('OBJECT', ['encoding', 'freq', 'idletime', 'refcount'])],
  ['memory', onlyWith('MEMORY', ['usage'])],
  ['copy', (args) => (args.slice(2).includes('db') ? 'COPY to another database cannot be used through a Remote Bridge.' : undefined)],
  ['xread', noWaiting],
  ['xreadgroup', noWaiting],
  ['keys', () => 'KEYS holds up the whole server. Use SCAN with MATCH and COUNT.'],
]);

const quoted = (text: string): string => JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}…` : text);

const notListed = (command: string): string =>
  `${quoted(command)} is not a command that can be used through a Remote Bridge. Allowed are the commands that read or change keys, strings, hashes, lists, sets, sorted sets and streams, and DBSIZE, INFO, PING and TIME.`;

function refusalOf(args: readonly Buffer[]): string | undefined {
  const [command, ...rest] = args.map((arg) => arg.toString('latin1').toLowerCase());
  const rule = IN_PART.get(command);
  return rule === undefined ? unlessPlain(command) : rule(rest.map(asRedisReads));
}

const unlessPlain = (command: string): string | undefined => (PLAIN.has(command) ? undefined : notListed(command));

/** A value in `"…"`, in `'…'`, or bare with no quote in it; a space or the end follows it. */
const VALUE = / *(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^ "']+))(?= |$)/y;
const ESCAPE = /\\(?:x([0-9a-f]{2})|(.))/gi;
const NAMED: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', a: '\u0007', '"': '"', '\\': '\\' };
const isPlainSign = (byte: number): boolean => byte >= 0x20 && byte <= 0x7e;

/** One escape as its bytes, or `undefined` for one that hides a letter from the person who reads the command, or that Redis does not know. */
function escaped(hex: string | undefined, sign: string): Buffer | undefined {
  if (hex === undefined) {
    return NAMED[sign] === undefined ? undefined : Buffer.from(NAMED[sign]);
  }
  const byte = Number.parseInt(hex, 16);
  return isPlainSign(byte) ? undefined : Buffer.from([byte]);
}

/** The bytes of a text in double quotes, or `undefined` when an escape in it is refused. */
function unescaped(text: string): Buffer | undefined {
  const parts: (Buffer | undefined)[] = [];
  let end = 0;
  for (const found of text.matchAll(ESCAPE)) {
    parts.push(Buffer.from(text.slice(end, found.index)), escaped(found[1], found[2]));
    end = found.index + found[0].length;
  }
  parts.push(Buffer.from(text.slice(end)));
  return parts.includes(undefined) ? undefined : Buffer.concat(parts as Buffer[]);
}

/** In single quotes only the quote itself is escaped. */
const valueOf = ([, double, single, bare]: RegExpExecArray): Buffer | undefined => (double === undefined ? Buffer.from(single?.replaceAll("\\'", "'") ?? bare) : unescaped(double));

function argsOf(line: string): readonly (Buffer | undefined)[] | undefined {
  const args: (Buffer | undefined)[] = [];
  const value = new RegExp(VALUE);
  let end = 0;
  for (let found = value.exec(line); found !== null; found = value.exec(line)) {
    args.push(valueOf(found));
    end = value.lastIndex;
  }
  return args.length > 0 && line.slice(end).trim() === '' ? args : undefined;
}

/** A sign that a person cannot see, or that moves the others: the dialog has to show what runs. */
const hasHidden = (text: string): boolean => /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(text.replaceAll(' ', ''));

const HOW = 'Send one Redis command on one line, as for redis-cli: values with spaces in quotes. A line break is written as \\n and a sign that cannot be seen by its bytes, such as \\xe2\\x80\\x8b, both inside double quotes.';
const ESCAPES = 'Inside double quotes only \\n, \\r, \\t, \\b, \\a, \\", \\\\ and \\x with the number of a byte that is no plain letter or sign can be used.';

export function redisCommandOf(query: string): RedisAsked {
  const line = query.trim();
  const args = hasHidden(line) ? undefined : argsOf(line);
  if (args === undefined) {
    return { refusal: HOW };
  }
  return args.includes(undefined) ? { refusal: ESCAPES } : checked(args as readonly Buffer[]);
}

function checked(args: readonly Buffer[]): RedisAsked {
  const refusal = refusalOf(args);
  return refusal === undefined ? { args } : { refusal };
}
