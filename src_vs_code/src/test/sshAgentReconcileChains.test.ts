import { AsyncLocalStorage } from 'node:async_hooks';
import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentSide, KeyReconciler, READS, Served, StorageSide } from '../sshAgentReconcile';
import type { EntityMetadata, TreeNode } from '../types';

/**
 * #257: how the reconciler runs. Fakes on both sides, no vault and no agent — what is under test is the ORDER and the
 * ISOLATION of the re-reads: one key's slow or failing read never holds another's, a read that never answers ends, and
 * the mark-clearing write does not run inside the lease of the writer whose event started it.
 */

const ACCOUNT = 'a1';
const BOUND_MS = 40;
const ok = (fingerprint = 'f1'): Served => ({ ok: true, fingerprint });

const nodeOf = (id: string, marked = true): TreeNode => ({ id, name: id, type: 'entity', parentId: null, details: { id, name: id, kind: 'sshkey', sshAgent: marked ? true : undefined } as EntityMetadata });

/** A read a test settles itself. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const tick = (): Promise<void> => new Promise((done) => setImmediate(done));

interface Setup {
  reconciler: KeyReconciler;
  loads: string[];
  served: string[];
  unloaded: string[];
  marksCleared: string[];
  logs: string[];
  told: string[];
  nodes: Map<string, TreeNode>;
}

function setup(ids: string[], load: (id: string) => Promise<Served>, extra: { updateDetailsFields?: StorageSide['updateDetailsFields'] } = {}): Setup {
  const nodes = new Map(ids.map((id) => [id, nodeOf(id)]));
  const loaded = new Set(ids);
  const s = { loads: [], served: [], unloaded: [], marksCleared: [], logs: [], told: [] } as unknown as Setup;
  const agent: AgentSide = {
    loadedOf: () => [...loaded].map((entityId) => ({ entityId, accountId: ACCOUNT, name: entityId })),
    retire: (id) => (loaded.delete(id) ? { name: id, fingerprint: 'f1', windowed: false } : undefined),
    unload: (id) => {
      s.unloaded.push(id);
      s.reconciler.forget(id);
      return loaded.delete(id);
    },
    stopWhenEmpty: () => undefined,
    noteChange: () => undefined,
    load: async (_account, details: EntityMetadata) => {
      s.loads.push(details.id);
      const result = await load(details.id);
      if (result.ok) {
        s.served.push(details.id);
      }
      return result;
    },
  };
  const storage: StorageSide = {
    getAccount: () => ({ accountId: ACCOUNT }),
    getNode: (_account, id) => nodes.get(id),
    updateDetailsFields: extra.updateDetailsFields ?? ((_a, id) => (s.marksCleared.push(id), Promise.resolve())),
  };
  const logs = (line: string): void => void s.logs.push(line);
  const tell = (text: string): void => void s.told.push(text);
  Object.assign(s, { nodes, reconciler: new KeyReconciler(agent, storage, logs, tell, BOUND_MS) });
  return s;
}

const written = (id: string): { accountId: string; entityId: string } => ({ accountId: ACCOUNT, entityId: id });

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
