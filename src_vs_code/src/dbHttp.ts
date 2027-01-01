import { type DbLink, insist } from './dbLink';

/** One connection to a database that speaks HTTP/1.1: a request out, its answer in (issue #519, step 3). Pure. It follows no redirect and asks for no compression. */

/** All of one answer. An agent is shown 256 KB of it at most. */
const MAX_BODY = 4 * 1024 * 1024;
const MAX_LINE = 16 * 1024;
const MAX_HEADERS = 200;

export interface HttpRequest {
  readonly method: string;
  /** What stands in the first line: built from checked parts, never an agent's own text. */
  readonly target: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Buffer;
}

export interface HttpAnswer {
  readonly status: number;
  /** By the name in small letters; the values of a name that came more than once, with a comma between them. */
  readonly headers: ReadonlyMap<string, string>;
  readonly body: Buffer;
  /** The server ends the connection after this answer. */
  readonly last: boolean;
}

/** Visible ASCII, with spaces only inside: what a header carries without a change. */
export const fitsHeader = (value: string): boolean => /^(?:[!-~](?:[ -~]*[!-~])?)?$/.test(value);

const canBeSent = (target: string, lines: readonly (readonly [string, string])[]): boolean => /^\/[!-~]*$/.test(target) && lines.every(([, value]) => fitsHeader(value));

function written({ method, target, headers, body }: Required<HttpRequest>): Buffer {
  const lines = Object.entries({ Host: 'localhost', ...headers, 'Content-Length': String(body.length) });
  if (!canBeSent(target, lines)) {
    throw new Error('a request holds a character that cannot be sent');
  }
  return Buffer.concat([Buffer.from([`${method} ${target} HTTP/1.1`, ...lines.map(([name, value]) => `${name}: ${value}`), '', ''].join('\r\n'), 'latin1'), body]);
}

type Headers = ReadonlyMap<string, string>;

const text = async (link: DbLink): Promise<string> => (await link.takeLine(MAX_LINE)).toString('latin1');

function headerIn(line: string): readonly [string, string] {
  const [, name, value] = /^([!#$%&'*+.^_`|~\w-]+):[ \t]*(.*)$/.exec(line) ?? [];
  insist(name !== undefined);
  return [name.toLowerCase(), value.trimEnd()];
}

async function headersFrom(link: DbLink): Promise<Headers> {
  const headers = new Map<string, string>();
  let left = MAX_HEADERS;
  for (let line = await text(link); line !== ''; line = await text(link)) {
    const [name, value] = headerIn(line);
    left -= 1;
    insist(left >= 0 && !isDoubled(headers, name));
    headers.set(name, headers.has(name) ? `${headers.get(name)}, ${value}` : value);
  }
  return headers;
}

const FRAMING: readonly string[] = ['content-length', 'transfer-encoding'];

/** Two lengths of one body are the way to make two readers see two answers. */
const isDoubled = (headers: Headers, name: string): boolean => FRAMING.includes(name) && headers.has(name);

function lengthOf(digits: string, base: 10 | 16): number {
  insist((base === 10 ? /^\d{1,15}$/ : /^[0-9a-f]{1,12}$/i).test(digits));
  const length = Number.parseInt(digits, base);
  insist(length <= MAX_BODY, 'too-large');
  return length;
}

async function chunked(link: DbLink): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let left = MAX_BODY;
  for (let size = await chunkSize(link); size > 0; size = await chunkSize(link)) {
    left -= size;
    insist(left >= 0, 'too-large');
    chunks.push(await link.take(size));
    insist((await text(link)) === '');
  }
  await headersFrom(link); // the trailer
  return Buffer.concat(chunks);
}

const chunkSize = async (link: DbLink): Promise<number> => lengthOf((await text(link)).split(';')[0].trim(), 16);

const NO_BODY: readonly number[] = [204, 304];

async function bodyOf(link: DbLink, status: number, headers: Headers): Promise<Buffer> {
  const encoding = headers.get('transfer-encoding');
  if (encoding !== undefined) {
    insist(encoding.toLowerCase() === 'chunked' && !headers.has('content-length'));
    return chunked(link);
  }
  const length = headers.get('content-length');
  return length === undefined ? withoutLength(link, status) : link.take(lengthOf(length, 10));
}

const withoutLength = (link: DbLink, status: number): Promise<Buffer> => (NO_BODY.includes(status) ? Promise.resolve(Buffer.alloc(0)) : link.takeRest(MAX_BODY));

const saysClose = (headers: Headers): boolean => /\bclose\b/i.test(headers.get('connection') ?? '');

const isLast = (version: string, headers: Headers): boolean => version === '0' || saysClose(headers) || !FRAMING.some((name) => headers.has(name));

export async function askHttp(link: DbLink, request: HttpRequest): Promise<HttpAnswer> {
  link.send(written({ headers: {}, body: Buffer.alloc(0), ...request }));
  const [, version, code] = /^HTTP\/1\.([01]) ([2-5]\d\d)(?: .*)?$/.exec(await text(link)) ?? [];
  insist(code !== undefined);
  const headers = await headersFrom(link);
  const status = Number(code);
  return { status, headers, body: await bodyOf(link, status, headers), last: isLast(version, headers) };
}
