'use strict';
// The made-up data of the check of the cloud storages, and how it gets there: requests of the rig's own, signed here and not by the product's code, so a fault of the product cannot hide in both.
const { createHash, createHmac } = require('node:crypto');
const https = require('node:https');
const { ACCOUNT, HOSTS, REGION } = require('./cloudServers.cjs');

/** Names that a tidy reader would change: each holds its own name as its text, so a wrong object cannot pass for the right one. */
const NAMES = ['a//b', 'a/../b', 'a/b', '100%2F.txt', '100/.txt', 'one+two.txt', 'one two.txt', 'отчёт за май.txt', "it's (1)!*.txt", 'query?x=1&y=2#z'];
/** Azure Tables allows no "/", "\", "#" and "?" in a key. */
const ROW_KEYS = ['100%2F', 'one+two', 'one two', 'отчёт', "it's (1)!*", 'a&b=c', ''];
const textOf = (name) => `This is ${name}`;

/** Longer than two answers, with letters of two bytes from an odd place on. */
const LONG = `x${'Ж'.repeat(230_000)}`;
const MANY = Array.from({ length: 1100 }, (_, at) => `n${String(at).padStart(4, '0')}`);
const BIG = '9007199254740993';
/** The name under which Azure writes the type of a column. Put together here, because in one piece it looks like a mail address. */
const typeOf = (column) => [column, 'odata.type'].join('@');

const FILES = { ...Object.fromEntries(NAMES.map((name) => [name, textOf(name)])), 'empty.txt': '', 'long.txt': LONG };
const BUCKETS = { 'rig-files': FILES, 'rig-many': Object.fromEntries(MANY.map((name) => [name, name])), 'rig-other': { 'theirs.txt': 'not for this entry' } };

const TABLES = {
  rigrows: [...ROW_KEYS.map((key) => ({ PartitionKey: 'names', RowKey: key, Text: textOf(key) })), { PartitionKey: 'typed', RowKey: 'big', Count: BIG, [typeOf('Count')]: 'Edm.Int64' }],
  rigmany: MANY.slice(0, 10).map((RowKey) => ({ PartitionKey: 'many', RowKey })),
  rigempty: [],
  rigother: [{ PartitionKey: 'p', RowKey: 'r', Text: 'not for this entry' }],
};

/** One request, as it is given: nothing tidies its path. */
function send({ storage, port, ca }, { method, target, headers, body = '' }) {
  return new Promise((resolve, reject) => {
    const options = { host: '127.0.0.1', port, servername: HOSTS[storage], ca, method, path: target, headers: { Host: HOSTS[storage], ...headers, 'Content-Length': Buffer.byteLength(body) }, timeout: 20_000 };
    const request = https.request(options, (answer) => {
      const chunks = [];
      answer.on('data', (chunk) => chunks.push(chunk));
      answer.on('end', () => resolve({ status: answer.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      answer.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('no answer in 20 s')));
    request.on('error', reject);
    request.end(body);
  });
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const hmac = (key, text, form) => createHmac('sha256', key).update(text).digest(form);
const encoded = (text) => [...Buffer.from(text)].map((byte) => (/[\w.~-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
const pathOf = (...parts) => `/${parts.map((part) => part.split('/').map(encoded).join('/')).join('/')}`;

/** Signature Version 4, for a request without a query. */
function signedS3({ keyId, secret }, method, target, body = '') {
  const stamp = new Date().toISOString().replaceAll(/[-:]|\.\d+/g, '');
  const place = `${stamp.slice(0, 8)}/${REGION}/s3/aws4_request`;
  const headers = { host: HOSTS.s3, 'x-amz-content-sha256': sha256(body), 'x-amz-date': stamp };
  const names = Object.keys(headers).join(';');
  const canonical = [method, target, '', ...Object.entries(headers).map((pair) => pair.join(':')), '', names, sha256(body)].join('\n');
  const key = place.split('/').reduce((held, part) => hmac(held, part), `AWS4${secret}`);
  const signature = hmac(key, ['AWS4-HMAC-SHA256', stamp, place, sha256(canonical)].join('\n'), 'hex');
  const { host: _host, ...others } = headers;
  return { method, target, body, headers: { ...others, Authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${place},SignedHeaders=${names},Signature=${signature}` } };
}

const shared = (key, lines) => `SharedKey ${ACCOUNT}:${hmac(Buffer.from(key, 'base64'), lines.join('\n'), 'base64')}`;
const VERSION = '2021-12-02';

/** Shared Key for Blob. `query` is the one pair that makes a container. */
function signedBlob(key, method, path, { body = '', query, type = '' } = {}) {
  const given = { ...(type === '' ? {} : { 'x-ms-blob-type': type }), 'x-ms-date': new Date().toUTCString(), 'x-ms-version': VERSION };
  const length = body === '' ? '' : String(Buffer.byteLength(body));
  const lines = [method, '', '', length, '', '', '', '', '', '', '', '', ...Object.entries(given).map((pair) => pair.join(':')), `/${ACCOUNT}${path}`, ...(query === undefined ? [] : [query.join(':')])];
  return { method, target: query === undefined ? path : `${path}?${query.join('=')}`, body, headers: { ...given, Authorization: shared(key, lines) } };
}

/** Shared Key for Table. */
function signedTable(key, method, path, body = '') {
  const date = new Date().toUTCString();
  const type = body === '' ? '' : 'application/json';
  const headers = { 'x-ms-date': date, 'x-ms-version': VERSION, Accept: 'application/json;odata=nometadata', DataServiceVersion: '3.0', ...(type === '' ? {} : { 'Content-Type': type }) };
  return { method, target: path, body, headers: { ...headers, Authorization: shared(key, [method, '', type, date, `/${ACCOUNT}${path}`]) } };
}

async function made(at, request, what) {
  const { status, text } = await send(at, request);
  if (status < 200 || status >= 300) {
    throw new Error(`rig: ${at.storage} did not take ${what}: ${status} ${text.slice(0, 300)}`);
  }
}

/** A few at a time. */
async function each(things, work, most = 12) {
  const left = [...things];
  const worker = async () => {
    for (let one = left.shift(); one !== undefined; one = left.shift()) {
      await work(one);
    }
  };
  await Promise.all(Array.from({ length: most }, worker));
}

async function fillBuckets(at, { bucket, object }) {
  for (const [name, files] of Object.entries(BUCKETS)) {
    await made(at, bucket(name), name);
    await each(Object.entries(files), ([file, body]) => made(at, object(name, file, body), `${name}/${file}`));
  }
}

/** Outside of us-east-1 a new bucket says where it is, as at Amazon. */
const PLACE = `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${REGION}</LocationConstraint></CreateBucketConfiguration>`;
const fillS3 = (at, { s3 }) => fillBuckets(at, { bucket: (name) => signedS3(s3, 'PUT', pathOf(name), PLACE), object: (name, file, body) => signedS3(s3, 'PUT', pathOf(name, file), body) });

/** The gateway keeps its buckets as containers of the same account, so those of this storage have a name of their own. */
const containerOf = (bucket) => bucket.replace('rig-', 'box-');
const fillBlob = (at, { azure }) =>
  fillBuckets(at, {
    bucket: (name) => signedBlob(azure, 'PUT', pathOf(containerOf(name)), { query: ['restype', 'container'] }),
    object: (name, file, body) => signedBlob(azure, 'PUT', pathOf(containerOf(name), file), { body, type: 'BlockBlob' }),
  });

async function fillTable(at, { azure }) {
  for (const [table, rows] of Object.entries(TABLES)) {
    await made(at, signedTable(azure, 'POST', '/Tables', JSON.stringify({ TableName: table })), table);
    await each(rows, (row) => made(at, signedTable(azure, 'POST', `/${table}`, JSON.stringify(row)), `a row of ${table}`), 4);
  }
}

/** A question that only the right key may have answered, for the proof that a server looks at the signature at all. */
const PROBES = {
  s3: ({ s3 }) => signedS3(s3, 'GET', pathOf('rig-files', 'a/b')),
  blob: ({ azure }) => signedBlob(azure, 'GET', pathOf('box-files', 'a/b')),
  table: ({ azure }) => signedTable(azure, 'GET', '/Tables'),
};

const FILLS = { s3: fillS3, blob: fillBlob, table: fillTable };

module.exports = { NAMES, ROW_KEYS, LONG, MANY, BIG, FILES, BUCKETS, TABLES, FILLS, PROBES, containerOf, send, textOf, typeOf };
