import { type DbLink, insist } from './dbLink';

/** One connection to a Cassandra server: frames of its native protocol, version 4 (issue #519, step 3). Pure. */

/** All of one answer. An agent is shown 256 KB of it at most. */
const MAX_ANSWER = 4 * 1024 * 1024;
/** What the server says before it takes the statement is short. */
const MAX_BEFORE = 64 * 1024;

const ASKS = 0x04;
const ANSWERS = 0x84;
const HEADER = 9;

export const CASSANDRA_OP = { error: 0x00, startup: 0x01, ready: 0x02, authenticate: 0x03, options: 0x05, supported: 0x06, query: 0x07, result: 0x08, authResponse: 0x0f, authSuccess: 0x10 } as const;

const FLAG = { compressed: 0x01, traced: 0x02, payload: 0x04, warned: 0x08 } as const;
const TRACE_ID = 16;

/** Reads the parts of a body in their order. Every length is the server's word, so it is held against the bytes that are here. */
export class CassandraBody {
  private at = 0;

  constructor(private readonly held: Buffer) {}

  get left(): number {
    return this.held.length - this.at;
  }

  take(count: number): Buffer {
    insist(count >= 0 && count <= this.left);
    this.at += count;
    return this.held.subarray(this.at - count, this.at);
  }

  byte(): number {
    return this.take(1)[0];
  }

  short(): number {
    return this.take(2).readUInt16BE();
  }

  int(): number {
    return this.take(4).readInt32BE();
  }

  text(): string {
    return this.take(this.short()).toString('utf8');
  }

  texts(): string[] {
    return Array.from({ length: this.short() }, () => this.text());
  }

  /** A value with its length before it; a length below zero is `null`. */
  bytes(): Buffer | null {
    const length = this.int();
    return length < 0 ? null : this.take(length);
  }
}

export interface CassandraReply {
  readonly op: number;
  readonly body: CassandraBody;
  /** What the server wants to be read along with the answer. */
  readonly warnings: readonly string[];
}

const short = (count: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(count);
  return bytes;
};

export const int = (count: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(count);
  return bytes;
};

const text = (value: string): Buffer => Buffer.concat([short(Buffer.byteLength(value)), Buffer.from(value)]);

/** A text or bytes with their length in four bytes. */
export const long = (value: string): Buffer => Buffer.concat([int(Buffer.byteLength(value)), Buffer.from(value)]);

export const textMap = (pairs: Readonly<Record<string, string>>): Buffer => Buffer.concat([short(Object.keys(pairs).length), ...Object.entries(pairs).flat().map(text)]);

const has = (flags: number, flag: number): boolean => (flags & flag) !== 0;

function skipPayload(body: CassandraBody): void {
  for (let left = body.short(); left > 0; left -= 1) {
    body.text();
    body.bytes();
  }
}

/** What stands before the body proper, in the order of the protocol: the id of a trace, warnings, a custom payload. */
function opened(flags: number, body: CassandraBody): readonly string[] {
  insist(!has(flags, FLAG.compressed)); // it was not asked for
  body.take(has(flags, FLAG.traced) ? TRACE_ID : 0);
  const warnings = has(flags, FLAG.warned) ? body.texts() : [];
  if (has(flags, FLAG.payload)) {
    skipPayload(body);
  }
  return warnings;
}

const NOTHING = Buffer.alloc(0);

export class CassandraLink {
  private stream = 0;

  constructor(private readonly link: DbLink) {}

  /** One question and its answer. No event was asked for, so the next frame is the answer. */
  async ask(op: number, body: Buffer = NOTHING, limit = MAX_BEFORE): Promise<CassandraReply> {
    this.stream += 1;
    this.link.send(Buffer.concat([Buffer.from([ASKS, 0]), short(this.stream), Buffer.from([op]), int(body.length), body]));
    return this.answer(this.stream, limit);
  }

  askLong(op: number, body: Buffer): Promise<CassandraReply> {
    return this.ask(op, body, MAX_ANSWER);
  }

  private async answer(stream: number, limit: number): Promise<CassandraReply> {
    const head = await this.link.take(HEADER);
    insist(head[0] === ANSWERS && head.readInt16BE(2) === stream);
    const length = head.readInt32BE(5);
    insist(length >= 0);
    insist(length <= limit, 'too-large');
    const body = new CassandraBody(await this.link.take(length));
    const warnings = opened(head[1], body);
    return { op: head[4], body, warnings };
  }

  /** Asks who is there, with nothing of the entry in it. Rejects unless a Cassandra answers. */
  async greet(): Promise<void> {
    const { op, body } = await this.ask(CASSANDRA_OP.options);
    insist(op === CASSANDRA_OP.supported);
    const names = Array.from({ length: body.short() }, () => [body.text(), body.texts()] as const).map(([name]) => name);
    insist(names.includes('CQL_VERSION'));
  }
}
