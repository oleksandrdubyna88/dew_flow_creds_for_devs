import { type DbLink, DbLinkError, insist } from './dbLink';

/** One connection to a server that speaks HTTP/1.1, a database or a cloud storage: a request out, its answer in (issue #519, steps 3 and 4). Pure. It follows no redirect and asks for no compression. */

/** All of one answer. An agent is shown 256 KB of it at most. */
export const MAX_BODY = 4 * 1024 * 1024;
const MAX_LINE = 16 * 1024;
const MAX_HEADERS = 200;
/** How many times a server may say "go on waiting" (1xx) before its answer. */
const MAX_INTERIM = 5;
/** What one chunk may cost beside its bytes: a server must not fill the memory with chunks of one byte, nor with words beside their lengths. */
const CHUNK_COST = 64;

export interface HttpRequest {
  readonly method: string;
  /** What stands in the first line: built from checked parts, never an agent's own text. */
  readonly target: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Buffer;
  /** The most bytes its answer may have. */
  readonly atMost?: number;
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

/** HTTP Basic ends the user at the first ":", and has no place for a control character. */
export const fitsBasicUser = (user: string): boolean => !/[:\p{Cc}]/u.test(user);

/** What HTTP calls a token. A blank or a line end in a name or a method would begin another header, or another request. */
const isToken = (text: string): boolean => /^[\w!#$%&'*+.^`|~-]+$/.test(text);

/** The length is ours, so no body may be written in another way beside it. */
const isHeader = ([name, value]: readonly [string, string]): boolean => isToken(name) && name.toLowerCase() !== 'transfer-encoding' && fitsHeader(value);

const canBeSent = (method: string, target: string, lines: readonly (readonly [string, string])[]): boolean => isToken(method) && /^\/[!-~]*$/.test(target) && lines.every(isHeader);

/** Each name once, whatever its case, and the last one wins: two hosts or two lengths are the way to make two readers see two requests. */
const onceEach = (lines: readonly (readonly [string, string])[]): readonly (readonly [string, string])[] => [...new Map(lines.map((line) => [line[0].toLowerCase(), line])).values()];

function written({ method, target, headers = {}, body = Buffer.alloc(0) }: HttpRequest): Buffer {
  const lines = onceEach([['Host', 'localhost'], ...Object.entries(headers), ['Content-Length', String(body.length)]]);
  if (!canBeSent(method, target, lines)) {
    throw new Error('a request holds a character that cannot be sent');
  }
  return Buffer.concat([Buffer.from([`${method} ${target} HTTP/1.1`, ...lines.map(([name, value]) => `${name}: ${value}`), '', ''].join('\r\n'), 'latin1'), body]);
}

type Headers = Map<string, string>;

const text = async (link: DbLink): Promise<string> => (await link.takeLine(MAX_LINE)).toString('latin1');

function headerIn(line: string): readonly [string, string] {
  const [, name, value] = /^([!#$%&'*+.^_`|~\w-]+):[ \t]*(.*)$/.exec(line) ?? [];
  insist(name !== undefined);
  return [name.toLowerCase(), value.trimEnd()];
}

const joined = (held: string | undefined, value: string): string => (held === undefined ? value : `${held}, ${value}`);

/** Adds to `headers`: what stands after the last chunk belongs to the same answer. */
async function headersFrom(link: DbLink, headers = new Map<string, string>()): Promise<Map<string, string>> {
  let left = MAX_HEADERS;
  for (let line = await text(link); line !== ''; line = await text(link)) {
    const [name, value] = headerIn(line);
    left -= 1; // a name that comes again and again does not make the map larger
    insist(left >= 0 && !isDoubled(headers, name));
    headers.set(name, joined(headers.get(name), value));
  }
  return headers;
}

const FRAMING: readonly string[] = ['content-length', 'transfer-encoding'];

/** Two lengths of one body are the way to make two readers see two answers. */
const isDoubled = (headers: Headers, name: string): boolean => FRAMING.includes(name) && headers.has(name);

function lengthOf(digits: string, base: 10 | 16, atMost: number): number {
  insist((base === 10 ? /^\d{1,15}$/ : /^[0-9a-f]{1,12}$/i).test(digits));
  const length = Number.parseInt(digits, base);
  insist(length <= atMost, 'too-large');
  return length;
}

async function chunked(link: DbLink, headers: Headers, atMost: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let left = atMost;
  for (let size = await chunkSize(link, left); size > 0; size = await chunkSize(link, left)) {
    left -= size + CHUNK_COST;
    insist(left >= 0, 'too-large');
    chunks.push(await link.take(size));
    insist((await text(link)) === '');
  }
  await headersFrom(link, headers); // a server that fails late can say so here
  return Buffer.concat(chunks);
}

const chunkSize = async (link: DbLink, atMost: number): Promise<number> => lengthOf((await link.takeLine(CHUNK_COST)).toString('latin1').split(';')[0].trim(), 16, atMost);

const NO_BODY: readonly number[] = [204, 304];

/** Such an answer may still name a length: that of the body it does not send. Waiting for those bytes would never end. */
const hasNoBody = (method: string, status: number): boolean => method === 'HEAD' || NO_BODY.includes(status);

async function bodyOf(link: DbLink, status: number, headers: Headers, atMost: number): Promise<Buffer> {
  const encoding = headers.get('transfer-encoding');
  if (encoding !== undefined) {
    insist(encoding.toLowerCase() === 'chunked' && !headers.has('content-length'));
    return chunked(link, headers, atMost);
  }
  const length = headers.get('content-length');
  return length === undefined ? withoutLength(link, status, atMost) : link.take(lengthOf(length, 10, atMost));
}

/** Such an answer ends where the connection ends, and a cut one looks the same: good enough for the words of an error, never for a success. */
async function withoutLength(link: DbLink, status: number, atMost: number): Promise<Buffer> {
  insist(status >= 300, 'closed');
  return link.takeRest(atMost);
}

const saysClose = (headers: Headers): boolean => /\bclose\b/i.test(headers.get('connection') ?? '');

const isLast = (version: string, headers: Headers): boolean => version === '0' || saysClose(headers) || !FRAMING.some((name) => headers.has(name));

interface Head {
  readonly version: string;
  readonly status: number;
  readonly headers: Headers;
}

async function headFrom(link: DbLink): Promise<Head> {
  const [, version, code] = /^HTTP\/1\.([01]) ([1-5]\d\d)(?: .*)?$/.exec(await text(link)) ?? [];
  insist(code !== undefined && code !== '101'); // nobody asked for another protocol
  return { version, status: Number(code), headers: await headersFrom(link) };
}

/** The head of the answer itself: one with 1xx only says that it is still to come. */
async function finalHead(link: DbLink): Promise<Head> {
  for (let left = MAX_INTERIM; left >= 0; left -= 1) {
    const head = await headFrom(link);
    if (head.status >= 200) {
      return head;
    }
  }
  throw new DbLinkError('not-the-protocol');
}

export async function askHttp(link: DbLink, request: HttpRequest): Promise<HttpAnswer> {
  link.send(written(request));
  const { version, status, headers } = await finalHead(link);
  const body = hasNoBody(request.method, status) ? Buffer.alloc(0) : await bodyOf(link, status, headers, request.atMost ?? MAX_BODY);
  return { status, headers, body, last: isLast(version, headers) };
}

/** The question that comes before the login. What follows its answer unasked would be read as the answer to the query, so nothing may. */
export async function greetHttp(link: DbLink, target: string, atMost: number): Promise<HttpAnswer> {
  const answer = await askHttp(link, { method: 'GET', target, atMost });
  insist(link.isEmpty());
  return answer;
}
