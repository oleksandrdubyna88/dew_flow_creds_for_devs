import { type DbLink, insist } from './dbLink';

/** One connection to a Redis server: a command out, its reply in, as RESP2 (issue #519, step 2). Pure. */

/** All of one reply. An agent is shown 256 KB of it at most. */
const MAX_REPLY = 4 * 1024 * 1024;
const MAX_VALUES = 200_000;
const MAX_DEPTH = 16;
/** A status, an error, a number or a length. */
const MAX_LINE = 4096;

/** An error of the server, in its own words. */
export class RedisFault {
  constructor(readonly said: string) {}
}

/** A number stays the digits the server sent: a JavaScript number would round the large ones. */
export class RedisNumber {
  constructor(readonly digits: string) {}
}

export type RedisReply = string | Buffer | RedisNumber | RedisFault | null | readonly RedisReply[];

const line = (kind: string, count: number): Buffer => Buffer.from(`${kind}${count}\r\n`);
const END = Buffer.from('\r\n');

function written(args: readonly (Buffer | string)[]): Buffer {
  const values = args.map((arg) => Buffer.from(arg as string));
  return Buffer.concat([line('*', values.length), ...values.flatMap((value) => [line('$', value.length), value, END])]);
}

type Kind = (rest: string, depth: number) => RedisReply | Promise<RedisReply>;

/** One reply, with what is left of its limits. */
class Reading {
  private bytes = MAX_REPLY;
  private values = MAX_VALUES;

  constructor(private readonly link: DbLink) {}

  async value(depth = 0): Promise<RedisReply> {
    this.values -= 1;
    insist(depth <= MAX_DEPTH && this.values >= 0, 'too-large');
    const raw = await this.link.takeLine(MAX_LINE);
    this.spend(raw.length + END.length);
    const head = raw.toString('utf8');
    const kind = this.kinds.get(head[0]);
    insist(kind !== undefined);
    return (kind as Kind)(head.slice(1), depth);
  }

  private readonly kinds: ReadonlyMap<string, Kind> = new Map<string, Kind>([
    ['+', (rest) => rest],
    ['-', (rest) => new RedisFault(rest)],
    [':', numberOf],
    ['$', (rest) => this.bulk(lengthOf(rest))],
    ['*', (rest, depth) => this.array(lengthOf(rest), depth)],
  ]);

  private spend(count: number): void {
    this.bytes -= count;
    insist(this.bytes >= 0, 'too-large');
  }

  private async bulk(length: number): Promise<RedisReply> {
    if (length < 0) {
      return null;
    }
    this.spend(length + END.length);
    const body = await this.link.take(length + END.length);
    insist(body.subarray(length).equals(END));
    return body.subarray(0, length);
  }

  private async array(length: number, depth: number): Promise<RedisReply> {
    if (length < 0) {
      return null;
    }
    insist(length <= this.values, 'too-large');
    const items: RedisReply[] = [];
    while (items.length < length) {
      items.push(await this.value(depth + 1));
    }
    return items;
  }
}

function numberOf(digits: string): RedisNumber {
  insist(/^-?\d{1,20}$/.test(digits));
  return new RedisNumber(digits);
}

/** `-1` stands for nothing at all. */
function lengthOf(digits: string): number {
  insist(/^(?:-1|\d{1,10})$/.test(digits));
  return Number(digits);
}

export type RedisAsk = (args: readonly (Buffer | string)[]) => Promise<RedisReply>;

export class RedisLink {
  constructor(private readonly link: DbLink) {}

  readonly ask: RedisAsk = async (args) => {
    this.link.send(written(args));
    return new Reading(this.link).value();
  };

  /** Asks who is there, with no name and no password in it. Rejects unless a Redis answers; one that wants a login first says so. */
  async greet(): Promise<void> {
    const reply = await this.ask(['PING']);
    insist(reply === 'PONG' || (reply instanceof RedisFault && /^(?:NOAUTH|NOPERM|LOADING|MASTERDOWN) /.test(reply.said)));
  }
}
