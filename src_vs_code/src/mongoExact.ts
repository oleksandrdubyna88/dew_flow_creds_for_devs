/**
 * Whether the text of a MongoDB command says exactly what would be sent (issue #519, step 2). The person allows the text they read, and `bson` rounds, cuts or drops some values without
 * a word: a `delete` would then look for another document than the one that was allowed. Pure.
 */

const STRINGS = /"(?:[^"\\]|\\.)*"/g;
const NUMBERS = /-?\d[\d.eE+-]*/g;
const MAX_UINT32 = 0xffff_ffff;

/** A number as its digits and the place of the last one, the same for every way to write it. */
function digitsOf(number: string): string {
  const [mantissa, power = '0'] = number.toLowerCase().split('e');
  const [whole, part = ''] = mantissa.split('.');
  const digits = `${whole}${part}`.replace(/^(-?)0+/, '$1');
  const kept = digits.replace(/0+$/, '');
  return /\d/.test(kept) ? `${kept}e${Number(power) - part.length + digits.length - kept.length}` : '0';
}

/** A whole number with all its digits: `String` prints 1000000000000000100 for a value that is …128. */
const printed = (value: number): string => (Number.isInteger(value) ? BigInt(value).toString() : String(value));

const isRounded = (number: string): boolean => digitsOf(number) !== digitsOf(printed(Number(number)));

const roundedNumber = (text: string): string | undefined => [...text.replace(STRINGS, '""').matchAll(NUMBERS)].map(([number]) => number).find(isRounded);

type Holds = (value: unknown) => boolean;
const fitsBits = (bits: number): Holds => (value) => typeof value === 'string' && /^-?\d+$/.test(value) && BigInt.asIntN(bits, BigInt(value)) === BigInt(value);
const isDouble: Holds = (value) => typeof value === 'string' && (/^(?:-?Infinity|NaN)$/.test(value) || (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) && !isRounded(value)));
const isUint32: Holds = (value) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MAX_UINT32;
const partOf = (value: unknown, name: string): unknown => (value as Readonly<Record<string, unknown>> | null)?.[name];
const isTimestamp: Holds = (value) => isUint32(partOf(value, 't')) && isUint32(partOf(value, 'i'));
const readElsewhere: Holds = () => true;

/** The typed values of Extended JSON, `{"$numberLong": "5"}`, and what each may hold so that nothing of it is lost. The others throw at a value that they cannot hold. */
const TYPED: ReadonlyMap<string, Holds> = new Map([
  ['$numberLong', fitsBits(64)], ['$numberInt', fitsBits(32)], ['$numberDouble', isDouble], ['$timestamp', isTimestamp],
  ...['$numberDecimal', '$oid', '$uuid', '$date', '$binary', '$symbol', '$minKey', '$maxKey', '$undefined', '$regularExpression'].map((name): [string, Holds] => [name, readElsewhere]),
]);

const HALF_SIGN = /\p{Surrogate}/u;

function wrongEntry([key, value]: [string, unknown], beside: number): string | undefined {
  const holds = TYPED.get(key);
  if (holds === undefined) {
    return HALF_SIGN.test(key) ? HALF : wrongIn(value);
  }
  return beside > 0 ? `Write {${JSON.stringify(key)}: …} with no other field beside it.` : wrongTyped(key, holds, value);
}

const wrongTyped = (key: string, holds: Holds, value: unknown): string | undefined => (holds(value) ? wrongIn(value) : `This value of ${JSON.stringify(key)} would be changed on the way: it does not fit that type.`);

const HALF = 'A text in this command has half of a sign (a lone surrogate), which would be changed on the way.';

function wrongIn(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return HALF_SIGN.test(value) ? HALF : undefined;
  }
  const entries = Object.entries(value ?? {});
  return firstOf(entries, (entry) => wrongEntry(entry, entries.length - 1));
}

function firstOf<T>(all: readonly T[], look: (one: T) => string | undefined): string | undefined {
  for (const one of all) {
    const found = look(one);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The sentence for the agent, or `undefined` when the text says what would be sent. `value` is `text` as JSON alone reads it. */
export function inexact(text: string, value: unknown): string | undefined {
  const rounded = roundedNumber(text);
  return rounded === undefined ? wrongIn(value) : `${JSON.stringify(rounded.slice(0, 60))} would be rounded on the way. Write it as {"$numberLong": "…"} or {"$numberDecimal": "…"}.`;
}
