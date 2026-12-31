import { DBRef, type Document, EJSON, Long, Timestamp } from 'bson';

/** A reply of MongoDB as the text an agent reads (issue #519, step 2). Pure. */

export interface MongoText {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Fields a member of a cluster adds for the driver: the time of the cluster, signed with a key of its own. */
const NOT_THE_ANSWER: ReadonlySet<string> = new Set(['$clusterTime', 'operationTime', '$configServerState', '$gleStats', 'lastCommittedOpTime', 'electionId']);

/** `EJSON` writes a 64-bit number as a JSON number even where that cannot hold it (…993 becomes …992), so such a number is written by its digits. */
function exact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(exact);
  }
  return isPlain(value) ? mapped(value) : exactOwn(value);
}

/** The values that `bson` has a class for. A `Timestamp` is a `Long` too, and is written as what it is. */
function exactOwn(value: unknown): unknown {
  if (value instanceof DBRef) {
    return new DBRef(value.collection, exact(value.oid) as DBRef['oid'], value.db, mapped(value.fields));
  }
  return value instanceof Long && !(value instanceof Timestamp) ? digits(value) : value;
}

const digits = (value: Long): unknown => (Number.isSafeInteger(value.toNumber()) ? value.toNumber() : { $numberLong: value.toString() });
const isPlain = (value: unknown): value is Document => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** By `defineProperty`: a field may be named `__proto__`. */
function mapped(document: Document): Document {
  const copy: Document = {};
  for (const [key, value] of Object.entries(document)) {
    Object.defineProperty(copy, key, { value: exact(value), enumerable: true, configurable: true, writable: true });
  }
  return copy;
}

const hasMore = (reply: Document): boolean => openCursor(reply) !== undefined;

/** The cursor a reply left open on the server, and the collection it belongs to. */
export function openCursor(reply: Document): { readonly id: Long; readonly collection: string } | undefined {
  const { id, ns } = isPlain(reply.cursor) ? reply.cursor : ({} as Document);
  return isOpen(id) && typeof ns === 'string' ? { id, collection: ns.slice(ns.indexOf('.') + 1) } : undefined;
}

const isOpen = (id: unknown): id is Long => id instanceof Long && !id.isZero();

const writeFailed = (reply: Document): boolean => Array.isArray(reply.writeErrors) || reply.writeConcernError !== undefined;

const MORE = 'There are more documents than these. To read on, ask again with "sort" and "skip" (in an aggregate: the stages $sort and $skip).';

function refusedText(reply: Document): MongoText {
  const code = typeof reply.codeName === 'string' ? `${reply.codeName}: ` : '';
  return { exitCode: 1, stdout: '', stderr: `${code}${String(reply.errmsg ?? 'the command failed')}` };
}

const NO_TEXT = 'The command ran. Its answer cannot be written as JSON: a field in it is named "_bsontype".';

/** `undefined` for a document with a field of the name by which `bson` marks its own values: it takes the document for one of them, and throws. */
function written(shown: Document): string | undefined {
  try {
    return EJSON.stringify(exact(shown) as Document);
  } catch {
    return undefined;
  }
}

const answeredText = (reply: Document, text: string): MongoText => ({ exitCode: writeFailed(reply) ? 1 : 0, stdout: `${text}\n`, stderr: hasMore(reply) ? MORE : '' });

export function mongoText(reply: Document): MongoText {
  if (reply.ok !== 1) {
    return refusedText(reply);
  }
  const text = written(Object.fromEntries(Object.entries(reply).filter(([key]) => !NOT_THE_ANSWER.has(key))));
  return text === undefined ? { exitCode: 1, stdout: '', stderr: NO_TEXT } : answeredText(reply, text);
}
