import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lockSecret } from '../secretEnvelope';
import { ProfileSnapshot, emptySnapshot } from '../syncMerge';
import { TreeNode } from '../types';
import { ACCOUNT, PIN, clickVscode, memoryStorage, sinks } from './pinWorld';
import { KEY, envelope, manager, node, world } from './syncWorld';

/** #579: one value of a shape this build cannot read must not stop its account's sync, whichever side holds it. */

function holding(id: string, value: string): ProfileSnapshot {
  return { ...emptySnapshot(), nodes: [{ ...node(id, id), updatedAt: 100, v: { [id]: 1 } } as TreeNode], passwords: { [id]: value } };
}

/** One real cycle of a computer that holds `local` against a vault that holds `remote`: what each side has after it. */
async function synced(local: ProfileSnapshot, remote: ProfileSnapshot): Promise<{ here: unknown; pushed: unknown }> {
  const storage = memoryStorage(clickVscode([], sinks()));
  await storage.upsertAccount({ accountId: ACCOUNT, email: 'me@corp.com', provider: 'google' });
  await storage.applySnapshot(ACCOUNT, local);
  const w = world();
  const cycle = manager(w, { raw: envelope(), key: KEY, remoteNodes: remote.nodes, remoteExtra: { passwords: remote.passwords } }, storage as never);
  try {
    await cycle.syncNow();
  } finally {
    cycle.dispose();
  }
  return { here: (await storage.getSnapshot(ACCOUNT)).passwords, pushed: w.writes.map((text) => (JSON.parse(text) as ProfileSnapshot).passwords) };
}

test('a damaged value on either computer is carried as it is, and the other entries sync', async () => {
  const whole = JSON.parse(await lockSecret('pw', ACCOUNT, PIN)) as { lock: object };
  for (const damaged of ['{"v":1,"lock":null}', JSON.stringify({ v: 1, lock: { ...whole.lock, sealed: null } })]) {
    const odd = holding('odd', damaged);
    const healthy = holding('healthy', 'pw');
    const both = { odd: damaged, healthy: 'pw' };
    assert.deepEqual(await synced(odd, healthy), { here: both, pushed: [both] }, 'held here');
    assert.deepEqual(await synced(healthy, odd), { here: both, pushed: [both] }, 'arriving');
  }
});
