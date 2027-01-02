import { type CassandraBody, type CassandraReply, CASSANDRA_OP } from './cassandraWire';
import { type CassandraType, ValueBudget, typeOf, writtenValue } from './cassandraValues';
import { insist } from './dbLink';

/** An answer of Cassandra as the text an agent reads (issue #519, step 3). Pure. */

export interface CassandraText {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export const cassandraFailure = (said: string): CassandraText => ({ exitCode: 1, stdout: '', stderr: said });

const CODES: ReadonlyMap<number, string> = new Map([
  [0x0000, 'Server error'], [0x000a, 'Protocol error'], [0x0100, 'Authentication error'], [0x1000, 'Unavailable'], [0x1001, 'Overloaded'], [0x1002, 'The node is starting'],
  [0x1003, 'Truncate error'], [0x1100, 'Write timeout'], [0x1200, 'Read timeout'], [0x1300, 'Read failure'], [0x1400, 'Function failure'], [0x1500, 'Write failure'],
  [0x2000, 'Syntax error'], [0x2100, 'Unauthorized'], [0x2200, 'Invalid request'], [0x2300, 'Configuration error'], [0x2400, 'Already exists'], [0x2500, 'Unprepared'],
]);

/** The write was sent to the replicas, and too few of them said that it is done. */
const MAYBE_WRITTEN: ReadonlySet<number> = new Set([0x1100, 0x1500]);

export interface CassandraFault {
  /** The kind of the error in words, with nothing from the server in it. */
  readonly kind: string;
  /** With the server's own text. */
  readonly said: string;
}

/** What some errors carry after the text repeats it in numbers, and is left unread. */
export function faultOf(body: CassandraBody): CassandraFault {
  const code = body.int();
  const kind = CODES.get(code) ?? `Error 0x${(code >>> 0).toString(16).padStart(4, '0')}`;
  const said = `${kind}: ${body.text()}`;
  return { kind, said: MAYBE_WRITTEN.has(code) ? `${said.replace(/\.$/, '')}. The write may have been done all the same.` : said };
}

interface Column {
  readonly name: string;
  readonly type: CassandraType;
}

const ROWS = { oneTable: 0x01, more: 0x02, noColumns: 0x04 } as const;
const has = (flags: number, flag: number): boolean => (flags & flag) !== 0;

/** The server says it of a page that is full, also when nothing follows. */
const MORE = 'There can be more rows than these. To read on, select the key columns too, keep the conditions, and ask for what comes after the last row. First in its partition: AND <last clustering column> > <its value>, or < where the statement sorts it DESC, with every clustering column before it = <its value>. When no more rows come, leave the last column out and do the same with the one before it, up to the first. Only then go to the next partitions: WHERE token(<partition key>) > token(<its value>).';

function skipTable(body: CassandraBody): void {
  body.text();
  body.text();
}

function columnsOf(body: CassandraBody, flags: number, count: number): readonly Column[] {
  const oneTable = has(flags, ROWS.oneTable);
  if (oneTable) {
    skipTable(body);
  }
  return Array.from({ length: count }, () => {
    if (!oneTable) {
      skipTable(body);
    }
    return { name: body.text(), type: typeOf(body) };
  });
}

/** Lists and not objects, because two columns may have one name. The shape is that of ClickHouse's `JSONCompact`. */
function rows(body: CassandraBody): CassandraText {
  const flags = body.int();
  const count = countOf(body);
  insist(!has(flags, ROWS.noColumns) && count <= body.left);
  const more = has(flags, ROWS.more);
  if (more) {
    body.bytes(); // where the next page would begin
  }
  const columns = columnsOf(body, flags, count);
  const data = dataOf(body, columns);
  const meta = columns.map(({ name, type }) => JSON.stringify({ name, type: type.name }));
  return { exitCode: 0, stdout: `{"meta":[${meta.join(',')}],"data":[${data.join(',\n')}],"rows":${data.length}}\n`, stderr: more ? MORE : '' };
}

function countOf(body: CassandraBody): number {
  const count = body.int();
  insist(count >= 0);
  return count;
}

function dataOf(body: CassandraBody, columns: readonly Column[]): readonly string[] {
  const count = countOf(body);
  const budget = new ValueBudget();
  budget.spend(count); // rows without a column take no bytes
  return Array.from({ length: count }, () => `[${columns.map(({ type }) => writtenValue(type, body.bytes(), budget)).join(',')}]`);
}

  // eslint-disable-next-line no-restricted-syntax -- the answer for an agent, never markup
const done = (more: Readonly<Record<string, string>> = {}): CassandraText => ({ exitCode: 0, stdout: `${JSON.stringify({ ok: true, ...more })}\n`, stderr: '' });

const ONLY_HERE = 'Each statement has a connection of its own, so USE has no effect on the next one. Write the keyspace before the name of the table.';

/** A function or an aggregate has its arguments after its name, a keyspace has no name of its own. */
function schemaChange(body: CassandraBody): CassandraText {
  const [change, target, keyspace] = [body.text(), body.text(), body.text()];
  return done({ change, target, keyspace, ...(body.left === 0 ? {} : { name: body.text() }) });
}

const RESULTS: ReadonlyMap<number, (body: CassandraBody) => CassandraText> = new Map([
  [1, () => done()],
  [2, rows],
  [3, (body) => ({ ...done({ keyspace: body.text() }), stderr: ONLY_HERE })],
  [5, schemaChange],
]);

function resultOf(body: CassandraBody): CassandraText {
  const read = RESULTS.get(body.int());
  insist(read !== undefined);
  return (read as (body: CassandraBody) => CassandraText)(body);
}

const withWarnings = (text: CassandraText, warnings: readonly string[]): CassandraText => ({ ...text, stderr: [text.stderr, ...warnings].filter((line) => line !== '').join('\n') });

export function cassandraText({ op, body, warnings }: CassandraReply): CassandraText {
  insist(op === CASSANDRA_OP.result || op === CASSANDRA_OP.error);
  return withWarnings(op === CASSANDRA_OP.error ? cassandraFailure(faultOf(body).said) : resultOf(body), warnings);
}
