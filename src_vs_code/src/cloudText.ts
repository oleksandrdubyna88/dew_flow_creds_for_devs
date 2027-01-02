import type { CloudEnd } from './cloudClient';
import type { CloudRefusal } from './cloudWords';
import type { HttpAnswer } from './dbHttp';

/**
 * Reading an object as text, one part at a time; the same for Amazon S3 and Azure Blob (issue #519, step 4). Pure.
 *
 * <p>A client does three things: it asks {@link askedRange} what to ask for, sends that as its header of the range (`bytes=<from>-<to>`), and hands the answer
 * to {@link textEnd}. When that gives `undefined`, the answer is an error and the client says so in its own words. {@link asWord} writes a name so that an
 * agent can send it back.</p>
 */

/** The most bytes of one answer: an agent is shown 256 KB at most, and the rest would be cut without a word. */
export const MAX_TEXT = 200 * 1024;

/** An empty part is no step down: whoever tidies a path takes `//` for one slash. */
const STEPS: ReadonlyMap<string, number> = new Map([['..', -1], ['.', 0], ['', 0]]);

/**
 * Whether a name stays below its bucket or container, and is not that place itself, for a reader that tidies paths too. The providers do not, and `a/../b` is a name like any other there; but
 * `<bucket>/../<other>/x` would be another bucket to a server or a program on the way that does.
 */
export function staysInside(key: string): boolean {
  let depth = 0;
  return key.split(/[/\\]/).every((part) => (depth += STEPS.get(part) ?? 1) >= 0) && depth > 0;
}

export const LEADS_OUT = 'A name whose ".." leads out of where it begins, or back to that place, is not asked for.';

/** The first and the last byte, both counted from 0. */
export interface ByteRange {
  readonly from: number;
  readonly to: number;
}

const WRITTEN = /^(\d{1,15})-(\d{1,15})?$/;
const RANGE_FORM = 'Write the range as bytes=<first>-<last> or bytes=<first>-, counted from 0, such as bytes=0-999.';

const numberOr = (digits: string | undefined, otherwise: number): number => (digits === undefined ? otherwise : Number(digits));

/** What to ask for when the agent wrote `bytes=<written>`, or nothing. Never more than {@link MAX_TEXT}; a longer range is cut to that. */
export function askedRange(written = '0-'): ByteRange | CloudRefusal {
  const [, first, last] = WRITTEN.exec(written) ?? [];
  const from = Number(first);
  const to = Math.min(numberOr(last, Infinity), from + MAX_TEXT - 1);
  return to >= from ? { from, to } : { refusal: RANGE_FORM };
}

interface Part {
  readonly from: number;
  /** The size of the whole object. */
  readonly total: number;
  readonly bytes: Buffer;
}

const isInside = ({ from, total, bytes }: Part, asked: ByteRange): boolean =>
  [from === asked.from, bytes.length > 0, from + bytes.length <= Math.min(asked.to + 1, total)].every(Boolean);

const CONTENT_RANGE = /^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15})$/;

/** The part that came, when it is the one that was asked for. */
function partOf({ status, headers, body }: HttpAnswer, asked: ByteRange): Part | undefined {
  const [from, to, total] = CONTENT_RANGE.exec(String(headers.get('content-range')))?.slice(1).map(Number) ?? [];
  const part = { from, total, bytes: body };
  return [status === 206, to === from + body.length - 1, isInside(part, asked)].every(Boolean) ? part : undefined;
}

/** How many bytes the letter has that begins with this one; 0 inside a letter. */
function letterLength(byte: number): number {
  const at = [0xf0, 0xe0, 0xc0, 0x80, 0].findIndex((least) => byte >= least);
  return [4, 3, 2, 0, 1][at];
}

/** How many bytes at the end belong to a letter that goes on after them. */
const cutAtEnd = (bytes: Buffer): number => [1, 2, 3].find((back) => back <= bytes.length && letterLength(bytes[bytes.length - back]) > back) ?? 0;

/** How many bytes at the start belong to a letter that began before them: 3 at most. */
function cutAtStart(bytes: Buffer): number {
  const at = bytes.subarray(0, 3).findIndex((byte) => letterLength(byte) > 0);
  return at < 0 ? Math.min(bytes.length, 3) : at;
}

/** Only the whole letters. The start and the end of the object are never cut: bytes that are no letter there are no text. */
function wholeLetters({ from, total, bytes }: Part): Part {
  const start = from === 0 ? 0 : cutAtStart(bytes);
  const rest = bytes.subarray(start);
  const end = from + bytes.length === total ? 0 : cutAtEnd(rest);
  return { from: from + start, total, bytes: rest.subarray(0, rest.length - end) };
}

/** `undefined` when it is not UTF-8. A mark of the byte order stays in the text: the bytes that are named are the ones that are given. */
function decoded(bytes: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function heldWords({ from, total, bytes }: Part): string {
  if (bytes.length === total) {
    return 'This is all of it.';
  }
  return bytes.length === 0 ? 'The range holds no whole letter.' : `This is the text of bytes ${from}-${from + bytes.length - 1}.`;
}

/** Without an end, so that a range shorter than a letter is not asked for again and again. */
function nextWords({ from, total, bytes }: Part): string {
  const next = from + bytes.length;
  return next === total ? '' : ` To read on, send the command with bytes=${next}-`;
}

/** Any text can stand there, a signature that the server repeats too: so the first word is one that types begin with, and the second has no capital letter. */
const TYPE = /^(?:application|audio|binary|font|image|message|model|multipart|text|video)\/[a-z\d.+-]{1,64}(?=;|$)/;

/** The type that somebody gave the object, without its parameters. */
export const shownType = (headers: HttpAnswer['headers']): string => TYPE.exec(headers.get('content-type') ?? '')?.[0] ?? 'unknown';

const EMPTY: CloudEnd = { exitCode: 0, stdout: '', stderr: 'The object is empty: 0 bytes.' };

/** A range from the first byte on is wrong for an empty object alone, whatever the server says about the size. */
const isEmptyObject = ({ status, headers }: HttpAnswer, { from }: ByteRange): boolean => status === 416 && (from === 0 || headers.get('content-range') === 'bytes */0');

/** An empty object whose server does not mind the range. */
const isEmptyAnswer = ({ status, headers, body }: HttpAnswer): boolean => status === 200 && body.length === 0 && headers.get('content-length') === '0';

/**
 * What the agent is given for an answer to a range that {@link askedRange} made: the text alone in `stdout`; in `stderr` the full size, the bytes that the text
 * really holds, and the exact `bytes=` to read on with. Bytes that are no UTF-8 are not given, only their type and size.
 *
 * <p>`undefined` when it is neither that range nor an empty object: an error of the service, or an answer that must not be shown.</p>
 */
export function textEnd(answer: HttpAnswer, asked: ByteRange): CloudEnd | undefined {
  if (isEmptyObject(answer, asked) || isEmptyAnswer(answer)) {
    return EMPTY;
  }
  const part = partOf(answer, asked);
  return part && shownPart(wholeLetters(part), shownType(answer.headers));
}

function shownPart(part: Part, type: string): CloudEnd {
  const text = decoded(part.bytes);
  const size = `The object has ${part.total} bytes.`;
  if (text === undefined) {
    return { exitCode: 1, stdout: '', stderr: `${size} Its type is ${type}. It is not text in UTF-8, so its content is not given.` };
  }
  return { exitCode: 0, stdout: text, stderr: `${size} ${heldWords(part)}${nextWords(part)}` };
}

const numberOf = (sign: string): string => Array.from({ length: sign.length }, (_, at) => `\\u${sign.charCodeAt(at).toString(16).padStart(4, '0')}`).join('');

/** Each number once: a server can fill a list of 4 MB with such signs. */
function escapedIn(text: string): string {
  const numbers = new Map((text.match(TO_ESCAPE) ?? []).map((sign) => [sign, '']));
  numbers.forEach((_, sign) => numbers.set(sign, numberOf(sign)));
  return text.replace(TO_ESCAPE, (sign) => String(numbers.get(sign)));
}

/** What a person would not see as what it is: a query with one of these is refused (`unreadable`), so a name is written with their numbers. */
const UNSEEN = String.raw`\p{C}\p{Default_Ignorable_Code_Point}\u2800\ufffc\u20e3\u{13441}\u{13442}`;
const ONE_UNSEEN = new RegExp(String.raw`^(?! )[\p{Z}${UNSEEN}]$`, 'u');
export const isUnseen = (sign: string): boolean => ONE_UNSEEN.test(sign);
const BARE = new RegExp(String.raw`^(?![a-z]+=)[^\s"\\\p{Z}${UNSEEN}]+$`, 'u');
const TO_ESCAPE = new RegExp(String.raw`(?! )[\p{Z}${UNSEEN}]`, 'gu');

/**
 * A name or a value as an agent can send it back: as it is, or in quotes as in JSON when it has a blank, a quote or a sign that cannot be seen, or looks like an
 * option. It stays on its line, whatever somebody has called an object.
 */
export const asWord = (value: string): string => (BARE.test(value) ? value : escapedIn(JSON.stringify(value)));
