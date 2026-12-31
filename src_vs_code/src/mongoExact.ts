import { deserialize, type Document, EJSON, serialize } from 'bson';
import { WIRE_FORM } from './mongoWire';

/**
 * Whether the text of a MongoDB command says exactly what is sent (issue #519, step 2). The person allows the text they read, and `bson` rounds, cuts, drops or replaces some values
 * without a word: `{"$numberLong": "18446744073709551617"}` becomes 1, and a `delete` would look for another document than the person allowed.
 *
 * <p>So the command is written as it is sent, read back, and compared with the text. What may differ is listed here; every other difference is refused. Pure.</p>
 */

const STRINGS = /"(?:[^"\\]|\\.)*"/g;
const NUMBERS = /-?\d[\d.eE+-]*/g;
const NUMBER = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** The place after the last digit that is not a zero. By a loop: a pattern that ends in `0+$` takes quadratic time. */
function endOfDigits(digits: string): number {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') {
    end -= 1;
  }
  return end;
}

/** A number as its digits and the place of the last one, the same for every way to write it; a text that is no number stays as it is. */
function digitsOf(text: string): string {
  const found = NUMBER.exec(text);
  return found === null ? text : placed(found[1], found[2], found[3] ?? '', Number(found[4] ?? 0));
}

function placed(sign: string, whole: string, part: string, power: number): string {
  const digits = `${whole}${part}`;
  const end = endOfDigits(digits);
  return end === 0 ? '0' : `${sign}${digits.slice(0, end).replace(/^0+/, '')}e${power - part.length + digits.length - end}`;
}

/** Above it no 64-bit number can be meant, and a number is written as any other double. */
const WHOLE = 2 ** 64;
/** A whole number with all its digits: `String` prints 1000000000000000100 for a value that is …128. */
const printed = (value: number): string => (Number.isInteger(value) && Math.abs(value) < WHOLE ? BigInt(value).toString() : String(value));

/** The first number that JSON's own reader rounds. */
function roundedNumber(text: string): string | undefined {
  for (const [number] of text.replace(STRINGS, '""').matchAll(NUMBERS)) {
    if (digitsOf(number) !== digitsOf(printed(Number(number)))) {
      return number;
    }
  }
  return undefined;
}

const isObject = (value: unknown): value is Document => typeof value === 'object' && value !== null;
/** The value of `{"<name>": value}`, and nothing beside it. */
const only = (value: unknown, name: string): unknown => (isObject(value) && Object.keys(value).length === 1 ? value[name] : undefined);

const sameDigits = (read: unknown, sent: unknown): boolean => typeof read === 'string' && typeof sent === 'string' && digitsOf(read) === digitsOf(sent);

/** A date and a time with its zone, or a date alone: without a zone the time would be the one of this computer. */
const DATE = /^(\d{4}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:?\d\d))?$/;

/** JavaScript reads the 30th of February as the 2nd of March. */
function isRealDay(day: string): boolean {
  const read = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(read.getTime()) && read.toISOString().startsWith(day);
}

/** A date as text; one as a number of milliseconds is compared like any other value. */
function sameDate(read: unknown, sent: unknown): boolean {
  return typeof read === 'string' ? sameDateText(read, only(only(sent, '$date'), '$numberLong')) : difference(read, only(sent, '$date')) === undefined;
}

function sameDateText(read: string, milliseconds: unknown): boolean {
  const day = DATE.exec(read)?.[1];
  return day !== undefined && isRealDay(day) && milliseconds === String(Date.parse(read));
}

const hexOf = (base64: unknown): string => Buffer.from(String(base64), 'base64').toString('hex');
const sameUuid = (read: unknown, sent: unknown): boolean => hexOf(fieldOf(only(sent, '$binary'), 'base64')) === String(read).replaceAll('-', '').toLowerCase();
const fieldOf = (value: unknown, name: string): unknown => (isObject(value) ? value[name] : undefined);

const lettersOf = (options: unknown): string => [...String(options)].sort().join('');

/** The options have no order. */
function sameRegex(pattern: unknown, options: unknown, sent: unknown): boolean {
  const regex = only(sent, '$regularExpression');
  return typeof pattern === 'string' && pattern === fieldOf(regex, 'pattern') && lettersOf(options) === fieldOf(regex, 'options');
}

type Same = (read: unknown, sent: unknown) => boolean;
const NUMBER_TYPES = ['$numberInt', '$numberLong', '$numberDouble', '$numberDecimal'];

/** The typed values that may be written in more than one way. `read` is what stands in the type, `sent` the whole value. */
const TYPED: ReadonlyMap<string, Same> = new Map<string, Same>([
  ...NUMBER_TYPES.map((name): [string, Same] => [name, (read, sent) => sameDigits(read, only(sent, name))]),
  ['$oid', (read, sent) => String(read).toLowerCase() === only(sent, '$oid')],
  ['$uuid', sameUuid],
  ['$date', sameDate],
  ['$regularExpression', (read, sent) => sameRegex(fieldOf(read, 'pattern'), fieldOf(read, 'options'), sent) && Object.keys(read as Document).length === 2],
]);

interface Difference {
  readonly read: unknown;
  readonly sent: unknown;
}

const unless = (same: boolean, read: unknown, sent: unknown): Difference | undefined => (same ? undefined : { read, sent });

/** `read` as JSON alone reads the text, `sent` as canonical Extended JSON. */
function difference(read: unknown, sent: unknown): Difference | undefined {
  if (!isObject(read)) {
    return unless(typeof read === 'number' ? sameNumber(read, sent) : read === sent, read, sent);
  }
  return Array.isArray(read) ? differenceInList(read, sent) : differenceInDocument(read, Object.keys(read), sent);
}

function differenceInList(read: readonly unknown[], sent: unknown): Difference | undefined {
  return Array.isArray(sent) && sent.length === read.length ? firstDifference(read.keys(), read, sent) : { read, sent };
}

function differenceInDocument(read: Document, names: readonly string[], sent: unknown): Difference | undefined {
  const same = names.length === 1 ? TYPED.get(names[0]) : undefined;
  return same === undefined ? differenceOfPlain(read, names, sent) : unless(same(read[names[0]], sent), read, sent);
}

/** The operator `$regex` and its `$options` are sent as one regular expression, which asks the same. */
const isRegex = (read: Document, names: readonly string[], sent: unknown): boolean =>
  '$regex' in read && names.every((name) => name === '$regex' || name === '$options') && sameRegex(read.$regex, read.$options ?? '', sent);

function differenceOfPlain(read: Document, names: readonly string[], sent: unknown): Difference | undefined {
  return isRegex(read, names, sent) ? undefined : differenceOfNames(names, sent) ?? firstDifference(names, read, sent as Document);
}

/** The order counts too: a sort and an embedded document depend on it. */
function differenceOfNames(names: readonly string[], sent: unknown): Difference | undefined {
  const others = isObject(sent) ? Object.keys(sent) : [];
  const at = Array.from({ length: Math.max(names.length, others.length) }).findIndex((_, place) => names[place] !== others[place]);
  return at === -1 && isObject(sent) ? undefined : { read: names[at], sent: others[at] };
}

function firstDifference(places: Iterable<string | number>, read: Document, sent: Document): Difference | undefined {
  for (const place of places) {
    const found = difference(read[place], sent[place]);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** Inside `$timestamp` and `$minKey` a number stands as it is. */
const sameNumber = (read: number, sent: unknown): boolean => read === sent || NUMBER_TYPES.some((name) => sameDigits(printed(read), only(sent, name)));

const asSent = (command: Document): unknown => EJSON.serialize(deserialize(serialize(command, WIRE_FORM), { promoteValues: false, bsonRegExp: true }), { relaxed: false });

const SHOWN = 100;
function shown(value: unknown): string {
  const text = JSON.stringify(value) ?? 'nothing';
  return text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text;
}

/** The sentence for the agent, or `undefined` when the text says what is sent. `read` is `text` as JSON alone reads it, `command` as `bson` does. */
export function inexact(text: string, read: unknown, command: Document): string | undefined {
  const rounded = roundedNumber(text);
  if (rounded !== undefined) {
    return `${shown(rounded)} would be rounded on the way. Write it as {"$numberLong": "…"} or {"$numberDecimal": "…"}.`;
  }
  const found = difference(read, asSent(command));
  return found === undefined ? undefined : `${shown(found.read)} would be sent as ${shown(found.sent)}. Write exactly what is meant.`;
}
