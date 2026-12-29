import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BackupReader, BackupTab, BackupTabHost } from '../backupTab';
import { BackupSettingsInput, BackupStatus, BackupTargetInput, BackupTargetSummary } from '../orgBackupClient';
import { StoredAccount } from '../types';

/**
 * The Server backup tab's state machine and the page it draws.
 *
 * <p>The properties worth pinning are the ones an administrator meets once and cannot undo: a key
 * shown while the page redraws underneath it, a mint button offered where the server would refuse,
 * a failure that leaves the tab looking busy for ever — and, since #134, a credential typed into the
 * destination form that must never be drawn back, and a save against an older server that would
 * silently erase the destinations this build cannot see.</p>
 */

const account: StoredAccount = { accountId: 'acct-1', email: 'anna@corp.com', provider: 'microsoft' };

const NIGHTLY: BackupTargetSummary = {
  kind: 's3',
  endpoint: 'https://s3.example.com',
  region: 'eu-central-1',
  bucket: 'vaults',
  prefix: 'nightly',
  credentials: 'sealed',
};

const OLD_AZURE: BackupTargetSummary = {
  kind: 'azure-blob',
  endpoint: 'https://acct.blob.core.windows.net',
  region: '',
  bucket: 'vaults',
  prefix: 'old',
  credentials: 'unopenable',
};

/** The four strings a test can watch for — none of them may ever reach the page. */
const SECRETS = ['AKIDTYPED', 'typed-secret-value', 'typed-account', 'typed-account-key'];

function status(over: Partial<BackupStatus> = {}): BackupStatus {
  return {
    configured: true,
    keyState: 'Ready',
    scheduleHourUtc: 3,
    retentionDays: 30,
    lastRunAt: 1_757_260_800_000,
    lastResult: 'ok',
    lastError: '',
    running: false,
    localArchiveBytes: 4096,
    localArchiveName: 'cred-vault-20260907-030405Z.cvbk',
    targets: [],
    ...over,
  };
}

interface World {
  readonly tab: BackupTab;
  readonly drawn: string[];
  readonly order: string[];
  readonly host: BackupTabHost;
  /** Every settings document the tab sent, in order. */
  readonly saved: BackupSettingsInput[];
  /** Every status handed to the tree's seam. */
  readonly recorded: BackupStatus[];
}

function world(client: Partial<BackupReader>, over: Partial<BackupTabHost> = {}): World {
  const drawn: string[] = [];
  const order: string[] = [];
  const saved: BackupSettingsInput[] = [];
  const recorded: BackupStatus[] = [];
  const reader: BackupReader = {
    readStatus: () => {
      order.push('read');
      return Promise.resolve(status());
    },
    readTargets: () => {
      order.push('readTargets');
      return Promise.resolve([NIGHTLY, OLD_AZURE]);
    },
    saveSettings: (_a, settings) => {
      saved.push(settings);
      return Promise.resolve();
    },
    mintKey: () => Promise.resolve({ key: 'BK1-AAAAA', entropyBits: 150 }),
    runNow: () => Promise.resolve(),
    downloadArchive: () => Promise.reject(new Error('not used here')),
    ...client,
  };
  const host: BackupTabHost = {
    draw: (html) => drawn.push(html),
    showKey: () => {
      order.push('showKey');
      return Promise.resolve(true);
    },
    saveArchive: () => Promise.resolve(),
    confirmRemove: () => Promise.resolve(true),
    record: (read) => recorded.push(read),
    ...over,
  };
  return { tab: new BackupTab(reader, account, host), drawn, order, host, saved, recorded };
}

/** A tab that has read its status and its destinations, so a form action has something to act on. */
async function started(client: Partial<BackupReader> = {}, over: Partial<BackupTabHost> = {}): Promise<World> {
  const w = world(client, over);
  await w.tab.start();
  return w;
}

/** The destinations of the last save the tab sent — asserted present, so a test reads a list. */
function sentTargets(w: World): readonly BackupTargetInput[] {
  const sent = w.saved.at(-1);
  assert.ok(sent !== undefined && sent.targets !== undefined, 'a destinations save carries the list');
  return sent.targets;
}

const last = (w: World): string => w.drawn.at(-1) ?? '';

test('the key is SHOWN before the status is read back, never after', async () => {
  // The one ordering in this feature that cannot be got wrong twice: a status refresh redrawing the
  // page while somebody is copying words they will never see again is how a key is lost.
  const w = world({});

  await w.tab.handle({ type: 'mint' });

  assert.deepEqual(w.order, ['showKey', 'read']);
});

test('words the person DISCARDED are not reported as a key in place', async () => {
  // Delivering the mint response is what acknowledges the key on the server, so by the time this
  // dialog closes the key is Ready whatever was pressed. A person who discards the words therefore
  // has a deployment that will seal every future archive under something nobody has — and telling
  // them "the backup key is in place" would be true and useless. The screen has to say the state
  // they are in and the only way out of it, which is on the host rather than here.
  const w = world({}, { showKey: () => Promise.resolve(false) });

  await w.tab.handle({ type: 'mint' });

  const last = w.drawn.at(-1) ?? '';
  // The status line still reads "A backup key is in place" — that is TRUE, the server accepted it.
  // What must not appear is the mint's own success sentence, and what must appear is the state.
  assert.ok(!last.includes('will not be shown again'), 'the success notice is not drawn');
  assert.match(last, /discarded/);
  assert.match(last, /key\.sealed/, 'and it names the file that starts the deployment again');
});

test('saving the schedule does NOT send targets, so destinations survive the edit', async () => {
  let seen: unknown;
  const w = world({ saveSettings: (_a, settings) => { seen = settings; return Promise.resolve(); } });

  await w.tab.handle({ type: 'save', scheduleHourUtc: 4, retentionDays: 14 });

  assert.equal('targets' in (seen as object), false, 'omitted means unchanged');
});

test('against a server older than destination editing the form is NOT offered, and the page says which side is older', async () => {
  // PUT /settings replaces the whole list. Without the list, a save would silently erase the
  // destinations this build cannot see — so a 404 on the route means no Add, no Edit, no Remove.
  const w = await started({ readTargets: () => Promise.resolve(undefined) });

  const html = last(w);
  assert.match(html, /older than destination editing/);
  assert.match(html, /schedule above can still be saved/);
  assert.doesNotMatch(html, /id="addTarget"/);
  assert.doesNotMatch(html, /data-edit=/);
});

test('saving a new destination sends the WHOLE list — the sealed ones key-less, the new one with its keys — then re-reads', async () => {
  const w = await started();
  await w.tab.handle({ type: 'addTarget' });

  await w.tab.handle({
    type: 'saveTarget',
    kind: 's3',
    endpoint: 'https://s3.example.com',
    region: 'eu-west-1',
    bucket: 'vaults',
    prefix: 'weekly',
    accessKeyId: 'AKIDTYPED',
    secretAccessKey: 'typed-secret-value',
  });

  const sent = w.saved.at(-1);
  assert.ok(sent?.targets, 'the list travelled');
  assert.equal(sent.targets.length, 3, 'two kept plus one new');
  assert.deepEqual(sent.targets[0], { kind: 's3', endpoint: 'https://s3.example.com', region: 'eu-central-1', bucket: 'vaults', prefix: 'nightly' }, 'kept: key-less');
  assert.deepEqual(sent.targets[2], {
    kind: 's3', endpoint: 'https://s3.example.com', region: 'eu-west-1', bucket: 'vaults', prefix: 'weekly',
    accessKeyId: 'AKIDTYPED', secretAccessKey: 'typed-secret-value',
  });
  assert.equal(sent.scheduleHourUtc, 3, 'the schedule as last read, untouched');
  assert.ok(w.order.filter((step) => step === 'readTargets').length >= 2, 'the list was read back');
  assert.match(last(w), /Destination saved\./);
  assert.doesNotMatch(last(w), /New destination/, 'the form is closed');
  for (const secret of SECRETS) {
    assert.ok(!last(w).includes(secret), `${secret} never reaches the page`);
  }
});

test('after a FAILED save the form keeps the endpoint and holds none of the four credential strings', async () => {
  // The owner's decision for this task: a credential lives for one message. What the tab keeps for
  // the retry is the non-secret draft, so the person does not retype the endpoint — and never what
  // they typed into the two fields below it. The list is re-read, so the page shows what the server
  // holds rather than what the person hoped.
  let reads = 0;
  const w = await started({
    saveSettings: () => Promise.reject(new Error('s3 vaults/weekly: this bucket would not accept a write: 403 Forbidden')),
    readTargets: () => {
      reads += 1;
      return Promise.resolve([NIGHTLY]);
    },
  });
  await w.tab.handle({ type: 'addTarget' });
  const before = reads;

  await w.tab.handle({
    type: 'saveTarget',
    kind: 's3',
    endpoint: 'https://s3.example.com',
    region: 'eu-west-1',
    bucket: 'vaults',
    prefix: 'weekly',
    accessKeyId: 'AKIDTYPED',
    secretAccessKey: 'typed-secret-value',
  });

  const html = last(w);
  assert.match(html, /would not accept a write/, 'the server sentence is on the page');
  assert.match(html, /value="https:\/\/s3\.example\.com"/, 'the endpoint is back in the form');
  assert.match(html, /value="weekly"/);
  for (const secret of SECRETS) {
    assert.ok(!html.includes(secret), `${secret} is not drawn back`);
  }
  assert.equal(reads, before + 1, 'the list was re-read after the failure');
  assert.doesNotMatch(html, /id="run" class="primary" disabled/, 'and the tab is not stuck busy');
});

test('remove asks first, naming the destination; a dismissed dialog sends nothing', async () => {
  const asked: string[] = [];
  const w = await started({}, { confirmRemove: (what) => { asked.push(what); return Promise.resolve(false); } });

  await w.tab.handle({ type: 'removeTarget', index: 1 });

  assert.deepEqual(asked, ['azure vaults/old']);
  assert.equal(w.saved.length, 0, 'a dismissed dialog removes nothing');
});

test('a confirmed remove sends the list without that row and says the archives stay', async () => {
  const w = await started();

  await w.tab.handle({ type: 'removeTarget', index: 0 });

  const targets = sentTargets(w);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].prefix, 'old');
  assert.match(last(w), /Archives already there stay there/);
});
