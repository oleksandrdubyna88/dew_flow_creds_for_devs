import { DbLinkError, insist } from './dbLink';

/**
 * Looks through the bytes of a BSON document before `bson` reads them (issue #519, step 2): every length stays inside its document, and the nesting has a limit, because
 * `bson` reads a nested document by calling itself. It builds nothing. Pure.
 */

/** MongoDB itself stores at most 100 levels; its own replies add a few. */
export const MAX_DEPTH = 200;

type SizeOf = (bytes: Buffer, at: number) => number;

const fixed = (size: number): SizeOf => () => size;

function lengthAt(bytes: Buffer, at: number): number {
  insist(at + 4 <= bytes.length);
  const length = bytes.readInt32LE(at);
  insist(length >= 0 && length <= bytes.length);
  return length;
}

function cstring(bytes: Buffer, at: number): number {
  const end = bytes.indexOf(0, at);
  insist(end !== -1);
  return end + 1 - at;
}

const text: SizeOf = (bytes, at) => 4 + lengthAt(bytes, at);

/** The size of each value that holds no document. A type that is not here (code with a scope, a type nobody knows) is refused. */
const SIZES: ReadonlyMap<number, SizeOf> = new Map([
  [0x01, fixed(8)], [0x02, text], [0x05, (bytes, at) => 5 + lengthAt(bytes, at)], [0x06, fixed(0)], [0x07, fixed(12)], [0x08, fixed(1)], [0x09, fixed(8)], [0x0a, fixed(0)],
  [0x0b, (bytes, at) => { const pattern = cstring(bytes, at); return pattern + cstring(bytes, at + pattern); }],
  [0x0c, (bytes, at) => text(bytes, at) + 12], [0x0d, text], [0x0e, text], [0x10, fixed(4)], [0x11, fixed(8)], [0x12, fixed(8)], [0x13, fixed(16)], [0x7f, fixed(0)], [0xff, fixed(0)],
]);

const NESTED: ReadonlySet<number> = new Set([0x03, 0x04]);

/** Where the document that begins at `at` ends; it must end inside `limit`. */
function documentEnd(bytes: Buffer, at: number, limit: number): number {
  const length = lengthAt(bytes, at);
  insist(length >= 5 && at + length <= limit);
  return at + length;
}

function sizeOf(type: number, bytes: Buffer, at: number): number {
  const size = SIZES.get(type);
  if (size === undefined) {
    throw new DbLinkError('not-the-protocol');
  }
  return size(bytes, at);
}

/** Throws a {@link DbLinkError} for bytes that are not one whole document within the bounds. */
export function insistBson(bytes: Buffer): void {
  const ends = [documentEnd(bytes, 0, bytes.length)];
  insist(ends[0] === bytes.length);
  let at = 4;
  while (ends.length > 0) {
    at = step(bytes, at, ends);
  }
}

/** One element, or the end of the innermost document. `ends` holds where each open document ends. */
function step(bytes: Buffer, at: number, ends: number[]): number {
  const end = ends[ends.length - 1];
  insist(at < end);
  const type = bytes[at];
  if (type === 0) {
    insist(at + 1 === end);
    ends.pop();
    return at + 1;
  }
  return element(bytes, { type, value: at + 1 + cstring(bytes, at + 1) }, ends);
}

function element(bytes: Buffer, { type, value }: { type: number; value: number }, ends: number[]): number {
  const end = ends[ends.length - 1];
  if (NESTED.has(type)) {
    insist(ends.length < MAX_DEPTH);
    ends.push(documentEnd(bytes, value, end - 1));
    return value + 4;
  }
  const next = value + sizeOf(type, bytes, value);
  insist(next < end);
  return next;
}
