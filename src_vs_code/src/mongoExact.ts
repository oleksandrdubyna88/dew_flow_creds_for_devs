import { deserialize, type Document, EJSON, serialize } from 'bson';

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

/** A whole number with all its digits: `String` prints 1000000000000000100 for a value that is …128. */
const printed = (value: number): string => (Number.isInteger(value) ? BigInt(value).toString() : String(value));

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
  const [name] = Object.keys(read);
  const same = TYPED.get(name);
  return same === undefined ? differenceOfPlain(read, sent) : unless(same(only(read, name), sent), read, sent);
}

/** The operator `$regex` and its `$options` are sent as one regular expression, which asks the same. */
function differenceOfPlain(read: Document, sent: unknown): Difference | undefined {
  const { $regex, $options = '', ...others } = read;
  return Object.keys(others).length === 0 && sameRegex($regex, $options, sent) ? undefined : differenceInside(read, sent);
}

/** Inside `$timestamp` and `$minKey` a number stands as it is. */
const sameNumber = (read: number, sent: unknown): boolean => read === sent || NUMBER_TYPES.some((name) => sameDigits(printed(read), only(sent, name)));

function differenceInside(read: Document, sent: unknown): Difference | undefined {
  return isObject(sent) && sameNames(read, sent) ? firstDifference(read, sent) : { read, sent };
}

function firstDifference(read: Document, sent: Document): Difference | undefined {
  for (const name in read) {
    const found = difference(read[name], sent[name]);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The order counts too: a sort and an embedded document depend on it. */
function sameNames(read: Document, sent: Document): boolean {
  if (Array.isArray(read)) {
    return Array.isArray(sent) && sent.length === read.length;
  }
  const names = Object.keys(sent);
  return Object.keys(read).length === names.length && Object.keys(read).every((name, at) => name === names[at]);
}

/** By the options of `mongoWire.ts`. */
const asSent = (command: Document): unknown => JSON.parse(EJSON.stringify(deserialize(serialize(command, { ignoreUndefined: true }), { promoteValues: false, bsonRegExp: true }), { relaxed: false }));
const shown = (value: unknown): string => String(JSON.stringify(value)).slice(0, 100);

/** The sentence for the agent, or `undefined` when the text says what is sent. `read` is `text` as JSON alone reads it, `command` as `bson` does. */
export function inexact(text: string, read: unknown, command: Document): string | undefined {
  const rounded = roundedNumber(text);
  if (rounded !== undefined) {
    return `${shown(rounded)} would be rounded on the way. Write it as {"$numberLong": "…"}, {"$numberDouble": "…"} or {"$numberDecimal": "…"}.`;
  }
  const found = difference(read, asSent(command));
  return found === undefined ? undefined : `${shown(found.read)} would be sent as ${shown(found.sent)}. Write exactly what is meant.`;
}
