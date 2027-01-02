import * as assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { test } from 'node:test';
import type { CloudEnd } from '../cloudClient';
import type { S3Store } from '../cloudStore';
import { MAX_TEXT } from '../cloudText';
import type { HttpAnswer, HttpRequest } from '../dbHttp';
import { unreadable } from '../plainText';
import { S3_CLIENT } from '../s3Client';

/** The client of Amazon S3 against a small S3 that checks each signature from the request as it was sent (issue #519, step 4). All names and keys are made up. */

const STORE: S3Store = {
  engine: 's3', region: 'eu-central-1', keyId: 'AKIDMADEUPFORTESTS', secret: 'sentinel/Secret+of=the/entry', token: 'sentinelToken/with+signs==', owner: '123456789012', scope: 'shop-files',
};
const HOST = 's3.eu-central-1.amazonaws.com';

const answer = (status: number, body: Buffer | string = '', headers: Readonly<Record<string, string>> = {}): HttpAnswer => {
  const bytes = Buffer.from(body as string);
  return { status, body: bytes, last: false, headers: new Map(Object.entries({ 'content-length': String(bytes.length), ...headers })) };
};

// ---- A small S3 ----

/** As the server does it: from the bytes of the name that it understood, whatever way they were sent. */
const reencoded = (part: string): string => [...Buffer.from(decodeURIComponent(part))].map((byte) => (/[\w.~-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).padStart(2, '0').toUpperCase()}`)).join('');
const canonicalOf = (target: string): string => {
  const [path, query = ''] = target.split('?');
  return [path.split('/').map(reencoded).join('/'), query.split('&').map((pair) => pair.split('=').map(reencoded).join('=')).sort().join('&')].join('\n');
};

/** Version 4 once more, from the sent lines alone and without the code under test. */
function assertSigned({ method, target, headers = {} }: HttpRequest): void {
  assert.match(target, /^\/[!-~]*$/);
  const sent = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const [, place, names, signature] = /Credential=\w+\/([^,]+),\s?SignedHeaders=([^,]+),\s?Signature=(\w+)$/.exec(sent.get('authorization') ?? '') ?? [];
  assert.deepEqual(names.split(';'), [...sent.keys()].filter((name) => name !== 'authorization').sort(), 'every header is signed');
  assert.equal(sent.get('host'), HOST);
  assert.equal(sent.get('x-amz-security-token'), STORE.token);
  const canonical = [method, canonicalOf(target), ...names.split(';').map((name) => `${name}:${sent.get(name)}`), '', names, sent.get('x-amz-content-sha256')].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', sent.get('x-amz-date'), place, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const key = place.split('/').reduce<string | Buffer>((held, part) => createHmac('sha256', held).update(part).digest(), `AWS4${STORE.secret}`);
  assert.equal(createHmac('sha256', key).update(toSign).digest('hex'), signature);
}

const TIME = '2026-12-30T10:00:00.000Z';
const urlEncoded = (name: string): string => new URLSearchParams({ n: name }).toString().slice(2);
const byBytes = (one: string, other: string): number => Buffer.compare(Buffer.from(one), Buffer.from(other));

/** The keys below a prefix; those with one more "/" are one folder. */
function namesBelow(prefix: string, keys: readonly string[]): readonly string[] {
  const names = keys.filter((key) => key.startsWith(prefix)).map((key) => {
    const end = key.indexOf('/', prefix.length);
    return end < 0 ? key : key.slice(0, end + 1);
  });
  return [...new Set(names)].sort(byBytes);
}

const startOf = (token: string | null): number => (token === null ? 0 : Number(Buffer.from(token, 'base64').toString()));

function listed(names: readonly string[], query: URLSearchParams, pageSize: number): HttpAnswer {
  const all = namesBelow(String(query.get('prefix')), names);
  const from = startOf(query.get('continuation-token'));
  const to = from + Math.min(pageSize, Number(query.get('max-keys')));
  const items = all.slice(from, to).map((name) =>
    names.includes(name)
      ? `<Contents><Key>${urlEncoded(name)}</Key><LastModified>${TIME}</LastModified><ETag>&quot;0a&quot;</ETag><Size>${name.length}</Size></Contents>`
      : `<CommonPrefixes><Prefix>${urlEncoded(name)}</Prefix></CommonPrefixes>`,
  );
  const more = to < all.length ? `<IsTruncated>true</IsTruncated><NextContinuationToken>${Buffer.from(String(to)).toString('base64')}</NextContinuationToken>` : '<IsTruncated>false</IsTruncated>';
  return answer(200, `<?xml version="1.0"?>\n<ListBucketResult xmlns="x"><Name>shop-files</Name><EncodingType>url</EncodingType>${more}${items.join('')}</ListBucketResult>`);
}

const ETAG = '"0a1b2c3d4e5f60718293a4b5c6d7e8f9"';
const ABOUT = { 'content-type': 'text/plain; charset=utf-8', etag: ETAG, 'last-modified': 'Wed, 30 Dec 2026 10:00:00 GMT', 'x-amz-meta-note': 'not-for-agents' };

function object(bytes: Buffer, { method, headers }: HttpRequest): HttpAnswer {
  return method === 'HEAD' ? answer(200, '', { ...ABOUT, 'content-length': String(bytes.length) }) : partOf(bytes, String(headers?.range));
}

function partOf(bytes: Buffer, range: string): HttpAnswer {
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? [];
  const part = bytes.subarray(Number(from), Number(to) + 1);
  return part.length === 0
    ? answer(416, '<Error><Code>InvalidRange</Code></Error>')
    : answer(206, part, { ...ABOUT, 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${bytes.length}` });
}

interface World {
  readonly requests: HttpRequest[];
  ask(query: string, store?: S3Store): Promise<CloudEnd>;
}

/** Objects by `<bucket>/<key>`. */
function world(objects: Readonly<Record<string, Buffer | string>>, pageSize = 1000, answers?: (request: HttpRequest) => HttpAnswer): World {
  const held = new Map(Object.entries(objects).map(([name, body]) => [name, Buffer.from(body as string)]));
  const requests: HttpRequest[] = [];
  const serve = (request: HttpRequest): HttpAnswer => {
    const [path, query] = request.target.split('?');
    const name = path.slice(1).split('/').map(decodeURIComponent).join('/');
    const keys = [...held.keys()].map((one) => one.slice(one.indexOf('/') + 1));
    const bytes = held.get(name);
    return name.includes('/') ? (bytes === undefined ? answer(404) : object(bytes, request)) : listed(keys, new URLSearchParams(query), pageSize);
  };
  return {
    requests,
    ask: (query, store = STORE) => {
      const command = S3_CLIENT.parse(query);
      assert.ok('run' in command, JSON.stringify(command));
      const ask = (host: string, request: HttpRequest): Promise<HttpAnswer> => {
        assert.equal(host, HOST);
        assertSigned(request);
        requests.push(request);
        return Promise.resolve((answers ?? serve)(request));
      };
      return command.run({ store, ask, now: () => new Date('2027-01-02T03:04:05.678Z') });
    },
  };
}

// ---- Names ----

const NAMES = ['a//b', '...', 'x/../y', './z', '%2F', 'a+b', 'a b', 'what?x=1&y', 'имя/файл.txt', "it's(1)!*", 'quote"back\\slash', 'line\nbreak', '/first', '#1', '\u202Egnp.txt', '\u3164', 'a\u00a0b', '\u007f', '\u{e0041}', '\u{13441}'];

test('a key reaches the server byte for byte, signed, and the name that a list shows can be sent back', async () => {
  const w = world(Object.fromEntries(NAMES.map((name) => [`shop-files/${name}`, `text of ${name}`])));
  for (const name of NAMES) {
    const end = await w.ask(`GET ${JSON.stringify(`shop-files/${name}`)}`);
    assert.deepEqual([end.exitCode, end.stdout], [0, `text of ${name}`]);
  }
  for (const name of NAMES) {
    const folder = name.slice(0, name.lastIndexOf('/') + 1);
    const { stdout } = await w.ask(`LIST ${JSON.stringify(`shop-files/${folder}`)}`);
    const shown = stdout.trimEnd().split('\n').map((line) => line.split('\t')[2]);
    assert.deepEqual(shown.flatMap((word) => unreadable(`GET ${word}`, 'query') ?? []), [], 'the check of every query lets it through');
    const read = await Promise.all(shown.filter((word) => !word.replace(/"$/, '').endsWith('/')).map((word) => w.ask(`GET ${word}`)));
    assert.ok(read.some((end) => end.stdout === `text of ${name}`), name);
    assert.doesNotMatch(stdout, /\u202E/, 'a sign that turns the line around is written as its number');
  }
});

// ---- LIST ----

/** Every name, by following `after=` to the end. */
async function followed(w: World, command: string): Promise<string[]> {
  const names: string[] = [];
  for (let after = ''; ; ) {
    const end = await w.ask(`${command}${after}`);
    assert.equal(end.exitCode, 0, end.stderr);
    names.push(...end.stdout.split('\n').slice(0, -1).map((line) => line.split('\t')[2]));
    const [next] = / after=.+$/.exec(end.stderr) ?? [];
    if (next === undefined) {
      return names;
    }
    after = next;
  }
}

test('following after= to the end gives each name and each folder once', async () => {
  const keys = ['a', 'b/1', 'b/2', 'b/3', 'b0', 'c/1', 'c/d/2', 'e', 'ж/1', 'ж/2'];
  const w = world(Object.fromEntries(keys.map((key) => [`shop-files/${key}`, 'x'])), 2);
  assert.deepEqual((await followed(w, 'LIST shop-files')).sort(), ['a', 'b/', 'b0', 'c/', 'e', 'ж/'].map((name) => `shop-files/${name}`).sort());
  assert.deepEqual(await followed(w, 'LIST shop-files/b/'), ['b/1', 'b/2', 'b/3'].map((name) => `shop-files/${name}`));
});

test('a page that is longer than an agent is shown loses no name', async () => {
  const keys = Array.from({ length: 700 }, (_, at) => `${String(at).padStart(4, '0')}-${'n'.repeat(900)}`);
  const w = world(Object.fromEntries(keys.map((key) => [`shop-files/${key}`, 'x'])));
  const first = Buffer.byteLength((await w.ask('LIST shop-files')).stdout);
  assert.ok(first <= MAX_TEXT && first > MAX_TEXT * 0.8, 'the page is as long as it can be');
  assert.equal(w.requests.length, 2);
  assert.deepEqual(await followed(w, 'LIST shop-files'), keys.map((key) => `shop-files/${key}`));
});

test('the list of buckets goes on with its own word, and is for an entry with * alone', async () => {
  const bucket = (name: string): string => `<Bucket><CreationDate>${TIME}</CreationDate><Name>${name}</Name></Bucket>`;
  const w = world({}, 1000, ({ target }) => {
    const isSecond = target.includes('continuation-token=w%2B1%3D');
    return answer(200, `<ListAllMyBucketsResult><Buckets>${bucket(isSecond ? 'second' : 'first')}</Buckets>${isSecond ? '' : '<ContinuationToken>w+1=</ContinuationToken>'}</ListAllMyBucketsResult>`);
  });
  const all = { ...STORE, scope: '*' };
  assert.deepEqual(await followed({ ...w, ask: (query) => w.ask(query, all) }, 'LIST'), ['first', 'second']);
  const sent = w.requests.length;
  assert.equal((await w.ask('LIST')).exitCode, 1);
  assert.equal(w.requests.length, sent);
});

test('a list that cannot be read, or hides that it goes on, is not shown', async () => {
  const row = `<Contents><Key>shown-name</Key><LastModified>${TIME}</LastModified><Size>1</Size></Contents>`;
  const lists = ['not xml shown-name', `<Error><IsTruncated>false</IsTruncated>${row}</Error>`, `<ListBucketResult><IsTruncated>true</IsTruncated>${row}</ListBucketResult>`, `<ListBucketResult>${row}</ListBucketResult>`];
  for (const list of lists) {
    const end = await world({}, 1000, () => answer(200, list)).ask('LIST shop-files');
    assert.equal(end.exitCode, 1, list);
    assert.doesNotMatch(end.stdout + end.stderr, /shown-name/);
  }
});

test('a list with more names than were asked for, a longer one than an agent is shown, or one that leads to itself is refused, and fast', async () => {
  const list = (inside: string): string => `<ListBucketResult><EncodingType>url</EncodingType>${inside}</ListBucketResult>`;
  const folders = (many: number, name = 'a'): string => `<CommonPrefixes><Prefix>${name}</Prefix></CommonPrefixes>`.repeat(many);
  const end = '<IsTruncated>false</IsTruncated>';
  const hostile = [list(`${end}${'<a/>'.repeat(100_000)}${folders(40_000)}`), list(`${end}${folders(15, '\u007f'.repeat(4096))}`), list(`${end}${folders(1, '\u007f'.repeat(4_000_000))}`), list('<IsTruncated>true</IsTruncated><NextContinuationToken>again</NextContinuationToken>')];
  for (const body of hostile) {
    const started = Date.now();
    const got = await world({}, 1000, () => answer(200, body)).ask('LIST shop-files after=again');
    assert.deepEqual([got.exitCode, got.stdout], [1, '']);
    assert.ok(Date.now() - started < 5000, 'it was 5 minutes before');
  }
});

// ---- HEAD and GET ----

test('HEAD shows the size, the type, the ETag and the date, and no other header', async () => {
  const { stdout } = await world({ 'shop-files/a': 'four' }).ask('HEAD shop-files/a');
  assert.equal(stdout, `size: 4\netag: ${ETAG}\nchanged: Wed, 30 Dec 2026 10:00:00 GMT\ntype: text/plain\n`);
});

const nextOf = (end: CloudEnd): string | undefined => / (bytes=\d+-)$/.exec(end.stderr)?.[1];

test('two reads give back a text whose letter stands on the border of 200 KiB', async () => {
  const text = `${'a'.repeat(MAX_TEXT - 1)}жук`;
  const w = world({ 'shop-files/a': text });
  const first = await w.ask('GET shop-files/a bytes=0-999999999');
  assert.equal(nextOf(first), `bytes=${MAX_TEXT - 1}-`);
  const second = await w.ask(`GET shop-files/a ${nextOf(first)}`);
  assert.equal(first.stdout + second.stdout, text);
  assert.equal(nextOf(second), undefined);
  assert.equal(w.requests[0].headers?.range, `bytes=0-${MAX_TEXT - 1}`);
});

test('a range that begins inside a letter names the bytes it really holds, and one shorter than a letter leads on', async () => {
  const w = world({ 'shop-files/a': 'жук😀!' });
  const inside = await w.ask('GET shop-files/a bytes=1-4');
  assert.deepEqual([inside.stdout, nextOf(inside)], ['у', 'bytes=4-']);
  assert.match(inside.stderr, /bytes 2-3\./);
  const short = await w.ask('GET shop-files/a bytes=6-7');
  assert.deepEqual([short.stdout, nextOf(short)], ['', 'bytes=6-']);
  assert.equal((await w.ask('GET shop-files/a bytes=6-')).stdout, '😀!');
});

test('an empty object is an empty answer, and bytes that are no text are not given', async () => {
  const w = world({ 'shop-files/empty': '', 'shop-files/photo': Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'shop-files/cut': Buffer.from([0x61, 0xd0]) });
  assert.deepEqual(await w.ask('GET shop-files/empty'), { exitCode: 0, stdout: '', stderr: 'The object is empty: 0 bytes.' });
  for (const name of ['photo', 'cut']) {
    const end = await w.ask(`GET shop-files/${name}`);
    assert.deepEqual([end.exitCode, end.stdout], [1, '']);
    assert.match(end.stderr, /has \d bytes\. Its type is text\/plain\./);
  }
  assert.equal((await w.ask('GET shop-files/photo bytes=99-')).exitCode, 1);
});

test('a signature that the server repeats as the type of an object is not shown', async () => {
  const signature = 'kJ3sQ0vXbN7yTz5LmWc2RfHd8uEoPaGi4xSqYt6BnVw';
  const { stdout } = await world({}, 1000, () => answer(200, '', { 'content-type': `text/${signature}` })).ask('HEAD shop-files/a');
  assert.match(stdout, /type: unknown/);
});

// ---- What must not get out, and what is refused ----

/** Every way a value can be written that an error could repeat. */
const writtenForms = (value: string): readonly string[] => [
  value, encodeURIComponent(value), encodeURIComponent(value).toLowerCase(), Buffer.from(value).toString('base64'), Buffer.from(value).toString('hex'), JSON.stringify(value).slice(1, -1),
];

test('no error gives away the key or the token, wherever the server repeats them', async () => {
  const secrets = [STORE.secret, String(STORE.token)];
  const all = secrets.flatMap(writtenForms);
  const repeated = [...secrets, ...secrets.map(encodeURIComponent)];
  const error = (code: string, id: string): string => `<Error><Code>${code}</Code><Message>${all.join(' ')}</Message><CanonicalRequest>${all.join('\n')}</CanonicalRequest><RequestId>${id}</RequestId></Error>`;
  const bodies = [all.join(' '), error('SignatureDoesNotMatch', 'ID1'), ...repeated.map((secret) => error(secret, secret))];
  const headers = [{}, ...repeated.map((secret) => ({ 'x-amz-request-id': secret, 'content-type': secret, etag: secret, 'last-modified': secret, location: secret }))];
  const answers = [200, 206, 301, 307, 400, 403, 404, 412, 416, 500, 503].flatMap((status) => bodies.flatMap((body) => headers.map((header) => answer(status, body, header))));
  for (const command of ['LIST shop-files', 'HEAD shop-files/a', 'GET shop-files/a bytes=5-9']) {
    for (const said of answers) {
      const { stdout, stderr } = await world({}, 1000, () => said).ask(command);
      assert.deepEqual(all.filter((form) => `${stdout}\n${stderr}`.includes(form)), [], `${command} ${said.status}`);
    }
  }
});

test('an error says its status, its code and the id of the request', async () => {
  const end = await world({}, 1000, () => answer(403, '<Error><Code>AccessDenied</Code></Error>', { 'x-amz-request-id': '3B3C7C725673C630' })).ask('GET shop-files/a');
  assert.match(end.stderr, /\(status 403, code AccessDenied, request id 3B3C7C725673C630\)$/);
});

test('another bucket is refused without a request', async () => {
  const w = world({ 'other-files/a': 'x' });
  for (const query of ['GET other-files/a', 'HEAD other-files/a', 'LIST other-files']) {
    assert.equal((await w.ask(query)).exitCode, 1);
    const command = S3_CLIENT.parse(query);
    assert.equal('scope' in command && command.scope, 'other-files');
  }
  assert.equal(w.requests.length, 0);
});

test('the account of the owner goes with every request about a bucket', async () => {
  const w = world({ 'shop-files/a': 'x' });
  for (const query of ['GET shop-files/a', 'HEAD shop-files/a', 'LIST shop-files']) {
    await w.ask(query);
  }
  assert.deepEqual(w.requests.map(({ headers }) => headers?.['x-amz-expected-bucket-owner']), Array(3).fill(STORE.owner));
});

test('what is not on the list is refused with the right form', () => {
  const refusals: readonly (readonly [string, RegExp])[] = [
    ...['\\u0070', '\\u0444', '\\ud83d\\ude00', '\\\\u007f\\u0041'].map((hidden) => [`GET "demo-reports/${hidden}"`, /as they are/] as const),
    ['GET demo-reports/../other/a', /leads out/],
    ['GET demo-reports/a/..', /back to that place/],
    ['HEAD demo-reports/a/../../other/a', /leads out/],
    ['GET demo-reports//../other/a', /leads out/],
    ['GET demo-reports/..\\other\\a', /leads out/],
    ['DELETE shop-files/a version=any', /only reads/],
    ['PUT shop-files/a\ntext', /only reads/],
    ['COPY shop-files/a', /Write one of: LIST/],
    ['constructor shop-files/a', /Write one of: LIST/],
    ['GET shop-files', /Write GET <bucket>\/<key>/],
    ['GET shop-files/a shop-files/b', /Write GET/],
    ['GET shop-files/a after=x', /Write GET/],
    ['GET shop-files/a\nbody', /Write GET/],
    ['GET shop-files/\ud800', /Write GET/],
    ['GET shop-files/a bytes=9-1', /bytes=<first>/],
    ['GET shop-files/a bytes=-5', /bytes=<first>/],
    ['GET Shop_Files/a', /name of the bucket/],
    ['LIST ?policy', /name of the bucket/],
  ];
  for (const [query, form] of refusals) {
    const parsed = S3_CLIENT.parse(query);
    assert.match('refusal' in parsed ? parsed.refusal : '', form, query);
  }
});
