import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type CloudEngine, type S3Store, cloudEngineOf, cloudHost, cloudSecrets, readCloudStore, s3Parts, writeS3 } from '../cloudStore';
import { cloudWords, splitName } from '../cloudWords';
import { readXml, textOf } from '../cloudXml';

/** What an entry of a cloud storage is bound to, and that no text in it can move a request elsewhere (issue #519, step 4). */

const KEY = Buffer.alloc(64, 7).toString('base64');
const SIG = 'sv=2026-04-06&ss=b&srt=co&sp=rl&sig=a%2Bb%2Fc%3D';
const S3: S3Store = { engine: 's3', region: 'eu-central-1', keyId: 'DEMOKEYID0000000', secret: 'a/b+c=:@?#%', token: 't/+=&x', owner: '123456789012', scope: 'demo-reports' };

const azure = (stored: string, scope: string | undefined, engine: CloudEngine = 'azureblob'): ReturnType<typeof readCloudStore> => readCloudStore(engine, stored, scope);
const refused = (read: ReturnType<typeof readCloudStore>): boolean => !read.ok;

test('the fields of an S3 entry come back from its text exactly, whatever characters a secret has', () => {
  assert.deepEqual(readCloudStore('s3', writeS3(S3), undefined), { ok: true, store: S3 });
  assert.deepEqual(s3Parts(writeS3({ ...S3, scope: '', token: undefined, owner: undefined })), { ...S3, scope: '', token: undefined, owner: undefined }, 'an unfinished one can be mended in the form');
});

test('no region, account or address builds another host', () => {
  const host = (read: ReturnType<typeof readCloudStore>): string => (read.ok ? cloudHost(read.store) : 'refused');
  assert.equal(host(readCloudStore('s3', writeS3(S3), undefined)), 's3.eu-central-1.amazonaws.com');
  assert.equal(host(readCloudStore('s3', writeS3({ ...S3, region: 'cn-north-1' }), undefined)), 's3.cn-north-1.amazonaws.com.cn');
  assert.equal(host(azure(`AccountName=demo;AccountKey=${KEY}`, 'files')), 'demo.blob.core.windows.net');
  for (const region of ['evil.example#', 'eu-central-1.evil.example', 'eu-central-1/', '', 'us-iso-east-1']) {
    assert.ok(refused(readCloudStore('s3', writeS3({ ...S3, region }), undefined)), region);
  }
  for (const text of [
    `AccountName=evil.example#;AccountKey=${KEY}`,
    `AccountName=demo;AccountKey=${KEY};EndpointSuffix=evil.example`,
    `AccountName=demo;AccountKey=${KEY};BlobEndpoint=https://evil.example/`,
    `AccountName=demo;AccountKey=${KEY};BlobEndpoint=https://demo.blob.core.windows.net:8443/`,
    `AccountName=demo;AccountKey=${KEY};BlobEndpoint=https://other.blob.core.windows.net/`,
    `AccountName=demo;AccountKey=${KEY};QueueEndpoint=https://demo.queue.evil.example/`,
    `DefaultEndpointsProtocol=http;AccountName=demo;AccountKey=${KEY}`,
    'UseDevelopmentStorage=true',
    `http://demo.blob.core.windows.net/files?${SIG}`,
    `https://demo.blob.core.windows.net.evil.example/files?${SIG}`,
    `https://demo.blob.core.windows.net@evil.example/files?${SIG}`,
    `https://demo.table.core.windows.net/files?${SIG}`,
  ]) {
    assert.ok(refused(azure(text, 'files')), text.replace(KEY, '…'));
  }
});

test('an entry without a name is refused and never widened, and a signature for one container is for that one alone', () => {
  const key = `AccountName=demo;AccountKey=${KEY}`;
  const nameless = [azure(key, undefined), azure(key, ' '), readCloudStore('s3', writeS3({ ...S3, scope: '' }), undefined)];
  assert.deepEqual(nameless.map((read) => !read.ok && /names no (container|bucket)\. .*\* for all/.test(read.sentence)), [true, true, true]);
  assert.deepEqual([azure(key, '*'), azure(key, 'files')].map(refused), [false, false]);
  const address = `https://demo.blob.core.windows.net/files?${SIG.replace('ss=b&srt=co', 'sr=c')}`;
  assert.ok(azure(address, 'files').ok);
  assert.ok(refused(azure(address, 'other')) && refused(azure(address, '*')));
  assert.ok(refused(azure(address.replace('sr=c', 'sr=b'), 'files')), 'a single blob');
  const table = `https://demo.table.core.windows.net/Orders?${SIG.replace('ss=b&srt=co', 'tn=orders')}`;
  assert.ok(azure(table, 'Orders', 'azuretables').ok);
  assert.ok(refused(azure(table, 'Customers', 'azuretables')));
  assert.ok(refused(azure(key, 'Tables', 'azuretables')), 'the word for the list of all tables');
  assert.ok(refused(azure(`TableEndpoint=https://demo.table.core.windows.net/;SharedAccessSignature=${SIG}&tn=orders`, 'Customers', 'azuretables')));
  const account = `https://demo.table.core.windows.net/?${SIG}`;
  const widened = [`TableEndpoint=https://demo.table.core.windows.net/;SharedAccessSignature=?tn=orders&${SIG}`, `https://demo.table.core.windows.net/files%ZZ?${SIG}`, `${account}&comp=list`, `${account}&$filter=a`, `${account}&sp=rwdl`];
  assert.deepEqual([account, ...widened].map((text) => refused(azure(text, '*', 'azuretables'))), [false, ...widened.map(() => true)]);
});

test('the mask gets each secret by itself, as it is and as it was written, of a broken entry too', () => {
  const s3 = cloudSecrets(writeS3(S3).replace('eu-central-1', 'nowhere'));
  assert.deepEqual([S3.secret, S3.token, encodeURIComponent(S3.secret)].filter((one) => !s3.includes(one as string)), []);
  assert.ok(cloudSecrets(`AccountName=demo;AccountKey=${KEY};BlobEndpoint=https://evil.example/`).includes(KEY));
  const sas = cloudSecrets(`https://demo.blob.core.windows.net/files?${SIG}`);
  assert.deepEqual([SIG, 'a%2Bb%2Fc%3D', 'a+b/c='].filter((one) => !sas.includes(one)), []);
  assert.ok(cloudSecrets(`TableEndpoint=https://demo.table.core.windows.net/;SharedAccessSignature=?${SIG}`).includes('a+b/c='));
  for (const [text, secret] of [[' S3://DEMO:sec/r@t+k@eu-central-1/b', 'sec/r@t+k'], [`AccountName=demo; AccountKey = ${KEY} \n`, KEY], [`https://demo.blob.core.windows.net/files?${SIG}\n`, 'a%2Bb%2Fc%3D']]) {
    assert.ok(cloudSecrets(text).includes(secret), 'typed by hand');
  }
});

test('an older version that saved the entry has the last word on its type', () => {
  assert.equal(cloudEngineOf({ dbEngine: 's3' }), 's3');
  assert.equal(cloudEngineOf({ dbEngine: 's3', dbType: 'postgres' }), undefined);
});

test('a name reaches the client byte for byte, and a command that can be read in two ways is refused', () => {
  const names = (line: string): unknown => {
    const words = cloudWords(line);
    return 'refusal' in words ? 'refused' : words.names;
  };
  assert.deepEqual(names('GET files/a//b/../c%2F+?x'), ['files/a//b/../c%2F+?x']);
  assert.deepEqual(names(String.raw`GET "files/мой \"файл\".txt" bytes=0-9`), ['files/мой "файл".txt']);
  for (const line of ['GET files/a"b', 'GET "files/a', 'GET "a""b"', String.raw`GET "\ud800"`, 'LIST files after=a after=b']) {
    assert.equal(names(line), 'refused', line);
  }
  assert.deepEqual(splitName('files//a/b'), { scope: 'files', key: '/a/b' });
});

test('an XML answer is read with its entities, and one with a document type or a broken shape is refused', () => {
  assert.equal(textOf(readXml('<?xml version="1.0"?><R a="1"><K>a&amp;b &#x43;&#1076;</K><E/></R>'), 'K'), 'a&b Cд');
  for (const text of ['<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', '<a>&x;</a>', '<a><b></a></b>', '<a>', '<a/><b/>', 'text', '<a>&#x110000;</a>', '<a>&constructor;</a>', '<a>&#0;</a>', '<a>&#xD800;</a>', '<a>'.repeat(30)]) {
    assert.throws(() => readXml(text), text.slice(0, 30));
  }
});
