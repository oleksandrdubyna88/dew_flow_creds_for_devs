import { AsyncLocalStorage } from 'node:async_hooks';
import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentSide, KeyReconciler, READS, Served, StorageSide } from '../sshAgentReconcile';
import { privateKeySecretKey } from '../secretKeys';
import type { EntityMetadata, TreeNode } from '../types';

/**
 * #257: how the reconciler runs. Fakes on both sides, no vault and no agent — what is under test is the ORDER and the
 * ISOLATION of the re-reads: one key's slow or failing read never holds another's, a read that never answers ends, and
 * the mark-clearing write does not run inside the lease of the writer whose event started it.
 */

const ACCOUNT = 'a1';
const BOUND_MS = 40;
const ok = (fingerprint = 'f1'): Served => ({ ok: true, fingerprint });

const detailsOf = (id: string, marked: boolean): EntityMetadata => ({ id, name: id, kind: 'sshkey', isSshEnabled: false, sshAgent: marked ? true : undefined });

const nodeOf = (id: string, marked = true): TreeNode => ({ id, name: id, type: 'entity', parentId: null, details: detailsOf(id, marked) });

/** A read a test settles itself. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const tick = (): Promise<void> => new Promise((done) => setImmediate(done));

/** What the fakes record, plus the reconciler under test. */
interface Setup extends Recorded {
  reconciler: KeyReconciler;
}

interface Recorded {
  loads: string[];
  served: string[];
  unloaded: string[];
  marksCleared: string[];
  logs: string[];
  told: string[];
  nodes: Map<string, TreeNode>;
  /** The keys the fake agent serves now. */
  loaded: Set<string>;
  /** The generation of each served key: a key served again under the same id is a new one ({@link servedAgain}). */
  generations: Map<string, number>;
  /** How many times the reconciler walked the served keys (`loadedOf`) and asked the slot index (`servesSlot`). */
  walks: { loadedOf: number; servesSlot: number };
}

function setup(ids: string[], load: (id: string) => Promise<Served>, extra: { updateDetailsFields?: StorageSide['updateDetailsFields'] } = {}): Setup {
  const record: Recorded = {
    loads: [], served: [], unloaded: [], marksCleared: [], logs: [], told: [], nodes: new Map(ids.map((id) => [id, nodeOf(id)])), loaded: new Set(ids),
    generations: new Map(ids.map((id) => [id, 1])), walks: { loadedOf: 0, servesSlot: 0 },
  };
  const holder: { reconciler?: KeyReconciler } = {}; // the agent's `unload` tells the reconciler, as the real one does
  const agent: AgentSide = {
    loadedOf: () => {
      record.walks.loadedOf += 1;
      return [...record.loaded].map((entityId) => ({ entityId, accountId: ACCOUNT, name: entityId, generation: record.generations.get(entityId) ?? 0, pinProtected: false }));
    },
    servesSlot: (secretKey) => {
      record.walks.servesSlot += 1;
      return [...record.loaded].some((entityId) => privateKeySecretKey(ACCOUNT, entityId) === secretKey);
    },
    retire: (id) => (record.loaded.delete(id) ? { name: id, fingerprint: 'f1', windowed: false } : undefined),
    unload: (id) => {
      record.unloaded.push(id);
      holder.reconciler?.forget(id);
      return record.loaded.delete(id);
    },
    stopWhenEmpty: () => undefined,
    noteChange: () => undefined,
    load: async (_account, details) => {
      record.loads.push(details.id);
      const result = await load(details.id);
      if (result.ok) {
        record.served.push(details.id);
      }
      return result;
    },
  };
  const storage: StorageSide = {
    getAccount: () => ({ accountId: ACCOUNT }),
    getNode: (_account, id) => record.nodes.get(id),
    updateDetailsFields: extra.updateDetailsFields ?? ((_a, id) => (record.marksCleared.push(id), Promise.resolve())),
  };
  const reconciler = new KeyReconciler(agent, storage, (line) => void record.logs.push(line), (text) => void record.told.push(text), BOUND_MS);
  holder.reconciler = reconciler;
  return { ...record, reconciler };
}

const written = (id: string): { accountId: string; entityId: string } => ({ accountId: ACCOUNT, entityId: id });

/** *Add to SSH Agent* served the key again, as a new generation — the person's own load, which tells the reconciler nothing. */
function servedAgain(s: Setup, id: string): void {
  s.loaded.add(id);
  s.generations.set(id, (s.generations.get(id) ?? 0) + 1);
}

test('C1 one key\'s slow re-read does not hold another key\'s', { timeout: 3000 }, async () => {
  const slow = deferred<Served>();
  const s = setup(['slow', 'quick'], (id) => (id === 'slow' ? slow.promise : Promise.resolve(ok())));

  s.reconciler.onChange(written('slow'));
  s.reconciler.onChange(written('quick'));
  await tick();
  await tick();

  assert.deepEqual(s.served, ['quick'], 'the quick key is served again while the slow one is still being read');
  slow.resolve(ok());
  await s.reconciler.settled();
  assert.deepEqual(s.served.sort(), ['quick', 'slow']);
});

test('C2 a re-read that never answers ends at the bound: the key is let go, logged, told and unmarked, and a late answer is refused', { timeout: 3000 }, async () => {
  const never = deferred<Served>();
  const s = setup(['k'], () => never.promise);

  s.reconciler.onChange(written('k'));
  await s.reconciler.settled();

  assert.match(s.logs.join('\n'), /"k" is no longer served: its stored key could not be verified \(Error: no answer within 40 ms\)/);
  assert.equal(s.told.length, 1, 'the person is told once');
  assert.deepEqual(s.marksCleared, ['k']);
  assert.deepEqual(s.unloaded, ['k'], 'unloaded, which is what refuses the read that answers after the bound');
});

test('C8 the notice names the next step that fits the failure: fix a key that is not usable, try again when the read could not be checked', async () => {
  const bad = setup(['k'], () => Promise.resolve({ ok: false, reason: 'the stored value is not a private key' }));
  bad.reconciler.onChange(written('k'));
  await bad.reconciler.settled();
  assert.match(bad.told[0], /cannot be used/);
  assert.match(bad.told[0], /Fix the key/);
  assert.doesNotMatch(bad.told[0], /Add to SSH Agent again/);

  const never = setup(['k'], () => deferred<Served>().promise);
  never.reconciler.onChange(written('k'));
  await never.reconciler.settled();
  assert.match(never.told[0], /could not be checked/);
  assert.match(never.told[0], /Try Add to SSH Agent again/);
  assert.doesNotMatch(never.told[0], /Fix the key/);

  const pin = setup(['k'], () => Promise.resolve({ ok: false, reason: '"k" is protected with its own PIN, so it cannot be used automatically.', pin: true }));
  pin.reconciler.onChange(written('k'));
  await pin.reconciler.settled();
  assert.match(pin.told[0], /needs its PIN/, 'a key under an entry PIN is not called broken');
  assert.match(pin.told[0], /Add to SSH Agent and enter the PIN/);
  assert.doesNotMatch(pin.told[0], /Fix the key/);
});

test('C11 a reconciler stopped with its window acts on no read that answers afterwards: no mark cleared, nothing said, nothing unloaded', async () => {
  const late = deferred<Served>();
  const s = setup(['k'], () => late.promise);

  s.reconciler.onChange(written('k')); // retired, its re-read under way
  await tick();
  s.reconciler.stop(); // the agent is disposed with its window
  late.resolve({ ok: false, reason: '"k" was not served: the SSH agent was closed with its window.' });
  await s.reconciler.settled();

  assert.deepEqual(s.marksCleared, [], 'a closed agent is no verdict on the key');
  assert.deepEqual(s.told, []);
  assert.deepEqual(s.unloaded, []);
});

test('C2b an OLD read that times out leaves alone a key the person removed and added again meanwhile', { timeout: 3000 }, async () => {
  const never = deferred<Served>();
  const s = setup(['k'], () => never.promise);

  s.reconciler.onChange(written('k')); // the key is replaced: retired, its re-read waits
  await tick();
  s.reconciler.forget('k'); // the person chooses Remove from SSH Agent ...
  s.loaded.add('k'); // ... and Add to SSH Agent: a new key is served under the same id
  await s.reconciler.settled(); // the old read gives up at the bound

  assert.deepEqual(s.unloaded, [], 'the old read does not unload what it does not own');
  assert.equal(s.loaded.has('k'), true, 'the key the person added is still served');
  assert.deepEqual(s.told, [], 'and nobody is told about a read that no longer matters');
});

test('C2c a read attempt that times out after Add to SSH Agent served the key again revokes nothing: the later load owns the key', { timeout: 3000 }, async () => {
  const never = deferred<Served>();
  const s = setup(['k'], () => never.promise);

  s.reconciler.onChange(written('k')); // the key is replaced: retired, its re-read hangs
  await tick();
  servedAgain(s, 'k'); // the person adds it meanwhile: no Remove, so the reconciler still waits on its own read
  await s.reconciler.settled(); // that read gives up at the bound

  assert.deepEqual(s.unloaded, [], 'the timeout of a superseded attempt does not unload the key the person added');
  assert.equal(s.loaded.has('k'), true);
  assert.deepEqual(s.told, [], 'nobody is told about a read that no longer decides anything');
  assert.deepEqual(s.marksCleared, [], 'and the mark the Add set stays');
});

test('C7 a keychain change that is no served key\'s slot walks nothing; a served key\'s slot, and every tree or whole-profile change, are still checked', async () => {
  let looks = 0;
  const s = setup(['k'], () => Promise.resolve(ok()));
  const real = s.nodes.get.bind(s.nodes);
  s.nodes.get = (id: string) => (looks++, real(id)); // every look at the vault is counted
  const walked = (change: Parameters<KeyReconciler['onChange']>[0]): number => {
    looks = 0;
    s.reconciler.onChange(change);
    return looks;
  };

  assert.equal(walked({ secretKey: 'a1_k' }), 0, 'a password slot');
  assert.equal(walked({ secretKey: 'a1_k:notes' }), 0, 'another kind of slot of the same entry');
  assert.equal(walked({ secretKey: 'a1_other:sshPrivateKey' }), 0, 'the key slot of an entry that is not served');
  assert.ok(walked({ accountId: ACCOUNT }) > 0, 'a tree change is checked');
  assert.ok(walked({ accountId: ACCOUNT, whole: true }) > 0, 'a whole-profile change is checked');
  await s.reconciler.settled();
  s.loaded.add('k');
  assert.ok(walked({ secretKey: 'a1_k:sshPrivateKey' }) > 0, 'the slot of a served key is checked');
});

test('C9 a keychain word is placed by its NAME: a word that is no key slot asks nothing, a key slot asks the index once and walks no key', () => {
  const s = setup(['k'], () => Promise.resolve(ok()));
  const asked = (secretKey: string): { loadedOf: number; servesSlot: number } => {
    s.walks.loadedOf = 0;
    s.walks.servesSlot = 0;
    s.reconciler.onChange({ secretKey });
    return { ...s.walks };
  };

  assert.deepEqual(asked('a1_k'), { loadedOf: 0, servesSlot: 0 }, 'a password slot: not even the index');
  assert.deepEqual(asked('a1_k:notes'), { loadedOf: 0, servesSlot: 0 }, 'another kind of slot');
  assert.deepEqual(asked('a1_other:sshPrivateKey'), { loadedOf: 0, servesSlot: 1 }, 'the slot of an entry not served: one question to the index, no walk');
  assert.equal(asked('a1_k:sshPrivateKey').servesSlot, 1, 'the slot of a served key');
});

test('C10 a write that names one key\'s slot looks only at that key; a tree event still looks at every key waiting', async () => {
  const never = deferred<Served>();
  const s = setup(['a', 'b', 'c'], () => never.promise);
  const looked: string[] = [];
  const real = s.nodes.get.bind(s.nodes);
  s.nodes.get = (id: string) => (looked.push(id), real(id));
  s.reconciler.onChange(written('a')); // a and b wait to be read again, their reads held
  s.reconciler.onChange(written('b'));
  await tick();

  looked.length = 0;
  s.reconciler.onChange(written('c'));
  assert.deepEqual([...new Set(looked)], ['c'], 'a and b were not looked at for the slot of c');

  looked.length = 0;
  s.reconciler.onChange({ accountId: ACCOUNT });
  assert.deepEqual([...new Set(looked)].sort(), ['a', 'b', 'c'], 'a tree event keeps the broad look');
  never.resolve(ok());
  await s.reconciler.settled();
});

test('C3 a read that keeps going stale is read again, and let go after the bound of reads — no more', async () => {
  const s = setup(['k'], () => Promise.resolve({ ok: false, reason: 'written while it was read', changed: true }));

  s.reconciler.onChange(written('k'));
  await s.reconciler.settled();

  assert.equal(s.loads.length, READS, 'it was read exactly the bounded number of times');
  assert.match(s.logs.join('\n'), /kept changing while it was read/);
  assert.deepEqual(s.marksCleared, ['k']);
});

test('C4 a read that is stale once and then fresh is served', async () => {
  let attempt = 0;
  const s = setup(['k'], () => Promise.resolve(++attempt === 1 ? { ok: false, reason: 'stale', changed: true } : ok()));

  s.reconciler.onChange(written('k'));
  await s.reconciler.settled();

  assert.deepEqual(s.served, ['k']);
  assert.equal(s.loads.length, 2);
  assert.deepEqual(s.marksCleared, []);
});

test('C5 the mark-clearing write runs outside the lease of the writer whose event started it', async () => {
  const lease = new AsyncLocalStorage<string>();
  const seen: Array<string | undefined> = [];
  const s = setup(['k'], () => Promise.resolve(ok()), {
    updateDetailsFields: () => {
      seen.push(lease.getStore());
      return Promise.resolve();
    },
  });
  s.nodes.set('trash', { id: 'trash', name: 'Trash', type: 'folder', parentId: null, isTrash: true });
  s.nodes.set('k', { ...nodeOf('k'), parentId: 'trash' }); // the entry went to the Trash: its mark is cleared by a write of its own

  lease.run('the writer\'s lease', () => s.reconciler.onChange({ accountId: ACCOUNT }));
  await s.reconciler.settled();

  assert.equal(seen.length, 1, 'the mark was cleared');
  assert.equal(seen[0], undefined, 'and not inside the writer\'s context, where the lease would nest it');
});
