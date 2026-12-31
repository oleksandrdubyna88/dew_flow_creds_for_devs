import { type Document, deserialize, serialize } from 'bson';
import { insistBson } from './bsonBounds';
import { DbLink, DbLinkError, insist } from './dbLink';

/** One connection to a MongoDB server: a command out, its reply in, as `OP_MSG` with one body section (issue #519, step 2). Pure. */

const OP_MSG = 2013;
/** The message header (16), the flags (4) and the kind of the first section (1). */
const BEFORE_BODY = 21;
/** The first version that knows `OP_MSG` is 3.6. */
const OLDEST_WIRE = 6;
/** All of one reply. An agent is shown 256 KB of it at most. */
export const MAX_REPLY = 4 * 1024 * 1024;

/** How a command is written; `mongoExact.ts` compares the same form with the text of the command. */
export const WIRE_FORM = { ignoreUndefined: true };

export type Ask = (command: Document) => Promise<Document>;

function message(id: number, command: Document): Buffer {
  const body = serialize(command, WIRE_FORM);
  const head = Buffer.alloc(BEFORE_BODY);
  head.writeInt32LE(BEFORE_BODY + body.length, 0);
  head.writeInt32LE(id, 4);
  head.writeInt32LE(OP_MSG, 12);
  return Buffer.concat([head, body]);
}

/** The length of the body of the answer to message `id`. Nothing this client sends asks for a checksum, a second section or a compressed reply. */
function bodyLength(head: Buffer, id: number): number {
  insist(head.readInt32LE(8) === id && head.readInt32LE(12) === OP_MSG);
  insist(head.readInt32LE(16) === 0 && head[20] === 0);
  const length = head.readInt32LE(0) - BEFORE_BODY;
  insist(length >= 5);
  insist(length <= MAX_REPLY, 'too-large');
  return length;
}

/** Whole 64-bit numbers, and a regular expression as text: this process never compiles one that a server sent. What `bson` refuses, bad UTF-8 for one, is a broken answer. */
function documentIn(body: Buffer): Document {
  try {
    return deserialize(body, { promoteLongs: false, bsonRegExp: true });
  } catch {
    throw new DbLinkError('not-the-protocol');
  }
}

export class MongoLink {
  private last = 0;

  constructor(private readonly link: DbLink) {}

  readonly ask: Ask = async (command) => {
    this.last += 1;
    this.link.send(message(this.last, command));
    const length = bodyLength(await this.link.take(BEFORE_BODY), this.last);
    const body = await this.link.take(length);
    insistBson(body);
    return documentIn(body);
  };

  /** Asks who is there, with no name and no password in it. Rejects unless a MongoDB that this client can talk to answers. */
  async greet(): Promise<void> {
    const hello = await helloFrom(this.ask);
    insist(hello.ok === 1 && typeof hello.maxWireVersion === 'number' && hello.maxWireVersion >= OLDEST_WIRE);
  }
}

/** `hello`, or its name from before 4.4.2. */
export async function helloFrom(ask: Ask, more: Document = {}): Promise<Document> {
  const answer = await ask({ hello: 1, ...more, $db: 'admin' });
  return answer.ok === 1 ? answer : ask({ isMaster: 1, ...more, $db: 'admin' });
}
