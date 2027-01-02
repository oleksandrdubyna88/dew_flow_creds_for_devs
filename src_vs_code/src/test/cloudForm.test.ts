import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { cloudFieldsHtml, cloudFormScript, cloudSaved, cloudTypeOptions, databaseString } from '../cloudForm';
import { type S3Store, s3Parts, writeS3 } from '../cloudStore';
import { dbFormScript } from '../dbFormScript';
import { MiniDocument, MiniElement } from './miniDom';

/** The fields of a cloud storage in the entry form, run as the page runs them (issue #519, step 4). */

const S3: S3Store = { engine: 's3', region: 'eu-central-1', keyId: 'DEMOKEYID0000000', secret: 'a/b+c=', token: undefined, owner: undefined, scope: 'demo-reports' };
const KEY = Buffer.alloc(64, 7).toString('base64');
const DB = ['dbType', 'dbConnection', 'dbHost', 'dbPort', 'dbName', 'dbUser', 'dbPassword', 'dbNameLabel', 'dbTlsRow', 'dbTls', 'dbTlsName'];
const CLOUD = ['dbFields', 's3Fields', 'azureFields', 'cloudReach', 's3Region', 's3KeyId', 's3Secret', 's3Bucket', 's3Token', 's3Owner', 'azureText', 'azureScope', 'azureScopeLabel', 'azureScopeHint'];

function form(type: string, values: Readonly<Record<string, string>> = {}) {
  const document = new MiniDocument();
  const el = Object.fromEntries([...DB, ...CLOUD].map((id) => [id, document.place(id)])) as Record<string, MiniElement>;
  Object.entries({ dbType: type, ...values }).forEach(([id, value]) => { el[id].value = value; });
  const show = (id: string, visible: boolean): void => { el[id].hidden = !visible; };
  const page = { document, URL, show, val: (id: string) => el[id].value, out: undefined as unknown };
  runInNewContext(`${dbFormScript()}\n${cloudFormScript()}\nout = collectCloud;`, page);
  const write = (id: string, value: string, event = 'input'): void => {
    el[id].value = value;
    el[id].fire(event);
  };
  return { el, write, posted: () => ({ ...(page.out as () => object)() }), visible: () => ['dbFields', 's3Fields', 'azureFields'].filter((id) => !el[id].hidden) };
}

test('a look at a cloud storage and back changes nothing of a database, and only the fields of the chosen type are in sight', () => {
  const string = 'postgresql://u:p@h:5433/db?sslmode=require&application_name=x';
  const { el, write, visible } = form('postgres', { dbConnection: string });
  const before = el.dbConnection.value;
  assert.deepEqual(visible(), ['dbFields']);
  write('dbType', 's3', 'change');
  assert.deepEqual(visible(), ['s3Fields']);
  write('dbType', 'azuretables', 'change');
  assert.deepEqual([visible(), el.azureScopeLabel.textContent], [['azureFields'], 'Table']);
  write('dbType', 'postgres', 'change');
  assert.deepEqual([visible(), el.dbConnection.value], [['dbFields'], before]);
});

test('the sentence says how far the entry reaches, warns of a *, and says nothing of a name that is not there', () => {
  const { el, write } = form('s3', { s3Bucket: 'demo-reports', s3Region: 'eu-central-1' });
  assert.match(el.cloudReach.textContent, /^This entry is only for the bucket "demo-reports" in eu-central-1\./);
  write('s3Bucket', '*', 'change');
  assert.match(el.cloudReach.textContent, /^Warning: this entry is for every bucket that the key can open\./);
  write('s3Bucket', ' ', 'change');
  assert.deepEqual([el.cloudReach.textContent, el.cloudReach.hidden], ['', true]);
});

test('a save keeps what was typed, for the chosen type alone, and refuses an entry without its bound', () => {
  const { posted } = form('s3', { s3Region: S3.region, s3KeyId: S3.keyId, s3Secret: ` ${S3.secret} `, s3Bucket: S3.scope, azureText: `AccountName=demo;AccountKey=${KEY}`, azureScope: 'files' });
  assert.deepEqual(cloudSaved('s3', posted()), { ok: true, connection: writeS3(S3), cloudScope: 'demo-reports', cloudSite: 's3.eu-central-1.amazonaws.com, key DEMOKEYID0000000' });
  assert.deepEqual(cloudSaved('azureblob', posted()), { ok: true, connection: `AccountName=demo;AccountKey=${KEY}`, cloudScope: 'files', cloudSite: 'demo.blob.core.windows.net' });
  assert.equal(cloudSaved('postgres', posted()), undefined);
  assert.equal(cloudSaved('s3', { ...posted(), bucket: '' })?.ok, false);
  assert.equal(cloudSaved('azureblob', { ...posted(), scope: '' })?.ok, false);
});

test('an opened entry shows its own parts, its secret only in a hidden field, and nothing of it in the box of a database', () => {
  const entry = { details: { dbEngine: 's3' }, connection: writeS3({ ...S3, secret: 'x"><b>', token: 'tok' }) };
  const html = cloudFieldsHtml(entry);
  assert.match(html, /id="s3Secret" type="password"[^>]* value="x&quot;&gt;&lt;b&gt;"/);
  assert.match(html, /<details open>/);
  assert.equal(databaseString(entry), '');
  assert.equal(s3Parts(entry.connection)?.secret, 'x"><b>');
});

test('a type is offered only with its client, and an entry of a later version keeps its own', () => {
  assert.equal(cloudTypeOptions(undefined, []), '');
  assert.deepEqual(cloudTypeOptions({ dbEngine: 'azuretables' }, ['s3']).match(/value="\w+"( selected)?/g), ['value="s3"', 'value="azuretables" selected']);
});
