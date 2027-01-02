import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AlwaysRun } from '../alwaysRun';
import type { EntityFormOptions, EntityFormValues } from '../entityFormShape';
import { isLockedSecret, readSecret, unlockSecret } from '../secretEnvelope';
import type { StorageManager } from '../storageManager';
import { StoredSecret, stored } from '../storedSecret';
import type { EntityMetadata, TreeNode } from '../types';
import { loadEachWithVscode } from './vscodeStub';
import { ACCOUNT, PIN, Sinks, clickVscode, locked, memoryStorage, sinks } from './pinWorld';

/**
 * A person's Add into a folder that asks for a PIN — rule R3 of the entry-PIN plan on the one create
 * path that did not keep it (`PLAN_typed_stored_secrets.md` §2.7, found on 2026-09-30).
 *
 * <p>The handler wrote every value through the storage itself and sealed afterwards with
 * `applyCreatePin`, "because it wraps what is THERE" — the "write, then protect" order R3 rejected for
 * Edit, and the one the agent's create in the same folder was deliberately built without. A process
 * killed between the two left the new entry's values in the clear in the keychain under a node that
 * claimed nothing. Now the additions go through the same sealing writer the agent's create uses, so
 * the keychain never sees a value of such an entry unsealed, and `applyCreatePin` runs after as the
 * idempotent sweep, the history and the mark.</p>
 *
 * <p>Over the REAL `StorageManager` with every keychain write logged (`written`, the pattern of
 * `pinWorld.ts`) and the real `credSshManager.addEntity` handler; the form is a mock that posts what a
 * person typed.</p>
 */

const SECRET = 'hunter2-typed-into-the-form';
const NOTE = 'a note typed into the form';
const LOGIN = 'quota-bot@example.com';
const FIRST_PIN = '2468';
const OTHER_PIN = '9753';

type Handler = (...args: unknown[]) => unknown;

interface World {
  readonly storage: StorageManager;
  readonly s: Sinks;
  /** Every value the keychain was ever handed, in order — R3 is about the moment between two writes. */
  readonly written: string[];
  /** The PIN boxes' answers; a second run pushes its own. */
  readonly inputs: (string | undefined)[];
  add(): Promise<void>;
  /** The entry's own door, as a click opens it: asks for its PIN unless this window opened it before. */
  open(id: string): Promise<boolean>;
  /** The PIN for the first value of an entry that was protected while it was empty. */
  firstPin(id: string, name: string): Promise<string | undefined>;
  entries(): TreeNode[];
}

/** What the form posts: a password, a note and a login — three slots, so a kill can land between two. */
function posted(id: string): EntityFormValues {
  return {
    details: { id, name: 'prod-db', isSshEnabled: false, kind: 'credential' } as EntityMetadata,
    newPassword: SECRET,
    newNotes: NOTE,
    newFields: { login: LOGIN },
    clearPassword: false,
    clearPrivateKey: false,
    clearVpnConfig: false,
    clearDbConnection: false,
    clearAttachment: false,
    clearImage: false,
    clearTotp: false,
    clearHostKey: false,
    dependsOnColors: [],
  } as EntityFormValues;
}

/**
 * One folder to add into. `asks` sets the folder's preference (the first PIN here is typed twice);
 * `others` puts one protected entry in it per PIN — `s1`, `s2`… — which makes the folder ask and check.
 */
async function world(folder: { asks?: boolean; others?: readonly string[] }, inputs: (string | undefined)[]): Promise<World> {
  const s = sinks();
  const queue = [...inputs];
  const stub = clickVscode(queue, s);
  const written: string[] = [];
  const storage = memoryStorage(stub, written);
  await storage.upsertAccount({ accountId: ACCOUNT, email: 'me@example.com', provider: 'google' });
  await storage.addNode(ACCOUNT, { id: 'f1', name: 'Production', type: 'folder', parentId: null, ...(folder.asks === true ? { folderAsksForPin: true } : {}) });
  for (const [at, pin] of (folder.others ?? []).entries()) {
    const id = `s${at + 1}`;
    await storage.addNode(ACCOUNT, { id, name: `cache-${at + 1}`, type: 'entity', parentId: 'f1', details: { id, name: `cache-${at + 1}`, isSshEnabled: false, kind: 'credential', pinProtected: true } as EntityMetadata });
    await storage.setPassword(ACCOUNT, id, stored(await locked('another password', pin)));
  }
  const handlers = new Map<string, Handler>();
  const [mod, prompts, onCreate] = loadEachWithVscode(['../commands/treeMutationCommands', '../pinPrompt', '../pinOnCreate'], stub, {
    '../entityFormPanel': { showEntityForm: (options: EntityFormOptions): Promise<EntityFormValues> => Promise.resolve(posted(options.entityId)) },
  }) as [typeof import('../commands/treeMutationCommands'), typeof import('../pinPrompt'), typeof import('../pinOnCreate')];
  (require('../envCollectionRef') as typeof import('../envCollectionRef')).setEnvCollection({ replace: () => undefined, delete: () => undefined } as never);
  mod.registerTreeMutationCommands({
    alwaysRun: new AlwaysRun({ get: () => undefined, update: () => Promise.resolve() }, () => undefined),
    announceArrival: () => Promise.resolve(),
    log: { write: (): void => undefined },
    doorsFor: () => ({}),
    mutated: () => undefined,
    policyOf: () => undefined,
    register: (command: string, handler: Handler) => handlers.set(command, handler),
    storage,
    transports: {},
    vaultKeys: { noteUserActivity: () => undefined },
  } as never);
  written.length = 0;
  return {
    storage,
    s,
    written,
    inputs: queue,
    add: async () => {
      const handler = handlers.get('credSshManager.addEntity');
      assert.ok(handler !== undefined, 'addEntity is not registered — nothing would run');
      await handler({ kind: 'node', accountId: ACCOUNT, node: storage.getNode(ACCOUNT, 'f1') });
    },
    open: async (id) => (await prompts.admitEntry(storage, ACCOUNT, id, storage.getNode(ACCOUNT, id)?.name ?? id)) !== undefined,
    firstPin: (id, name) => onCreate.firstPinFor(storage, ACCOUNT, { id, name, parentId: 'f1' }),
    entries: () => storage.getNodes(ACCOUNT).filter((node) => node.type === 'entity' && !/^s\d$/.test(node.id)),
  };
}

function onlyMade(w: World): TreeNode {
  const nodes = w.entries();
  assert.equal(nodes.length, 1, `one entry was created, found ${nodes.length}`);
  return nodes[0];
}

/** A slot that must be SEALED — opened with `pin`, or the assertion names what is stored. */
async function opened(value: StoredSecret | undefined, pin: string): Promise<string> {
  const read = readSecret(value);
  assert.equal(read.kind, 'locked', `stored in the clear: ${String(value)}`);
  return read.kind === 'locked' ? unlockSecret(read.envelope, ACCOUNT, pin) : '';
}

function everySealed(w: World): void {
  for (const value of w.written) {
    assert.ok(!value.includes(SECRET) && !value.includes(NOTE) && !value.includes(LOGIN), `the keychain was handed a value in the clear: ${value}`);
    assert.ok(isLockedSecret(stored(value)), `a value written unsealed: ${value}`);
  }
}

test('a person’s Add into a folder that asks for a PIN never writes a value in the clear — the keychain write log sees only sealed values', async () => {
  const w = await world({ asks: true }, [FIRST_PIN, FIRST_PIN]);

  await w.add();

  assert.equal(w.s.boxes, 2, 'the first PIN of the folder, typed twice');
  assert.ok(w.written.length > 0, 'precondition: something was written');
  everySealed(w);
  const entry = onlyMade(w);
  assert.equal(entry.details?.pinProtected, true, 'the entry carries the mark');
  assert.equal(entry.pinEpoch, 1, 'and its first protection decision');
  assert.equal(await opened(await w.storage.getPassword(ACCOUNT, entry.id), FIRST_PIN), SECRET, 'the PIN opens what was sealed');
  assert.equal(await opened(await w.storage.getNotes(ACCOUNT, entry.id), FIRST_PIN), NOTE);
  assert.match(await opened(await w.storage.getFieldsRaw(ACCOUNT, entry.id), FIRST_PIN), new RegExp(LOGIN));
});

/** What the window said about a PIN, outside the boxes: the questions and the messages. */
function saidAboutPins(w: World): string[] {
  return [...w.s.modals, ...w.s.infos, ...w.s.warnings].filter((text) => /PIN|open|unlock/i.test(text));
}

/** Nothing was made and nothing written — what a declined or unconfirmed PIN must leave behind. */
function nothingMade(w: World): void {
  assert.deepEqual(w.entries(), []);
  assert.deepEqual(w.written, []);
}

test('Add asks for the PIN of the folder and opens nothing: every other entry still asks for its PIN, also when all have the same one', async () => {
  const w = await world({ others: [PIN, PIN] }, [PIN]);

  await w.add();

  assert.deepEqual(w.s.boxTitles, ['PIN of the folder "Production"']);
  assert.match(w.s.boxPrompts[0], /^Needed to add to this folder: .*Typing it here unlocks none of them\./);
  assert.deepEqual(saidAboutPins(w), [], 'a PIN that fits every protected entry needs no question and no message');
  everySealed(w);
  const made = onlyMade(w);
  assert.equal(await opened(await w.storage.getPassword(ACCOUNT, made.id), PIN), SECRET, 'sealed under the PIN the folder already uses');
  for (const id of ['s1', 's2', made.id]) {
    const before = w.s.boxes;
    w.inputs.push(undefined);
    assert.equal(await w.open(id), false, `${id} opened without its PIN after Add`);
    assert.equal(w.s.boxes, before + 1, `${id} did not ask for its PIN after Add`);
  }
  // The control: an entry that WAS opened asks no more, so the boxes above are what "locked" looks like.
  w.inputs.push(PIN);
  assert.equal(await w.open('s1'), true);
  const after = w.s.boxes;
  assert.equal(await w.open('s1'), true);
  assert.equal(w.s.boxes, after);
});

test('a PIN that fits only some of the entries is a question about the PINs of the folder: declined, nothing is made; agreed, it is typed once', async () => {
  const w = await world({ others: [PIN, OTHER_PIN] }, [PIN]);

  await w.add();

  assert.deepEqual(w.s.modals, ['This PIN fits 1 of the 2 protected entries in "Production", so the folder seems to use more than one PIN. It will be the PIN of the new entry.']);
  nothingMade(w);

  w.inputs.push(PIN);
  w.s.modalAnswers.push('Use this PIN');
  await w.add();

  assert.equal(w.s.boxes, 2, 'one box for each Add');
  assert.equal(await opened(await w.storage.getPassword(ACCOUNT, onlyMade(w).id), PIN), SECRET);
});

test('a PIN that fits no entry is typed a second time before anything gets it', async () => {
  for (const again of ['9735', undefined]) { // another PIN, and Escape
    const stopped = await world({ others: [PIN] }, [OTHER_PIN, again]);
    stopped.s.modalAnswers.push('Use this PIN');
    await stopped.add();

    assert.match(stopped.s.modals.join('\n'), /^This PIN does not fit the protected entry in "Production"\. If it was a typing mistake, cancel and start again\./);
    assert.deepEqual(stopped.s.boxTitles, ['PIN of the folder "Production"', 'Confirm the new PIN for "Production"']);
    nothingMade(stopped);
  }

  const meant = await world({ others: [PIN] }, [OTHER_PIN, OTHER_PIN]);
  meant.s.modalAnswers.push('Use this PIN');
  await meant.add();

  everySealed(meant);
  assert.equal(await opened(await meant.storage.getPassword(ACCOUNT, onlyMade(meant).id), OTHER_PIN), SECRET);
});

test('the first value of an entry protected while it was empty: the box names the entry, and only that entry is open afterwards', async () => {
  const w = await world({ others: [PIN] }, [PIN]);

  assert.equal(await w.firstPin('mail', 'mail'), PIN);

  assert.match(w.s.boxPrompts.join('\n'), /^Needed to protect "mail"/);
  assert.deepEqual(saidAboutPins(w), []);
  await w.storage.addNode(ACCOUNT, { id: 'mail', name: 'mail', type: 'entity', parentId: 'f1', details: { id: 'mail', name: 'mail', isSshEnabled: false, pinProtected: true } as EntityMetadata });
  await w.storage.setPassword(ACCOUNT, 'mail', stored(await locked('the first value')));
  w.inputs.push(undefined);
  assert.equal(await w.open('mail'), true, 'the entry asked again for the PIN its first value was just sealed with');
  assert.equal(await w.open('s1'), false, 'the PIN typed for one entry opened another');
});
