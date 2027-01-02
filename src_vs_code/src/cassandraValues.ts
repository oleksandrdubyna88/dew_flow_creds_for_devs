import { isUtf8 } from 'node:buffer';
import { SocketAddress } from 'node:net';
import { insist } from './dbLink';
import { CassandraBody } from './cassandraWire';

/**
 * The values of a Cassandra answer as JSON text (issue #519, step 3). Pure.
 *
 * <p>Whole numbers and decimals keep every digit. What JSON has no form for is written as CQL writes it, so an agent can use it in its next statement: a blob as `0x…`, a
 * duration as `1h30m`. `null` is a value that is not there; `""` under a type that is no text is Cassandra's own empty value.</p>
 */

const MAX_VALUES = 200_000;
/** The names of an own type stand in the answer once and in our text once for every value. */
const MAX_NAMES = 32 * 1024 * 1024;
const MAX_DEPTH = 16;

/** What one answer may still hold: a short value of a wide type would grow without this. */
export class ValueBudget {
  private left = MAX_VALUES;
  private names = MAX_NAMES;

  spend(count = 1): void {
    this.left -= count;
    insist(this.left >= 0, 'too-large');
  }

  spendNames(length: number): void {
    this.names -= length;
    insist(this.names >= 0, 'too-large');
  }
}

type Written = (value: Buffer, budget: ValueBudget) => string;

export interface CassandraType {
  /** As CQL names it. */
  readonly name: string;
  readonly write: Written;
  /** Its JSON can be the name in a JSON object. */
  readonly plain?: boolean;
  /** The length it has inside a vector; without one each element brings its own. */
  readonly size?: number;
  /** Zero bytes are a value like any other. */
  readonly mayBeEmpty?: boolean;
}

const base64 = (value: Buffer): string => JSON.stringify({ $base64: value.toString('base64') });
const quoted = (text: string): string => JSON.stringify(text);

/** Bytes of a type that is not known here. */
const unknown = (name: string): CassandraType => ({ name, write: base64, mayBeEmpty: true });

export function writtenValue(type: CassandraType, value: Buffer | null, budget: ValueBudget): string {
  budget.spend();
  if (value === null) {
    return 'null';
  }
  return value.length === 0 && type.mayBeEmpty !== true ? '""' : type.write(value, budget);
}

/** About 9800 digits. Writing millions of them would hold up the editor for seconds. */
const MAX_NUMBER = 4096;
const unlessHuge = (write: Written): Written => (value, budget) => (value.length > MAX_NUMBER ? base64(value) : write(value, budget));

const signed = (value: Buffer): bigint => BigInt.asIntN(value.length * 8, BigInt(`0x${value.toString('hex')}`));

/** As Java writes a `BigDecimal`: a large or a small one with an exponent, so that a scale of two thousand million stays a short text. */
function decimal(value: Buffer): string {
  insist(value.length > 4);
  const number = signed(value.subarray(4)).toString();
  const [sign, digits] = number.startsWith('-') ? ['-', number.slice(1)] : ['', number];
  return sign + placed(digits, value.readInt32BE());
}

function placed(digits: string, scale: number): string {
  const exponent = digits.length - 1 - scale;
  return scale < 0 || exponent < -6 ? scientific(digits, exponent) : pointed(digits.padStart(scale + 1, '0'), scale);
}

const pointed = (digits: string, scale: number): string => (scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`);
const scientific = (digits: string, exponent: number): string => `${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}E${exponent < 0 ? '' : '+'}${exponent}`;

/** JSON has no number for these, so they are texts. */
function finite(value: number, digits: (value: number) => string): string {
  if (!Number.isFinite(value)) {
    return quoted(String(value));
  }
  return Object.is(value, -0) ? '-0.0' : digits(value);
}

/** The shortest digits that are this number of four bytes: 0.1, not 0.10000000149011612. */
function shortFloat(value: number): string {
  const lengths = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  return String(Number(value.toPrecision(lengths.find((length) => Math.fround(Number(value.toPrecision(length))) === value) ?? 9)));
}

const DAY_MS = 86_400_000;
const LAST_MS = 8_640_000_000_000_000;

/** The time in the form of ISO 8601, or the bare number where JavaScript has no date for it. */
const iso = (ms: number, form: (text: string) => string, bare: string): string => (Math.abs(ms) <= LAST_MS ? quoted(form(new Date(ms).toISOString())) : bare);

function timestamp(value: Buffer): string {
  const ms = value.readBigInt64BE();
  return iso(Number(ms), (text) => text, ms.toString());
}

function date(value: Buffer): string {
  const days = value.readUInt32BE() - 2 ** 31;
  return iso(days * DAY_MS, (text) => text.split('T')[0], String(value.readUInt32BE())); // CQL counts such a day from 2^31, without a sign
}

const two = (count: bigint): string => count.toString().padStart(2, '0');

function time(value: Buffer): string {
  const nanos = value.readBigInt64BE();
  const seconds = nanos / 1_000_000_000n;
  insist(nanos >= 0n && seconds < 86_400n);
  return quoted(`${two(seconds / 3600n)}:${two((seconds / 60n) % 60n)}:${two(seconds % 60n)}.${(nanos % 1_000_000_000n).toString().padStart(9, '0')}`);
}

const uuid = (value: Buffer): string => quoted(value.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-'));

function inet(value: Buffer): string {
  insist(value.length === 4 || value.length === 16);
  return quoted(value.length === 4 ? value.join('.') : ipv6(value.toString('hex')));
}

const ipv6 = (hex: string): string => new SocketAddress({ family: 'ipv6', address: hex.replace(/(.{4})(?!$)/g, '$1:') }).address;

/** A whole number whose first bits say how many bytes follow. */
function vint(body: CassandraBody): bigint {
  const first = body.byte();
  const more = Math.clz32(~first & 0xff) - 24;
  return BigInt(`0x${Buffer.concat([Buffer.from([first & (0xff >> more)]), body.take(more)]).toString('hex')}`);
}

const zigzag = (count: bigint): bigint => (count >> 1n) ^ -(count & 1n);
const size = (count: bigint): bigint => (count < 0n ? -count : count);

const MONTH_UNITS: readonly (readonly [string, bigint])[] = [['y', 12n], ['mo', 1n]];
const NANO_UNITS: readonly (readonly [string, bigint])[] = [['h', 3_600_000_000_000n], ['m', 60_000_000_000n], ['s', 1_000_000_000n], ['ms', 1_000_000n], ['us', 1_000n], ['ns', 1n]];

function inUnits(count: bigint, units: readonly (readonly [string, bigint])[]): string {
  let left = count;
  return units.map(([unit, worth]) => {
    const whole = left / worth;
    left %= worth;
    return whole === 0n ? '' : `${whole}${unit}`;
  }).join('');
}

function duration(value: Buffer): string {
  const body = new CassandraBody(value);
  const parts = [vint(body), vint(body), vint(body)].map(zigzag);
  insist(body.left === 0);
  const [months, days, nanos] = parts.map(size);
  const text = inUnits(months, MONTH_UNITS) + inUnits(days, [['d', 1n]]) + inUnits(nanos, NANO_UNITS);
  return quoted(parts.some((part) => part < 0n) ? `-${text}` : text || '0s');
}

const ofLength = (length: number, write: Written): Written => (value, budget) => {
  insist(value.length === length);
  return write(value, budget);
};
const plain = (name: string, write: Written): CassandraType => ({ name, write, plain: true });
/** A type of one length, which a vector does not repeat. */
const fixed = (name: string, length: number, write: Written): CassandraType => ({ ...plain(name, ofLength(length, write)), size: length });
/** Of one length too, but a vector writes it before each element (measured on 5.0). */
const sized = (name: string, length: number, write: Written): CassandraType => plain(name, ofLength(length, write));
const textual = (name: string, write: Written): CassandraType => ({ ...plain(name, write), mayBeEmpty: true });

const whole: Written = (value) => signed(value).toString();
const utf8: Written = (value) => (isUtf8(value) ? quoted(value.toString('utf8')) : base64(value));

/** The types of one name, by their code in the protocol and by the class of the server, which names them inside a type that version 4 has no code for. */
const SIMPLE: readonly (readonly [number, string, CassandraType])[] = [
  [0x01, 'AsciiType', textual('ascii', utf8)],
  [0x02, 'LongType', fixed('bigint', 8, whole)],
  [0x03, 'BytesType', textual('blob', (value) => quoted(`0x${value.toString('hex')}`))],
  [0x04, 'BooleanType', fixed('boolean', 1, (value) => String(value[0] !== 0))],
  [0x05, 'CounterColumnType', sized('counter', 8, whole)],
  [0x06, 'DecimalType', plain('decimal', unlessHuge(decimal))],
  [0x07, 'DoubleType', fixed('double', 8, (value) => finite(value.readDoubleBE(), String))],
  [0x08, 'FloatType', fixed('float', 4, (value) => finite(value.readFloatBE(), shortFloat))],
  [0x09, 'Int32Type', fixed('int', 4, whole)],
  [0x0b, 'TimestampType', fixed('timestamp', 8, timestamp)],
  [0x0c, 'UUIDType', fixed('uuid', 16, uuid)],
  [0x0d, 'UTF8Type', textual('text', utf8)],
  [0x0e, 'IntegerType', plain('varint', unlessHuge(whole))],
  [0x0f, 'TimeUUIDType', fixed('timeuuid', 16, uuid)],
  [0x10, 'InetAddressType', plain('inet', inet)],
  [0x11, 'SimpleDateType', sized('date', 4, date)],
  [0x12, 'TimeType', sized('time', 8, time)],
  [0x13, 'ShortType', sized('smallint', 2, whole)],
  [0x14, 'ByteType', sized('tinyint', 1, whole)],
  [0x15, 'DurationType', plain('duration', duration)],
];
const BY_CODE: ReadonlyMap<number, CassandraType> = new Map(SIMPLE.map(([code, , type]) => [code, type]));
const BY_CLASS: ReadonlyMap<string, CassandraType> = new Map(SIMPLE.map(([, name, type]) => [name, type]));

function countOf(body: CassandraBody): number {
  const count = body.int();
  insist(count >= 0 && count <= body.left / 4);
  return count;
}

/** The elements of a collection, each with its length before it. */
function listed(value: Buffer, write: (body: CassandraBody) => string): string {
  const body = new CassandraBody(value);
  const items = Array.from({ length: countOf(body) }, () => write(body));
  insist(body.left === 0);
  return items.join(',');
}

const listOf = (name: string, element: CassandraType): CassandraType => ({
  name: `${name}<${element.name}>`,
  write: (value, budget) => `[${listed(value, (body) => writtenValue(element, body.bytes(), budget))}]`,
});

/** The JSON of a plain value as a name in an object: a number stands in quotes there. */
const asName = (json: string): string => (json.startsWith('"') ? json : quoted(json));

/** An object, or a list of pairs when a key is a collection itself. */
function mapOf(key: CassandraType, value: CassandraType): CassandraType {
  const pair = (body: CassandraBody, budget: ValueBudget): readonly [string, string] => [writtenValue(key, body.bytes(), budget), writtenValue(value, body.bytes(), budget)];
  return {
    name: `map<${key.name}, ${value.name}>`,
    write: key.plain === true
      ? (bytes, budget) => `{${listed(bytes, (body) => pair(body, budget).map((json, at) => (at === 0 ? asName(json) : json)).join(':'))}}`
      : (bytes, budget) => `[${listed(bytes, (body) => `[${pair(body, budget).join(',')}]`)}]`,
  };
}

/** The parts of a tuple or of an own type. The last ones are missing in a value that is older than they are. */
function partsOf(value: Buffer, types: readonly CassandraType[], budget: ValueBudget): readonly string[] {
  const body = new CassandraBody(value);
  const parts = types.map((type) => writtenValue(type, body.left === 0 ? null : body.bytes(), budget));
  insist(body.left === 0);
  return parts;
}

const tupleOf = (types: readonly CassandraType[]): CassandraType => ({
  name: `tuple<${types.map(({ name }) => name).join(', ')}>`,
  write: (value, budget) => `[${partsOf(value, types, budget).join(',')}]`,
});

type Field = readonly [string, CassandraType];

function ownType(name: string, fields: readonly Field[]): CassandraType {
  const names = fields.map(([field]) => quoted(field));
  const types = fields.map(([, type]) => type);
  const length = names.join('').length;
  return {
    name,
    write: (value, budget) => {
      budget.spendNames(length);
      return `{${partsOf(value, types, budget).map((json, at) => `${names[at]}:${json}`).join(',')}}`;
    },
  };
}

function vectorOf(element: CassandraType, count: number): CassandraType {
  const taken = (body: CassandraBody): Buffer => body.take(element.size ?? Number(vint(body)));
  return {
    name: `vector<${element.name}, ${count}>`,
    size: element.size === undefined ? undefined : element.size * count,
    write: (value, budget) => {
      const body = new CassandraBody(value);
      insist(count <= value.length);
      const items = Array.from({ length: count }, () => writtenValue(element, taken(body), budget));
      insist(body.left === 0);
      return `[${items.join(',')}]`;
    },
  };
}

function manyOf<T>(body: CassandraBody, one: () => T): T[] {
  return Array.from({ length: body.short() }, one);
}

/** The types that hold others, by their code. */
const NESTED: ReadonlyMap<number, (body: CassandraBody, depth: number) => CassandraType> = new Map([
  [0x00, (body) => typeOfClass(body.text())],
  [0x20, (body, depth) => listOf('list', typeOf(body, depth))],
  [0x21, (body, depth) => mapOf(typeOf(body, depth), typeOf(body, depth))],
  [0x22, (body, depth) => listOf('set', typeOf(body, depth))],
  [0x30, (body, depth) => ownType([body.text(), body.text()].join('.'), manyOf(body, () => [body.text(), typeOf(body, depth)] as const))],
  [0x31, (body, depth) => tupleOf(manyOf(body, () => typeOf(body, depth)))],
]);

/** The type that stands next in the description of a column. */
export function typeOf(body: CassandraBody, depth = 0): CassandraType {
  insist(depth <= MAX_DEPTH, 'too-large');
  const code = body.short();
  const type = BY_CODE.get(code) ?? NESTED.get(code)?.(body, depth + 1);
  insist(type !== undefined); // what follows an unknown code cannot be told from the next column
  return type as CassandraType;
}

/** One word of a class name: `VectorType ( FloatType , 3 )`. The fields of an own type stand as `<name in hex>:<class>`. */
interface ClassName {
  readonly word: string;
  readonly inside: readonly ClassName[];
}

const PACKAGE = 'org.apache.cassandra.db.marshal.';
const CLASS_WORD = /\s*([\w.$:-]+|[(),])\s*/y;

/** The names and signs of `text`, the last one first, so that taking the next one off does not move all the others. `undefined` when something else stands in it. */
function wordsIn(text: string): string[] | undefined {
  const words: string[] = [];
  const word = new RegExp(CLASS_WORD);
  let end = 0;
  for (let found = word.exec(text); found !== null; found = word.exec(text)) {
    words.push(found[1]);
    end = word.lastIndex;
  }
  return end === text.length ? words.reverse() : undefined;
}

const nextWord = (words: string[]): string => {
  insist(words.length > 0);
  return words.pop() as string;
};

/** Takes the next name off `words`, with what stands in its brackets. */
function className(words: string[], depth = 0): ClassName {
  insist(depth <= MAX_DEPTH, 'too-large');
  return { word: nextWord(words).replace(PACKAGE, ''), inside: words.at(-1) === '(' ? inBrackets(words, depth + 1) : [] };
}

function inBrackets(words: string[], depth: number): readonly ClassName[] {
  const inside: ClassName[] = [];
  for (let sign = nextWord(words); sign !== ')'; sign = nextWord(words)) {
    insist(sign === (inside.length === 0 ? '(' : ','));
    inside.push(className(words, depth));
  }
  return inside;
}

type Inner = readonly (CassandraType | undefined)[];
const allKnown = (types: Inner): types is readonly CassandraType[] => !types.includes(undefined);

/** A type made of `count` others, or of any number of them. */
const made = (count: number | undefined, make: (types: readonly CassandraType[]) => CassandraType) => ({ inside }: ClassName): CassandraType | undefined => {
  const types = inside.map(ofClass);
  return (count ?? types.length) === types.length && allKnown(types) ? make(types) : undefined;
};

const fromHex = (hex: string): string => Buffer.from(hex, 'hex').toString('utf8');

/** `UserType(keyspace,<name>,<field>:<class>,…)`, the names in hex. */
function ownOfClass({ inside }: ClassName): CassandraType | undefined {
  insist(inside.length > 1);
  const [keyspace, name, ...fields] = inside;
  const parts = fields.map(({ word, inside }) => ({ name: fromHex(word.split(':')[0]), type: ofClass({ word: word.slice(word.indexOf(':') + 1).replace(PACKAGE, ''), inside }) }));
  const types = parts.map(({ type }) => type);
  return allKnown(types) ? ownType(`${keyspace.word}.${fromHex(name.word)}`, parts.map((part, at) => [part.name, types[at]])) : undefined;
}

function vectorOfClass({ inside }: ClassName): CassandraType | undefined {
  insist(inside.length === 2 && /^\d{1,9}$/.test(inside[1].word));
  const type = ofClass(inside[0]);
  return type === undefined ? undefined : vectorOf(type, Number(inside[1].word));
}

const CLASSES: ReadonlyMap<string, (name: ClassName) => CassandraType | undefined> = new Map([
  ['FrozenType', made(1, ([type]) => type)],
  ['ListType', made(1, ([type]) => listOf('list', type))],
  ['SetType', made(1, ([type]) => listOf('set', type))],
  ['MapType', made(2, ([key, value]) => mapOf(key, value))],
  ['TupleType', made(undefined, tupleOf)],
  ['UserType', ownOfClass],
  ['VectorType', vectorOfClass],
]);

const ofClass = (name: ClassName): CassandraType | undefined => BY_CLASS.get(name.word) ?? CLASSES.get(name.word)?.(name);

function wholeClass(words: string[]): CassandraType | undefined {
  const name = className(words);
  return words.length === 0 ? ofClass(name) : undefined;
}

/** A type that version 4 of the protocol has no code for comes as the class of the server. One that is not known here is shown as its bytes. */
function typeOfClass(text: string): CassandraType {
  const words = wordsIn(text);
  return (words === undefined ? undefined : wholeClass(words)) ?? unknown(text);
}
