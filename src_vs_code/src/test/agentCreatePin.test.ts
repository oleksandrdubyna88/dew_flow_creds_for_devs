import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CreateAccepted, CreateSettled, McpCreateHooks } from '../brokerMcpDoor';
import { isLockedSecret, readSecret, unlockSecret } from '../secretEnvelope';
import type { StorageManager } from '../storageManager';
import { StoredSecret, stored } from '../storedSecret';
import type { TreeNode } from '../types';
import { loadEachWithVscode } from './vscodeStub';
import { ACCOUNT, PIN, Sinks, clickVscode, locked, sinks } from './pinWorld';
import { call, code, message, share, world as broker } from './brokerWorld';

/**
 * D-B of `PLAN_agent_creates_what_the_folder_holds.md` (§4.7): an agent's `creds_create` into a folder
 * that asks for a PIN on new entries.
 *
 * <p>The person's Add honours the folder (`pinOnCreate.pinForNewEntry`); the agent's create did not — it
 * wrote the values in the clear into a folder whose whole point is that nothing in it is. Now, after
 * the person allows the creation, the window asks the folder's PIN inside the same consent step, checks
 * it the way Add does, and seals every value BEFORE `runCreate` writes anything (rule R3 of the entry-PIN
 * plan). Dismissed, not agreed to three times, or out of time: the agent is told so and nothing is
 * made.</p>
 *
 * <p>Over the real `StorageManager` with every keychain write logged (`written`, the pattern of
 * `pinWorld.ts`), and the real hooks the broker calls, in the order the door calls them.</p>
 */

const SECRET = 'hunter2-quota-token-7f3a';
const LOGIN = 'quota-bot@example.com';
const BODY = { name: 'qwen quota', kind: 'credential', secret: SECRET, fields: { login: LOGIN } };
const FAR = (): number => Date.now() + 60_000;

interface World {
  storage: StorageManager;
  hooks: McpCreateHooks;
  s: Sinks;
  stub: Record<string, unknown>;
  /** Every value the keychain was ever handed. */
  written: string[];
  /** The person's own Add, loaded in the same graph — so the wrong-PIN counts are the ones the hooks see. */
  onCreate: typeof import('../pinOnCreate');
}

interface Keychain {
  keys(): string[];
  get(k: string): Promise<string | undefined>;
  store(k: string, v: string): Promise<void>;
  delete(k: string): Promise<void>;
  onDidChange(): undefined;
}

function keychain(written: string[]): Keychain {
  const map = new Map<string, string>();
  return {
    keys: () => [...map.keys()],
    get: (k) => Promise.resolve(map.get(k)),
    store: (k, v) => {
      map.set(k, v);
      written.push(v);
      return Promise.resolve();
    },
    delete: (k) => {
      map.delete(k);
      return Promise.resolve();
    },
    onDidChange: () => undefined,
  };
}

function memento(): object {
  const map = new Map<string, unknown>();
  return {
    get: <T>(key: string, fallback?: T): T | undefined => (map.has(key) ? (map.get(key) as T) : fallback),
    update: (key: string, value: unknown): Promise<void> => {
      map.set(key, value !== null && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value);
      return Promise.resolve();
    },
  };
}

/**
 * One folder open to creation. `asks` sets the folder's preference; `others` puts one protected entry in
 * it per PIN, which is what makes a folder ask without the preference.
 */
async function world(folder: { asks?: boolean; others?: readonly string[] }, inputs: (string | undefined)[]): Promise<World> {
  // A fresh module graph per world, so the wrong-PIN counts of `pinAttempts` start at zero too.
  const s = sinks();
  const stub = clickVscode([...inputs], s);
  const written: string[] = [];
  const [storageModule, hooksModule, onCreate] = loadEachWithVscode(['../storageManager', '../mcpHooks', '../pinOnCreate'], stub) as [
    typeof import('../storageManager'),
    typeof import('../mcpHooks'),
    typeof import('../pinOnCreate'),
  ];
  const storage = new storageModule.StorageManager(memento() as never, keychain(written) as never);
  await storage.upsertAccount({ accountId: ACCOUNT, email: 'me@example.com', provider: 'google' });
  await storage.addNode(ACCOUNT, { id: 'f1', name: 'Quotas', type: 'folder', parentId: null, mcp: { create: true }, ...(folder.asks === true ? { folderAsksForPin: true } : {}) });
  for (const [at, pin] of (folder.others ?? []).entries()) {
    const id = `s${at + 1}`;
    await storage.addNode(ACCOUNT, { id, name: id, type: 'entity', parentId: 'f1', details: { id, name: id, isSshEnabled: false, kind: 'credential', pinProtected: true } });
    await storage.setPassword(ACCOUNT, id, stored(await locked('another password', pin)));
  }
  written.length = 0;
  return { storage, hooks: hooksModule.mcpCreateHooks(storage, () => undefined), s, stub, written, onCreate };
}

/** The door's order: choose, then — once the person allowed it — settle, then make only if settled. */
async function create(w: World, deadline: number = FAR()): Promise<CreateSettled> {
  const chosen = w.hooks.choose(BODY);
  assert.ok(chosen.ok, `precondition: the request fits the folder — ${chosen.ok ? '' : chosen.message}`);
  const accepted: CreateAccepted = chosen;
  const settled = await w.hooks.settle(accepted, deadline, new AbortController().signal);
  if (settled.ok) {
    await w.hooks.make(accepted, BODY, settled);
  }
  return settled;
}

function made(w: World): TreeNode[] {
  return w.storage.getNodes(ACCOUNT).filter((node) => node.type === 'entity' && !/^s\d$/.test(node.id));
}

function onlyMade(w: World): TreeNode {
  const nodes = made(w);
  assert.equal(nodes.length, 1, 'one entry was created');
  return nodes[0];
}

async function opened(value: StoredSecret | undefined, pin: string): Promise<string> {
  const read = readSecret(value);
  assert.equal(read.kind, 'locked', `stored in the clear: ${String(value)}`);
  return read.kind === 'locked' ? unlockSecret(read.envelope, ACCOUNT, pin) : '';
}

test('an agent’s entry in a folder that asks for a PIN is sealed before it is written, and never reaches the keychain in the clear', async () => {
  const w = await world({ asks: true }, ['2468', '2468']);

  const settled = await create(w);

  assert.equal(settled.ok, true, JSON.stringify(settled));
  assert.ok(w.written.length > 0, 'precondition: something was written');
  for (const value of w.written) {
    assert.ok(!value.includes(SECRET) && !value.includes(LOGIN), `the keychain was handed a value in the clear: ${value}`);
    assert.ok(isLockedSecret(stored(value)), `a value written unsealed: ${value}`);
  }
  assert.equal(w.s.boxes, 2, 'the first PIN of the folder, typed twice');
  const entry = onlyMade(w);
  assert.equal(entry.details?.pinProtected, true, 'the entry carries the mark');
  assert.equal(entry.pinEpoch, 1, 'and its first protection decision');
  assert.equal(await opened(await w.storage.getPassword(ACCOUNT, entry.id), '2468'), SECRET, 'the PIN opens what was sealed');
  assert.match(await opened(await w.storage.getFieldsRaw(ACCOUNT, entry.id), '2468'), new RegExp(LOGIN));
});

test('a declined PIN creates nothing and tells the agent', async () => {
  const w = await world({ others: [PIN] }, [undefined]);

  const settled = await create(w);

  assert.equal(settled.ok, false, 'the create went ahead without the folder’s PIN');
  assert.ok(!settled.ok && settled.code === 'denied', JSON.stringify(settled));
  assert.match(settled.ok ? '' : settled.message, /"Quotas" asks for a PIN on every new entry.*Nothing was created/s);
  assert.deepEqual(made(w), [], 'nothing was created');
  assert.deepEqual(w.written, [], 'and nothing was written, not even for a moment');
});

test('the folder’s PIN for an agent’s entry: one that fits is taken without a word, one that fits some is said — and no modal is raised', async () => {
  const fits = await world({ others: [PIN, PIN] }, [PIN]);
  assert.equal((await create(fits)).ok, true);
  onlyMade(fits);
  assert.deepEqual([...fits.s.modals, ...fits.s.infos, ...fits.s.warnings], []);

  const some = await world({ others: [PIN, '9753'] }, [PIN]);
  assert.equal((await create(some)).ok, true);
  onlyMade(some);
  assert.deepEqual(some.s.modals, [], 'a modal cannot be closed when the agent’s time runs out');
  assert.match(some.s.infos.join('\n'), /^This PIN fits 1 of the 2 protected entries in "Quotas"/);
});

test('three PINs that fit nothing create nothing, and neither the window nor the agent speaks of opening', async () => {
  const w = await world({ others: [PIN] }, ['0001', '0002', '0003']);

  const settled = await create(w);

  assert.equal(w.s.boxes, 3);
  assert.deepEqual(w.s.modals, []);
  assert.match(w.s.warnings[0], /^This PIN does not fit the protected entry in "Quotas"\. Type the PIN that it uses\.$/);
  assert.match(settled.ok ? '' : settled.message, /none of the 3 PINs typed fits its protected entries/);
  assert.deepEqual(made(w), []);
});

test('a PIN nobody gives before the consent step’s time runs out creates nothing, and the agent hears it timed out', async () => {
  const w = await world({ asks: true }, []);
  (w.stub.window as Record<string, unknown>).showInputBox = (): Promise<string> => new Promise(() => undefined);

  const settled = await create(w, Date.now() + 50);

  assert.ok(!settled.ok && settled.code === 'consent_timeout', JSON.stringify(settled));
  assert.match(settled.ok ? '' : settled.message, /not given in time.*Nothing was created/s);
  assert.deepEqual(made(w), []);
  assert.deepEqual(w.written, []);
});

test('a folder PIN not given after Allow answers the agent with the window’s sentence, and makes nothing (D-B)', async () => {
  // The PIN is asked INSIDE the consent step: the door hands `settle` the step's own deadline, taken
  // before the modal, and a refusal from it reaches the agent word for word — never a bare "denied".
  const sentence = 'The folder "Servers" asks for a PIN on every new entry, and the person did not give it. Nothing was created.';
  const w = broker({ create: 'open', settle: { ok: false, code: 'denied', message: sentence } });
  try {
    const { port } = await share(w);
    const before = Date.now();

    const answer = await call(port, '/v1/mcp/create', { body: { name: 'app-03', kind: 'ssh', secret: 'k' } });
    const after = Date.now();

    assert.equal(code(answer), 'denied');
    assert.equal(message(answer), sentence);
    assert.deepEqual(w.created, [], 'nothing was made');
    assert.equal(w.dialogs.length, 1, 'the person was asked first');
    assert.equal(w.settleDeadlines.length, 1);
    // The deadline is the clock at the moment the door took it, plus the consent step's five minutes. That moment
    // lies between the two readings above whatever the load — the old check measured `deadline - before` against
    // a one-second slack, and the slack was lost by 24 ms under a full run (#266).
    const takenAt = w.settleDeadlines[0] - 5 * 60_000;
    assert.ok(takenAt >= before && takenAt <= after, `the PIN is bounded by the consent step's five minutes, not its own: taken at ${takenAt}, the call ran from ${before} to ${after}`);
  } finally {
    w.server.dispose();
  }
});

