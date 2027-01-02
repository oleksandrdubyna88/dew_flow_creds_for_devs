import { type S3Ask, signedForS3 } from './awsSigV4';
import type { CloudCall, CloudClient, CloudCommand, CloudEnd } from './cloudClient';
import { ALL, type S3Store, cloudHost, isScopeName } from './cloudStore';
import { type ByteRange, LEADS_OUT, MAX_TEXT, asWord, askedRange, fewerNames, shownType, staysInside, textEnd } from './cloudText';
import { type CloudOption, type CloudRefusal, type CloudWords, cloudWords, splitName } from './cloudWords';
import { type XmlElement, childrenOf, readXml, textOf } from './cloudXml';
import type { HttpAnswer } from './dbHttp';
import { DbLinkError, insist } from './dbLink';

/**
 * Amazon S3 for an agent: it lists, looks at an object and reads its text (issue #519, step 4). Pure.
 *
 * <p>The body of an error is never passed on: for a wrong signature S3 repeats the signed request there, the session token included.</p>
 */

type Call = CloudCall<S3Store>;

const failure = (stderr: string): CloudEnd => ({ exitCode: 1, stdout: '', stderr });
const success = (stdout: string, stderr: string): CloudEnd => ({ exitCode: 0, stdout, stderr });

/** One signed request. The account of the owner belongs to a bucket, so the list of all buckets goes without it. */
function send({ store, ask, now }: Call, asked: S3Ask): Promise<HttpAnswer> {
  const host = cloudHost(store);
  const owner: Readonly<Record<string, string>> = store.owner === undefined || asked.path === '/' ? {} : { 'x-amz-expected-bucket-owner': store.owner };
  return ask(host, signedForS3({ ...asked, headers: { ...asked.headers, ...owner } }, { ...store, host }, now()));
}

// ---- Errors ----

const SENTENCES: Readonly<Record<number, string>> = {
  301: 'The bucket is in another region than the one of this entry.',
  307: 'Amazon S3 sends the request to another place for now, as it does for a new bucket. Try again later, or check the region of the entry.',
  400: 'Amazon S3 did not take the request. The region of the entry can be wrong, or its session token has expired.',
  403: 'Amazon S3 did not allow it. The key of the entry can be wrong or lack this right, or the bucket belongs to another account.',
  404: 'Amazon S3 has no bucket or no object of this name.',
  412: 'The object is not in the state that was asked for.',
  416: 'The range begins after the end of the object. HEAD shows its size.',
  429: 'Amazon S3 is asked too often. Try again later.',
  503: 'Amazon S3 is asked too often. Try again later.',
};

const CODE = /^[A-Za-z]{1,64}$/;
/** No wider shape: a key, a token or a signature that a server repeats would fit. */
const REQUEST_ID = /^[A-Z0-9]{16}$/;

/** An error that is no XML has no code: that of a HEAD has no body at all. */
function errorIn(body: Buffer): XmlElement | undefined {
  try {
    return readXml(body.toString('utf8'));
  } catch (error) {
    if (error instanceof DbLinkError) {
      return undefined;
    }
    throw error;
  }
}

const detail = (name: string, value: string | undefined, shape: RegExp): readonly string[] => (value !== undefined && shape.test(value) ? [`${name} ${value}`] : []);

function failed({ status, headers, body }: HttpAnswer): CloudEnd {
  const error = errorIn(body);
  const details = [
    `status ${status}`,
    ...detail('code', textOf(error, 'Code'), CODE),
    ...detail('request id', headers.get('x-amz-request-id') ?? textOf(error, 'RequestId'), REQUEST_ID),
  ];
  return failure(`${SENTENCES[status] ?? 'Amazon S3 answered with an error.'} (${details.join(', ')})`);
}

// ---- LIST ----

interface Listing {
  /** What the list is called for the agent. */
  readonly of: string;
  readonly path: string;
  query(most: number): Readonly<Record<string, string>>;
  /** The word that led to this page. */
  readonly after: string | undefined;
  /** The elements that are names, before anything of them is read. */
  namesIn(root: XmlElement): readonly XmlElement[];
  read(root: XmlElement): Page;
}

interface Page {
  readonly lines: readonly string[];
  /** The word to go on with; `undefined` at the end of the list. */
  readonly after: string | undefined;
}

/** The text of a child that must be there and have this shape. */
function must(element: XmlElement | undefined, name: string, shape: RegExp): string {
  const text = textOf(element, name) ?? '';
  insist(shape.test(text));
  return text;
}

const TIME = /^\d{4}-\d\d-\d\dT[\d:.]{5,18}(?:Z|[+-]\d\d:\d\d)$/;
/** A key has 1024 bytes, and three times as many letters when it is encoded. To write a name of any length for the agent would stop the editor. */
const NAME = /^[^]{1,4096}$/;

/** S3 writes a blank as "+" there, and a "+" as %2B. */
function plainName(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll('+', ' '));
  } catch {
    throw new DbLinkError('not-the-protocol');
  }
}

/** S3 gives a word that is not encoded. A list with more names and no word would look like a whole one. */
function tokenIn(root: XmlElement): string | undefined {
  return must(root, 'IsTruncated', /^(?:true|false)$/) === 'true' ? must(root, 'NextContinuationToken', /^[^\p{C}]{1,2048}$/u) : undefined;
}

function objectsIn(root: XmlElement, bucket: string): Page {
  insist(root.name === 'ListBucketResult');
  const written = textOf(root, 'EncodingType') === 'url' ? plainName : String;
  const shown = (element: XmlElement, tag: string): string => asWord(`${bucket}/${written(must(element, tag, NAME))}`);
  const folders = childrenOf(root, 'CommonPrefixes').map((folder) => `folder\t\t${shown(folder, 'Prefix')}`);
  const objects = childrenOf(root, 'Contents').map((object) => [must(object, 'Size', /^\d{1,15}$/), must(object, 'LastModified', TIME), shown(object, 'Key')].join('\t'));
  return { lines: [...folders, ...objects], after: tokenIn(root) };
}

const bucketsOf = (root: XmlElement): readonly XmlElement[] => childrenOf(childrenOf(root, 'Buckets')[0], 'Bucket');

function bucketsIn(root: XmlElement): Page {
  insist(root.name === 'ListAllMyBucketsResult');
  const after = textOf(root, 'ContinuationToken') ? must(root, 'ContinuationToken', /^[^\p{C}]{1,2048}$/u) : undefined;
  return { lines: bucketsOf(root).map((bucket) => `bucket\t${must(bucket, 'CreationDate', TIME)}\t${asWord(must(bucket, 'Name', NAME))}`), after };
}

const going = (after: string | undefined): Readonly<Record<string, string>> => (after === undefined ? {} : { 'continuation-token': after });

/**
 * It goes on with the continuation token and not with `start-after`. The token stands for the place where S3 itself stopped, so a folder that was the last name
 * is not given again, a page that has no name at all still leads on, and the list of buckets has nothing else.
 */
const listingOf = (bucket: string, prefix: string, after: string | undefined): Listing => ({
  of: asWord(`${bucket}/${prefix}`),
  path: `/${bucket}`,
  query: (most) => ({ 'list-type': '2', delimiter: '/', 'encoding-type': 'url', 'max-keys': String(most), prefix, ...going(after) }),
  after,
  namesIn: (root) => [...childrenOf(root, 'CommonPrefixes'), ...childrenOf(root, 'Contents')],
  read: (root) => objectsIn(root, bucket),
});

const listingOfBuckets = (after: string | undefined): Listing => ({
  of: 'the buckets',
  path: '/',
  query: (most) => ({ 'max-buckets': String(most), ...going(after) }),
  after,
  namesIn: bucketsOf,
  read: bucketsIn,
});

const MOST_NAMES = 1000;
/** The fewest that are asked for. So many keys of 1024 bytes fit, whatever signs they have; a page that is still too long is refused. */
const FEW_NAMES = 15;

const UNREADABLE = 'The answer is not a list of Amazon S3 that can be read, so it is not shown.';

/** No more names than were asked for, and not the same page for ever. */
function pageOf(listing: Listing, root: XmlElement, most: number): Page {
  insist(listing.namesIn(root).length <= most);
  const page = listing.read(root);
  insist(page.after === undefined || page.after !== listing.after);
  return page;
}

function pageIn(listing: Listing, body: Buffer, most: number): Page | undefined {
  try {
    return pageOf(listing, readXml(body.toString('utf8')), most);
  } catch (error) {
    if (error instanceof DbLinkError) {
      return undefined;
    }
    throw error;
  }
}

function listEnd({ of }: Listing, page: Page | undefined): CloudEnd {
  if (page === undefined) {
    return failure(UNREADABLE);
  }
  const { lines, after } = page;
  const more = after === undefined ? 'This is the end of the list.' : `There are more. To go on, send the same command with after=${asWord(after)}`;
  return success(lines.map((line) => `${line}\n`).join(''), `${lines.length} names of ${of}. ${more}`);
}

const isTooLong = ({ stdout }: CloudEnd): boolean => Buffer.byteLength(stdout) > MAX_TEXT;

/** An answer that is longer than an agent is shown would lose names, and the next page would not bring them: it is asked for again with fewer names. */
async function list(call: Call, listing: Listing, most = MOST_NAMES): Promise<CloudEnd> {
  const answer = await send(call, { method: 'GET', path: listing.path, query: listing.query(most) });
  if (answer.status !== 200) {
    return failed(answer);
  }
  const end = listEnd(listing, pageIn(listing, answer.body, most));
  return isTooLong(end) ? shorter(call, listing, most, end.stdout) : end;
}

const shorter = (call: Call, listing: Listing, most: number, page: string): CloudEnd | Promise<CloudEnd> =>
  most > FEW_NAMES ? list(call, listing, Math.max(FEW_NAMES, fewerNames(page))) : failure(UNREADABLE);

// ---- HEAD and GET ----

/** The headers that are passed on, and the shape of each: what somebody wrote beside an object is not ours. */
const SHOWN: readonly (readonly [string, string, RegExp])[] = [
  ['size', 'content-length', /^\d{1,15}$/],
  ['etag', 'etag', /^"[0-9a-f]{32}(?:-\d{1,5})?"$/],
  ['changed', 'last-modified', /^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/],
];

async function head(call: Call, path: string): Promise<CloudEnd> {
  const answer = await send(call, { method: 'HEAD', path });
  if (answer.status !== 200) {
    return failed(answer);
  }
  const lines = SHOWN.flatMap(([name, header, shape]) => detail(`${name}:`, answer.headers.get(header), shape));
  return success([...lines, `type: ${shownType(answer.headers)}`, ''].join('\n'), '');
}

const NOT_THE_RANGE = 'The answer is not the range that was asked for, so it is not shown.';

const isGood = (status: number): boolean => status >= 200 && status < 300;

async function get(call: Call, path: string, range: ByteRange): Promise<CloudEnd> {
  const answer = await send(call, { method: 'GET', path, headers: { range: `bytes=${range.from}-${range.to}` } });
  return textEnd(answer, range) ?? (isGood(answer.status) ? failure(NOT_THE_RANGE) : failed(answer));
}

// ---- The command ----

type Parsed = CloudCommand<S3Store> | CloudRefusal;

const FORMS = {
  LIST: 'LIST [<bucket>[/<prefix>]] [after=<word of the last answer>]',
  HEAD: 'HEAD <bucket>/<key>',
  GET: 'GET <bucket>/<key> [bytes=<first>-<last>]',
} as const;
type Verb = keyof typeof FORMS;

const OPTION: Readonly<Record<Verb, CloudOption | undefined>> = { LIST: 'after', HEAD: undefined, GET: 'bytes' };
const CHANGES: readonly string[] = ['PUT', 'INSERT', 'REPLACE', 'MERGE', 'DELETE'];
const ONLY_READS = 'This version only reads Amazon S3 and changes nothing there.';
const ALL_FORMS = `Write one of: ${Object.values(FORMS).join('; ')}.`;
const BAD_BUCKET = 'The name of the bucket, which ends at the first "/", is not one that Amazon S3 allows.';

const refused = (verb: Verb): CloudRefusal => ({ refusal: `Write ${FORMS[verb]}. A name with a blank stands in double quotes, as in JSON.` });

/** The second lock: the caller has compared the bucket with the entry before it asked the person. */
const locked = (scope: string | undefined, work: (call: Call) => Promise<CloudEnd>): CloudCommand<S3Store>['run'] => (call) =>
  call.store.scope === ALL || call.store.scope === scope ? work(call) : Promise.resolve(failure('This entry is for another bucket. Nothing was sent.'));

function listCommand({ names: [name], options }: CloudWords): Parsed {
  const after = options.get('after');
  if (name === undefined) {
    return { gives: 'names', scope: undefined, run: locked(undefined, (call) => list(call, listingOfBuckets(after))) };
  }
  const { scope, key = '' } = splitName(name);
  return isScopeName('s3', scope) ? { gives: 'names', scope, run: locked(scope, (call) => list(call, listingOf(scope, key, after))) } : { refusal: BAD_BUCKET };
}

const inside = (scope: string, key: string): { readonly scope: string } | CloudRefusal => (staysInside(key) ? { scope } : { refusal: LEADS_OUT });

/** The bucket of an object's name, or why it is none. */
function bucketOf(name = '', verb: Verb): { readonly scope: string } | CloudRefusal {
  const { scope, key } = splitName(name);
  if (!key) {
    return refused(verb);
  }
  return isScopeName('s3', scope) ? inside(scope, key) : { refusal: BAD_BUCKET };
}

function headCommand({ names: [name] }: CloudWords): Parsed {
  const bucket = bucketOf(name, 'HEAD');
  return 'refusal' in bucket ? bucket : { gives: 'details', scope: bucket.scope, run: locked(bucket.scope, (call) => head(call, `/${name}`)) };
}

function getCommand({ names: [name], options }: CloudWords): Parsed {
  const bucket = bucketOf(name, 'GET');
  if ('refusal' in bucket) {
    return bucket;
  }
  const range = askedRange(options.get('bytes'));
  return 'refusal' in range ? range : { gives: 'content', scope: bucket.scope, run: locked(bucket.scope, (call) => get(call, `/${name}`, range)) };
}

const COMMANDS: Readonly<Record<Verb, (words: CloudWords) => Parsed>> = { LIST: listCommand, HEAD: headCommand, GET: getCommand };

/** Half of a letter cannot be written in UTF-8, so the name would become another one. */
const isBroken = (words: readonly string[]): boolean => words.some((word) => /\p{Cs}/u.test(word));

const hasOnly = (options: CloudWords['options'], allowed: CloudOption | undefined): boolean => [...options.keys()].every((name) => name === allowed);

const fits = (verb: Verb, { names, options, body = '' }: CloudWords): boolean =>
  [names.length <= 1, hasOnly(options, OPTION[verb]), body.trim() === '', !isBroken([...names, ...options.values()])].every(Boolean);

const isVerb = (verb: string): verb is Verb => Object.hasOwn(FORMS, verb);

const commandOf = (verb: Verb, words: CloudWords): Parsed => (fits(verb, words) ? COMMANDS[verb](words) : refused(verb));

function parse(query: string): Parsed {
  const words = cloudWords(query);
  if ('refusal' in words) {
    return words;
  }
  const { verb } = words;
  return isVerb(verb) ? commandOf(verb, words) : { refusal: CHANGES.includes(verb.toUpperCase()) ? `${ONLY_READS} ${ALL_FORMS}` : ALL_FORMS };
}

export const S3_CLIENT: CloudClient<S3Store> = { parse };
