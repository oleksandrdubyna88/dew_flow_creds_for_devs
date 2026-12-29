import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { fingerprintOf, holdRotated } from '../rotationQuarantine';
import type { StorageManager } from '../storageManager';
import { EntityMetadata } from '../types';
import type { UseAction } from '../useActions';
import { loadEachWithVscode } from './vscodeStub';
import { world as brokerWorld, call, share } from './brokerWorld';
import { ACCOUNT, Sinks, carried, clickVscode, memoryStorage, seedEntry, sinks } from './pinWorld';
import { FAKE_STORAGE_DIR } from './fakePaths';

/**
 * A rotated value that waits beside an UNPROTECTED entry is used, and said, at every door
 * (`research/PLAN_waiting_rotation_visible.md`). Over the REAL `StorageManager` with every keychain read and
 * write logged (`pinWorld.ts`), in the shape of the rotation worlds of `rotationQuarantine.test.ts`.
 *
 * <p>The rotation-quarantine plan shipped with two limits: a click on an unprotected entry used the old value
 * until the sweep released the new one, and the person was never told when a value went in without a door.
 * These are the guarantees that close them.</p>
 */

const ENTRY = 'c1';
const OLD = 'old-Password-3d9a';
const NEW = 'NEW-rotated-Password-7c1e';

/**
 * An entry's metadata, TYPED: the compiler checks every field `EntityMetadata` requires, so a field added to it later
 * breaks this build instead of every test that uses the fixture (typescript doctrine §3 — no cast in a fixture).
 */
function entry(fields: Pick<EntityMetadata, 'id' | 'name'> & Partial<EntityMetadata>): EntityMetadata {
  return { isSshEnabled: false, ...fields };
}

const details = (): EntityMetadata => entry({ id: ENTRY, name: 'portal', kind: 'credential' });

/** The click's owner of an entry with no PIN mark. */
const OWNER = { id: ENTRY, name: 'portal' };








// ---- W3: what the person reads about a waiting value is true of THIS entry ----





// ---- W5: an agent's use of an unprotected entry stores a waiting value first (the owner's decision §9.1) ----

const DB = 'db1';
const OLD_CONN = 'mysql://app:old-password-9f2c@db-01.example.internal:3306/orders';
const NEW_CONN = 'mysql://app:HELD-rotated-77ab@db-01.example.internal:3306/orders';
const DB_CTX = { accountId: ACCOUNT, entityId: DB, entityName: 'orders-db', signal: new AbortController().signal };

const dbDetails = (): EntityMetadata => entry({ id: DB, name: 'orders-db', kind: 'db', dbType: 'mysql' });

interface AgentWorld {
  readonly storage: StorageManager;
  readonly s: Sinks;
  readonly reads: string[];
  readonly written: string[];
  /** The environment each launched database client was handed — where the connection's password travels. */
  readonly launched: string[];
  readonly query: () => Promise<unknown>;
}

/**
 * An UNPROTECTED database entry whose slot holds `live`, with — when `waiting` — a rotated connection string
 * held beside it that replaced `OLD_CONN`, and the REAL `creds_query` action over it, the client's launch
 * captured instead of spawned.
 */
async function agentWorld(live: string = OLD_CONN, waiting = true): Promise<AgentWorld> {
  const s = sinks();
  const stub = clickVscode([], s);
  const reads: string[] = [];
  const written: string[] = [];
  const launched: string[] = [];
  const storage = memoryStorage(stub, written, reads);
  await seedEntry(storage, dbDetails(), { 'database connection': live });
  if (waiting) {
    await holdRotated(storage, ACCOUNT, DB, 'dbConnection', NEW_CONN, await fingerprintOf(OLD_CONN));
  }
  const runner = { ...(require('../sshExecRunner') as object), runBounded: (_exe: string, _args: string[], _shell: boolean, options: { env?: object }) => {
    launched.push(JSON.stringify(options.env ?? {}));
    return Promise.resolve({ exitCode: 0, stdout: '', stderr: '' });
  } };
  const [{ dbQueryAction }, quarantine, words] = loadEachWithVscode(['../agentUseActions', '../rotationQuarantine', '../rotationWaiting'], stub, { './sshExecRunner': runner }) as [
    typeof import('../agentUseActions'),
    typeof import('../rotationQuarantine'),
    typeof import('../rotationWaiting'),
  ];
  // As `extension.ts` does at activation: an agent's use that stores a waiting value is said in the door's words.
  quarantine.announceReleasesWith(storage, words.sayReleasedValues);
  const action = dbQueryAction({
    storage,
    storageDir: FAKE_STORAGE_DIR,
    signal: new AbortController().signal,
    acquireExecSlot: () => () => undefined,
    note: () => undefined,
    trustStore: { get: () => [], update: () => Promise.resolve() },
    applyEnv: () => Promise.resolve({ written: [], withheld: [] }),
    onPath: () => true,
  });
  reads.length = 0;
  written.length = 0;
  return { storage, s, reads, written, launched, query: () => action.run(DB_CTX, { query: 'select 1' }) };
}

const connNow = async (w: AgentWorld): Promise<string | undefined> => carried(await w.storage.getDbConnection(ACCOUNT, DB));

const heldConn = async (w: AgentWorld): Promise<string | undefined> => carried((await w.storage.heldRotations.read(ACCOUNT, DB)).dbConnection?.value);

test('an agent\'s query against an UNPROTECTED entry with a rotated connection string waiting uses the NEW one — stored plain first, the hold gone', async () => {
  const w = await agentWorld();

  await w.query();

  assert.equal(w.launched.length, 1, 'the setup: the database client was never launched');
  assert.match(w.launched[0], /HELD-rotated-77ab/, 'the agent\'s query used the connection string the rotation replaced');
  assert.equal(await connNow(w), NEW_CONN, 'the entry still holds the old connection string after the agent used it');
  assert.equal(await heldConn(w), undefined, 'the held value survived its release');
  assert.deepEqual(await w.storage.heldRotations.listed(), [], 'the index still names a released entry');
});

test('a MARKED entry\'s waiting value is left to the person\'s door — an agent\'s use writes nothing', async () => {
  const w = await agentWorld();
  await w.storage.updateDetailsFields(ACCOUNT, DB, { pinProtected: true });
  w.written.length = 0;

  await w.query();

  assert.deepEqual(w.written, [], 'an agent\'s use stored a waiting value into an entry that claims a PIN');
  assert.equal(await heldConn(w), NEW_CONN);
  assert.deepEqual(w.launched, [], 'an entry that claims a PIN was used automatically');
});

// ---- W6: the sweep's release is said to the person (the owner's decision §9.2) ----


// ---- the owner's follow-up (2026-10-03): the release right after a pulled sync is said too ----

/** The non-comment lines of `extension.ts` — where the window wires the release after a pulled sync. */
function extensionLines(): string[] {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');
  return source.split(/\r?\n/).filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
}





// ---- the security review (2026-10-03), fix 1: the mask table is read AFTER the waiting value went in ----

test("an agent's output that prints a password released by its own call is MASKED — the broker releases before it reads the mask table", async () => {
  // The grant the broker harness shares is a1/e1 "prod": an unprotected ssh entry with a rotated password waiting.
  const storage = memoryStorage(clickVscode([], sinks()));
  const prod = entry({ id: 'e1', name: 'prod', kind: 'ssh', isSshEnabled: true });
  await seedEntry(storage, prod, { password: OLD });
  await holdRotated(storage, ACCOUNT, 'e1', 'password', NEW, await fingerprintOf(OLD));
  const [{ maskEntriesFor }, { automaticOpenerFor }, quarantine] = loadEachWithVscode(['../maskEntries', '../automaticRead', '../rotationQuarantine'], clickVscode([], sinks())) as [
    typeof import('../maskEntries'),
    typeof import('../automaticRead'),
    typeof import('../rotationQuarantine'),
  ];
  // The window's hooks, as `extension.ts` passes them: the real masker and the real release.
  const w = brokerWorld({
    masker: (accountId, entityId) => maskEntriesFor(storage, accountId, entityId),
    hooks: { releaseWaiting: (accountId: string, entityId: string) => quarantine.releaseBeforeAutomaticUse(storage, accountId, entityId) },
  });
  // A non-mutating action that reads its password the automatic way — releasing the waiting one — and prints it.
  w.hold = async (): Promise<void> => {
    const opened = await automaticOpenerFor(storage, ACCOUNT)(prod, await storage.getPassword(ACCOUNT, 'e1'), 'password');
    w.result = { status: 200, body: { exitCode: 0, stdout: `the password is ${opened.kind === 'open' ? opened.value : '?'}\n`, stderr: '' } };
  };
  try {
    const { port, secret } = await share(w);

    const answer = await call(port, '/v1/use/exec', { token: secret, body: { command: 'echo $PW' } });

    assert.equal(carried(await storage.getPassword(ACCOUNT, 'e1')), NEW, 'the setup: the call did not release the waiting password');
    assert.ok(!JSON.stringify(answer.body).includes(NEW), `the agent's output carried the released password UNMASKED: ${JSON.stringify(answer.body)}`);
    assert.match(String(answer.body.stdout), /the password is /);
  } finally {
    w.server.dispose();
  }
});

test('the window hands the broker its release-before-the-table — or the test above is about a wiring no window makes', () => {
  assert.ok(
    extensionLines().some((line) => line.includes('releaseWaiting: (accountId, entityId) => releaseBeforeAutomaticUse(storage, accountId, entityId)')),
    'extension.ts never gives the broker releaseWaiting: an agent could print a released password the mask table never saw',
  );
});

// ---- the security review (2026-10-03), fix 2: the rotation reads what it replaces AFTER a waiting value went in ----

test("a rotation of an entry whose rotated value was waiting fingerprints the value it really replaced — no spurious conflict when its own store fails", async () => {
  const s = sinks();
  s.modalAnswers.push('Later');
  const stub = clickVscode([], s);
  const storage = memoryStorage(stub);
  await seedEntry(storage, dbDetails(), { 'database connection': OLD_CONN });
  await holdRotated(storage, ACCOUNT, DB, 'dbConnection', NEW_CONN, await fingerprintOf(OLD_CONN));
  const [{ rotateAction }, { rotationCurrent, storeRotated }, { automaticOpenerFor }, quarantine, { snapshotForRevision }, { NEW_SECRET_PLACEHOLDER }] = loadEachWithVscode(
    ['../rotateAction', '../rotationStore', '../automaticRead', '../rotationQuarantine', '../revisionSnapshot', '../secretRotation'],
    stub,
  ) as [typeof import('../rotateAction'), typeof import('../rotationStore'), typeof import('../automaticRead'), typeof import('../rotationQuarantine'), typeof import('../revisionSnapshot'), typeof import('../secretRotation')];
  const farSide: UseAction = {
    kind: 'db',
    action: 'query',
    mutatesSecrets: false,
    verb: 'run a query against',
    validate: () => ({ ok: true }),
    summarize: () => '',
    describeOutcome: () => 'ok',
    run: async () => {
      // The query reads its connection the automatic way — which stores the waiting value — and the far side
      // takes the new password. Then the rotation's own store fails (a keychain error).
      await automaticOpenerFor(storage, ACCOUNT)(dbDetails(), await storage.getDbConnection(ACCOUNT, DB), 'dbConnection');
      const real = storage.setDbConnection.bind(storage);
      storage.setDbConnection = () => {
        storage.setDbConnection = real;
        return Promise.reject(new Error('the keychain refused the write (injected)'));
      };
      return { status: 200, body: { exitCode: 0, stdout: 'ALTER\n', stderr: '' } };
    },
  };
  // The rotation's dependencies as `extension.ts` builds them — `current` is the window's own.
  const action = rotateAction(farSide, 'query', {
    generate: () => ({ ok: true, value: 'NEWER-generated-Pw-31d7', kind: 'password' }),
    entity: (ctx) => storage.getNode(ctx.accountId, ctx.entityId)?.details,
    current: (ctx, slot) => rotationCurrent(storage, ctx, slot),
    snapshot: (ctx, d) => snapshotForRevision(storage, ctx.accountId, { id: ctx.entityId, name: ctx.entityName, details: d }),
    record: (ctx, revision) => storage.recordRevision(ctx.accountId, ctx.entityId, revision),
    store: (ctx, slot, value, was) => storeRotated(storage, ctx, slot, value, was),
  });

  await action.run(DB_CTX, { statement: `ALTER USER app IDENTIFIED BY '${NEW_SECRET_PLACEHOLDER}'` });

  assert.equal(carried(await storage.getDbConnection(ACCOUNT, DB)), NEW_CONN, 'the setup: the waiting value did not go in during the rotation');
  assert.match(carried((await storage.heldRotations.read(ACCOUNT, DB)).dbConnection?.value) ?? '', /NEWER-generated/, 'the setup: the failed store did not hold the rotated value');
  const release = await quarantine.releaseHeld(storage, ACCOUNT, DB, 'orders-db', quarantine.UNATTENDED);
  assert.deepEqual(release.conflicts, [], "a spurious conflict: the hold's fingerprint was taken from the value the waiting one had already replaced");
  assert.match(carried(await storage.getDbConnection(ACCOUNT, DB)) ?? '', /NEWER-generated/);
});

test("the window's rotation reads what it replaces through rotationCurrent", () => {
  assert.ok(extensionLines().some((line) => line.includes('current: (ctx, slot) => rotationCurrent(storage, ctx, slot)')), "extension.ts's rotation reads the slot raw again");
});

// ---- the security review (2026-10-03), fix 3: a value is re-read by its SLOT, never because its text matches ----

/** An unprotected entry whose password and `slotLabel` both hold OLD, with a rotated password waiting. */
async function sameTextElsewhere(slotLabel: string): Promise<{ readonly storage: StorageManager; readonly stub: Record<string, unknown> }> {
  const stub = clickVscode([], sinks());
  const storage = memoryStorage(stub);
  await seedEntry(storage, details(), { password: OLD, [slotLabel]: OLD });
  await holdRotated(storage, ACCOUNT, ENTRY, 'password', NEW, await fingerprintOf(OLD));
  return { storage, stub };
}

test('a creds:// reference to NOTES whose text equals the replaced password answers the notes — never the released password', async () => {
  const { storage, stub } = await sameTextElsewhere('notes');
  const [{ entityFieldReading }] = loadEachWithVscode(['../entityFieldReading'], stub) as [typeof import('../entityFieldReading')];

  const reading = await entityFieldReading(storage, ACCOUNT, ENTRY, 'notes');

  assert.equal(carried(await storage.getPassword(ACCOUNT, ENTRY)), NEW, 'the setup: the waiting password did not go in');
  assert.deepEqual(reading, { kind: 'value', value: OLD }, `creds://…/notes was answered with the released PASSWORD: ${JSON.stringify(reading)}`);
});

test('a click on a CONFIG BODY whose text equals the replaced password gets the body — never the released password', async () => {
  const { storage, stub } = await sameTextElsewhere('config body');
  const [click] = loadEachWithVscode(['../pinClick'], stub) as [typeof import('../pinClick')];

  const opened = await click.clickedSecret(storage, ACCOUNT, OWNER, (s, a, e) => s.getConfigBody(a, e), 'write its config file', undefined);

  assert.equal(carried(await storage.getPassword(ACCOUNT, ENTRY)), NEW, 'the setup: the click did not release the waiting password');
  assert.equal(opened.kind === 'open' && opened.value, OLD, 'the click on the config body was handed the released PASSWORD');
});

// ---- the code round 3 (2026-10-03), finding 4: a slot that was EMPTY before the rotation ----

