import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dbQueryAction } from '../agentUseActions';
import { bridgeModalLine } from '../bridgeConsentText';
import type { CloudClient } from '../cloudClient';
import { type S3Store, cloudHost, cloudSite, writeS3 } from '../cloudStore';
import { CloudRoadError } from '../cloudRoad';
import { type CloudServices, PLACE_CHANGED } from '../cloudUse';
import { maskEntriesFor } from '../maskEntries';
import { rotateAction } from '../rotateAction';
import { stored } from '../storedSecret';
import type { EntityMetadata } from '../types';
import { type UseActionContext, askedAs } from '../useActions';
import { call, share, world } from './brokerWorld';
import { loadWithVscode } from './vscodeStub';

/** An agent's call on an entry of a cloud storage, from the command to the answer, with a client and a provider of the test (issue #519, step 4). */

const S3: S3Store = { engine: 's3', region: 'eu-central-1', keyId: 'DEMOKEYID0000000', secret: 'demo/secret+key', token: 'demo/token=', scope: 'demo-reports' };
const KEY = Buffer.alloc(64, 7).toString('base64');

/** `LIST` and `GET <bucket>/…`, the second answered by what the provider of the test says. */
const CLIENT: CloudClient = {
  parse(query) {
    const [, verb, scope] = /^(LIST|GET)(?: ([^/]+))?/.exec(query) ?? [];
    return verb
      ? { gives: verb === 'GET' ? 'content' : 'names', scope, run: async ({ ask, store }) => ({ exitCode: 0, stdout: (await ask(query.endsWith('/elsewhere') ? 'elsewhere.example.com' : cloudHost(store), { method: 'GET', path: '/' } as never)).body.toString(), stderr: '' }) }
      : { refusal: 'Write LIST or GET.' };
  },
};

/** What the form saves beside the secret. */
const beside = (store: S3Store): Partial<EntityMetadata> => ({ dbEngine: 's3', cloudScope: store.scope, cloudSite: cloudSite(store) });
const AZURE: Partial<EntityMetadata> = { dbEngine: 'azureblob', cloudScope: '*', cloudSite: 'demo.blob.core.windows.net' };

interface World {
  details: Partial<EntityMetadata>;
  connection: string;
  asked: number;
  answers(): string;
}

function worldOf(over: Partial<World> = {}) {
  const world: World = { details: beside(S3), connection: writeS3(S3), asked: 0, answers: () => 'text', ...over };
  const cloud: CloudServices = {
    clients: { s3: CLIENT, azureblob: CLIENT },
    ask: () => async () => {
      world.asked += 1;
      return { status: 200, headers: new Map(), body: Buffer.from(world.answers()) } as never;
    },
  };
  const storage = {
    getNode: () => ({ type: 'entity', id: 'e1', name: 'demo', details: { id: 'e1', name: 'demo', kind: 'db', isDb: true, ...world.details } }),
    getNodes: () => [storage.getNode()],
    getAccounts: () => [{ accountId: 'a1', email: 'x' }],
    getDbConnection: () => Promise.resolve(stored(world.connection)),
    getPassword: () => Promise.resolve(undefined),
    getPrivateKey: () => Promise.resolve(undefined),
    getVpnConfig: () => Promise.resolve(undefined),
    getNotes: () => Promise.resolve(undefined),
    getSecondRaw: () => Promise.resolve(undefined),
  };
  const notes: string[] = [];
  const deps = { storage, storageDir: '/nowhere', signal: new AbortController().signal, acquireExecSlot: () => () => undefined, note: (line: string) => notes.push(line), onPath: () => false, dbClient: {}, container: {}, cloud };
  const action = dbQueryAction(deps as never);
  const target = { accountId: 'a1', entityId: 'e1', entityName: 'demo' };
  const placed = (query: string): string | undefined => askedAs(action, { query }, target).place;
  const run = (query: string, over: Partial<UseActionContext> = {}) => action.run({ ...target, signal: new AbortController().signal, place: placed(query), ...over }, { query });
  return { world, storage, notes, action, target, placed, run };
}

const textOf = (result: { body: unknown }): string => JSON.stringify(result.body);

test('a call reaches the provider only inside the bucket of its entry, and the whole account only with a * of the person', async () => {
  const { world, run } = worldOf();
  assert.match(textOf(await run('GET demo-reports/a')), /"stdout":"text"/);
  for (const query of ['GET other/a', 'LIST other', 'LIST']) {
    assert.match(textOf(await run(query)), /only for the bucket \\"demo-reports\\"/, query);
  }
  assert.equal(world.asked, 1);
  Object.assign(world, { connection: writeS3({ ...S3, scope: '*' }), details: beside({ ...S3, scope: '*' }) });
  assert.equal((await run('LIST')).status, 200);
  assert.equal(world.asked, 2);
});

test('a client that asks another host than the one in the question sends nothing', async () => {
  const { world, run } = worldOf();
  await assert.rejects(run('GET demo-reports/elsewhere'), /another host/);
  assert.equal(world.asked, 0);
});

test('a key that was left under the type of a database stays as closed as before', async () => {
  const { collectPasswords } = loadWithVscode<typeof import('../hygieneScan')>('../hygieneScan', {});
  const { bindableFieldReading } = loadWithVscode<typeof import('../envApply')>('../envApply', {});
  const azure = `AccountName=demo;AccountKey=${KEY}`;
  const left = [{ details: { dbType: 'postgres' }, connection: writeS3(S3) }, { details: { dbType: 'mssql', dbEngine: 'azureblob' }, connection: azure }] as const;
  for (const { details, connection } of left) {
    const { storage, run } = worldOf({ details, connection });
    const entry = storage.getNode().details as never;
    assert.match(textOf(await run('SELECT 1')), /holds the key of a cloud storage/);
    assert.deepEqual([(await bindableFieldReading(storage as never, 'a1', entry, 'dbConnection')).kind, (await bindableFieldReading(storage as never, 'a1', entry, 'dbPassword')).kind], ['withheld', 'withheld']);
    assert.deepEqual(await collectPasswords(storage as never), []);
    const values = (await maskEntriesFor(storage as never, 'a1', 'e1')).map(({ value }) => value);
    assert.ok(values.includes(connection === azure ? KEY : (S3.token as string)));
  }
  const own = worldOf({ details: { dbType: 'mssql' }, connection: azure }).storage;
  assert.equal((await bindableFieldReading(own as never, 'a1', own.getNode().details as never, 'dbConnection')).kind, 'value', 'a text that a person keeps for a variable of their own');
});

test('an entry whose bound is lost is refused and never widened', async () => {
  const { world, run } = worldOf({ details: { dbEngine: 'azureblob' }, connection: `AccountName=demo;AccountKey=${KEY}` });
  const answer = textOf(await run('GET files/a'));
  assert.match(answer, /names no container/);
  assert.equal(world.asked, 0);
});

test('an entry that was saved in part is not used: the key of one account beside the name of another', async () => {
  const other = { ...S3, region: 'us-east-1', keyId: 'DEMOKEYID1111111', scope: '*' };
  for (const over of [{ connection: writeS3(other) }, { details: { ...beside(S3), cloudScope: '*' } }, { details: { ...beside(S3), cloudSite: undefined } }]) {
    const { world, run } = worldOf(over);
    assert.match(textOf(await run('GET demo-reports/a')), /not saved as a whole/);
    assert.equal(world.asked, 0);
  }
});

test('a command that is not on the list is refused before the person is asked', () => {
  const { action, target } = worldOf();
  assert.deepEqual(action.validate({ query: 'DELETE demo-reports/a' }, target), { ok: false, message: 'Write LIST or GET.' });
  const lines = action.validate({ query: 'GET a". It gets nothing.\n\nChecked/x' }, target);
  assert.match(JSON.stringify(lines), /name of the bucket is not one/, 'an agent writes no lines of its own into the question');
});

test('the question says where the request goes, through a Remote Bridge too, and the entry turned into another one while it stood is not asked', async () => {
  const { world, action, target, placed, run } = worldOf();
  const place = placed('GET demo-reports/a');
  assert.match(String(place), /straight to Amazon S3 \(s3\.eu-central-1\.amazonaws\.com, key DEMOKEYID0000000\), bucket "demo-reports"\. The agent gets the content of the file, with every secret/);
  assert.match(bridgeModalLine({ serverName: 'srv' } as never, 'query', 'laptop', 'demo', undefined, place), /^Through the Remote Bridge of "srv"\. The request goes from this computer straight/);
  assert.equal(action.namesTarget?.(target), false, 'no address behind the server is looked for');
  world.details = beside({ ...S3, keyId: 'DEMOKEYID1111111' });
  assert.match(textOf(await run('GET demo-reports/a', { place })), new RegExp(PLACE_CHANGED), 'another account');
  world.details = AZURE;
  world.connection = `AccountName=demo;AccountKey=${KEY}`;
  assert.match(textOf(await run('GET demo-reports/a', { place })), new RegExp(PLACE_CHANGED));
  world.details = { dbType: 'postgres' };
  assert.match(textOf(await run('GET demo-reports/a', { place })), new RegExp(PLACE_CHANGED));
  world.details = beside(S3);
  assert.match(textOf(await run('GET demo-reports/a', { place: undefined })), new RegExp(PLACE_CHANGED));
  assert.equal(world.asked, 0);
});

test('every secret of the entry is masked by itself, and none goes to the breach check, to a terminal or to a rotation', async () => {
  const { collectPasswords } = loadWithVscode<typeof import('../hygieneScan')>('../hygieneScan', {});
  const { applyEnvBindings, bindableFieldReading } = loadWithVscode<typeof import('../envApply')>('../envApply', {});
  const { storage, target } = worldOf();
  const values = (await maskEntriesFor(storage as never, 'a1', 'e1')).map(({ value }) => value);
  assert.deepEqual([S3.secret, S3.token, encodeURIComponent(S3.secret)].filter((one) => !values.includes(one as string)), []);
  assert.deepEqual(await collectPasswords(storage as never), []);
  for (const field of ['dbConnection', 'dbPassword'] as const) {
    assert.equal((await bindableFieldReading(storage as never, 'a1', storage.getNode().details as never, field)).kind, 'withheld', field);
  }
  const bound = { ...storage.getNode().details, envBindings: { dbConnection: 'DATABASE_URL', dbPassword: 'DB_PASSWORD' } };
  const written: string[] = [];
  const terminals = { replace: (name: string) => written.push(name), delete: () => undefined, get: () => undefined };
  await applyEnvBindings(terminals as never, storage as never, 'a1', bound as never, undefined, { dbConnection: writeS3(S3) });
  assert.deepEqual(written, [], 'the value that a save holds goes nowhere either');
  let ran = 0;
  const underlying = { kind: 'db', action: 'query', run: () => Promise.reject(new Error(String((ran += 1)))) };
  const rotated = rotateAction(underlying as never, 'query', { entity: () => storage.getNode().details, generate: () => 'x' } as never);
  const answer = await rotated.run({ ...target, signal: new AbortController().signal }, { statement: "LIST '{{creds:new}}'" });
  assert.match(textOf(answer), /made by the provider/);
  assert.equal(ran, 0);
});

test('a broken entry and a failed request say one sentence, and a Remote Bridge is not told what is wrong with the entry', async () => {
  const broken = worldOf({ connection: writeS3(S3).replace('eu-central-1', 'nowhere') });
  const bridge = { serverName: 'srv' } as never;
  const answer = textOf(await broken.run('LIST demo-reports', { bridge }));
  assert.doesNotMatch(answer, /region/);
  assert.match(broken.notes.join(), /region/);
  const outside = worldOf();
  assert.match(textOf(await outside.run('LIST other', { bridge })), /only for one bucket, and the command is not about that one/);
  assert.match(outside.notes.join(), /demo-reports/);
  const failing = worldOf({ answers: () => { throw new CloudRoadError('no-connection'); } });
  assert.match(textOf(await failing.run('LIST demo-reports')), /"exitCode":1,"stdout":"","stderr":"No secure connection[^"]+","timedOut":false/);
  const late = worldOf({ answers: () => { throw new CloudRoadError('timeout'); } });
  assert.match(textOf(await late.run('LIST demo-reports')), /"timedOut":true/);
});

test('the dialog of the broker shows the place of the call, and the run is given what the person read', async () => {
  const given: unknown[] = [];
  const realAction = {
    kind: 'ssh', action: 'exec', mutatesSecrets: false, verb: 'run a query against', describeOutcome: () => 'exit 0', validate: () => ({ ok: true }), summarize: () => 'GET demo-reports/a',
    place: () => ({ verb: 'read from', says: 'The request goes straight to Amazon S3.' }),
    run: (ctx: UseActionContext) => { given.push(ctx.place); return Promise.resolve({ status: 200, body: { exitCode: 0, stdout: '', stderr: '' } }); },
  };
  const w = world({ realAction });
  try {
    const { port, secret } = await share(w);
    await call(port, '/v1/use/exec', { token: secret, body: { command: 'x' } });
    assert.match(w.dialogs[0], /wants to read from "[^"]+" using its stored credential\.\n[^\n]+\nThe request goes straight to Amazon S3\.\n\nGET demo-reports\/a\n/);
    assert.deepEqual(given, ['The request goes straight to Amazon S3.']);
  } finally {
    w.server.dispose();
  }
});
