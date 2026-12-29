import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptySnapshot, mergeProfiles, ProfileSnapshot } from '../syncMerge';
import { Tombstone } from '../versionVector';
import { lockSecret } from '../secretEnvelope';
import { EntityMetadata, TreeNode } from '../types';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function node(
  id: string,
  updatedAt: number,
  v: Record<string, number>,
  extra?: Partial<TreeNode>,
): TreeNode {
  return { id, name: `node-${id}`, type: 'entity', updatedAt, v, ...extra };
}

function snap(partial?: Partial<ProfileSnapshot>): ProfileSnapshot {
  return { ...emptySnapshot(), ...partial };
}

// ---- basic union / secret plumbing (unchanged behaviour) ----

test('union: nodes existing on only one side survive on both', () => {
  const local = snap({ nodes: [node('a', 100, { A: 1 })], passwords: { a: 'pa' } });
  const remote = snap({ nodes: [node('b', 200, { B: 1 })], passwords: { b: 'pb' } });
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.deepEqual(merged.nodes.map((n) => n.id).sort(), ['a', 'b']);
  assert.deepEqual(merged.passwords, { a: 'pa', b: 'pb' });
});

test('an entry whose only change is its agent access is a change the vault must receive (#160)', () => {
  // Unticking the agent-access switch rewrites details.mcp and nothing else. The ladder is vault data, so the
  // merged node carries the new one and the remote is rewritten — nothing is special-cased as machine-local.
  const details = (mcp: EntityMetadata['mcp']): Partial<TreeNode> => ({ details: { id: 'x', name: 'node-x', kind: 'credential', isSshEnabled: false, mcp } });
  const local = snap({ nodes: [node('x', 200, { A: 2 }, details({}))] });
  const remote = snap({ nodes: [node('x', 100, { A: 1 }, details({ view: true, use: true }))] });
  const { merged, remoteChanged } = mergeProfiles(local, remote, NOW);
  assert.deepEqual(merged.nodes[0]?.details?.mcp, {});
  assert.equal(remoteChanged, true, 'the vault still has the switch on, so it must be rewritten');
});

// ---- causality: a dominating vector wins regardless of updatedAt ----

test('a causally-later edit wins even with a LOWER wall-clock (clock skew)', () => {
  // Device A edited twice (A:2); device B's copy is causally behind (A:1)
  // but has a higher — skewed — timestamp. Causality must beat the clock.
  const local = snap({ nodes: [node('x', 50, { A: 2 }, { name: 'A latest' })], passwords: { x: 'new' } });
  const remote = snap({ nodes: [node('x', 9_999, { A: 1 }, { name: 'stale' })], passwords: { x: 'old' } });
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes[0].name, 'A latest');
  assert.equal(merged.passwords.x, 'new');
});

// ---- deletion / resurrection by causality ----

test('a deletion propagates; a causally-newer edit resurrects', () => {
  const del: Tombstone = { deletedAt: NOW - DAY, v: { A: 2 } };
  const gone = mergeProfiles(
    snap({ nodes: [node('x', NOW - 2 * DAY, { A: 1 })], passwords: { x: 'p' } }),
    snap({ tombstones: { x: del } }),
    NOW,
  ).merged;
  assert.equal(gone.nodes.length, 0);

  const alive = mergeProfiles(
    snap({ nodes: [node('x', NOW, { A: 3 })], passwords: { x: 'p' } }), // edit after delete
    snap({ tombstones: { x: del } }),
    NOW,
  ).merged;
  assert.equal(alive.nodes.length, 1);
});

// ---- THE rollback guard: stale backup after tombstone GC ----

test('a >90-day-old backup cannot resurrect a deleted entry after tombstone GC', () => {
  // History on this machine: x created (A:1) then deleted (A:2); the tombstone
  // has since been garbage-collected, but the horizon still remembers A:2.
  const local = snap({ horizon: { A: 2 } }); // no node, no tombstone left
  // Attacker restores an ancient backup as the remote: x is "alive" at A:1.
  const remote = snap({ nodes: [node('x', NOW - 100 * DAY, { A: 1 })], passwords: { x: 'leaked' } });
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes.length, 0, 'phantom must be rejected');
  assert.equal(merged.passwords.x, undefined);
});

test('a genuinely new offline node (beyond the horizon) is NOT rejected as a phantom', () => {
  const local = snap({ horizon: { A: 2 } });
  const remote = snap({ nodes: [node('x', NOW, { A: 5 })], passwords: { x: 'real' } }); // A:5 > horizon
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes.length, 1);
  assert.equal(merged.passwords.x, 'real');
});

test('tombstones past the TTL are hard-deleted but the horizon retains their vector', () => {
  const old: Tombstone = { deletedAt: NOW - 91 * DAY, v: { A: 9 } };
  const { merged } = mergeProfiles(snap({ tombstones: { x: old } }), snap(), NOW);
  assert.equal(merged.tombstones.x, undefined); // GC'd
  assert.equal(merged.horizon.A, 9); // but remembered
});

// ---- D12: sync never silently reverts protection (entry-PIN plan §5.9) ----
//
// Every case runs in BOTH argument orders: which machine is "local" must not change the outcome, and
// a rule that only held one way round would hold on one machine and flip back on the other.

let sealedValue: Promise<string> | undefined;
/** A real envelope — the merge decides "sealed" from the envelopes, so a hand-made shape would prove nothing. */
const sealed = (): Promise<string> => (sealedValue ??= lockSecret('the card', 'a1', '1234'));

/** Both argument orders, and the merged node and slots for `x` — which must agree. */
function bothOrders(a: ProfileSnapshot, b: ProfileSnapshot): ProfileSnapshot[] {
  const ab = mergeProfiles(a, b, NOW).merged;
  const ba = mergeProfiles(b, a, NOW).merged;
  return [ab, ba];
}

const protectedDetails = { id: 'x', name: 'orest payoneer', isSshEnabled: false, pinProtected: true };
const plainDetails = { id: 'x', name: 'orest payoneer', isSshEnabled: false };

test('a concurrent edit that had not seen the protection does not unwrap it — whichever clock is later and whichever side is local', async () => {
  // A protects (epoch 1); B, not yet synced, edits the plaintext — and B's clock is LATER.
  const a = snap({ nodes: [node('x', 100, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: await sealed() } });
  const b = snap({ nodes: [node('x', 200, { A: 1, B: 2 }, { details: plainDetails } as Partial<TreeNode>)], passwords: { x: 'plaintext from B' } });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.passwords.x, await sealed(), 'the sealed copy wins whatever the clocks say');
    assert.equal(merged.nodes[0].details?.pinProtected, true);
    assert.deepEqual(merged.nodes[0].v, { A: 2, B: 2 }, 'the resolution dominates both inputs, so an older build accepts it by dominance');
  }
});

test('a sealed winner borrows no plaintext slot from the losing side', async () => {
  const a = snap({ nodes: [node('x', 100, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: await sealed() } });
  const b = snap({
    nodes: [node('x', 200, { A: 1, B: 2 }, { details: plainDetails } as Partial<TreeNode>)],
    passwords: { x: 'plain' },
    notes: { x: 'a plaintext note only B has' },
  });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.notes.x, undefined, 'a protected entry must not gain a plaintext value in a merge');
  }
});

let otherPinValue: Promise<string> | undefined;
/** An envelope under a DIFFERENT PIN — what a concurrent protect on another machine leaves. */
const sealedUnderOtherPin = (): Promise<string> => (otherPinValue ??= lockSecret('B card', 'a1', '9999'));

/** A snapshot as a build from before a kind decodes it: the map is not empty, it is not there at all. */
function withoutKind(snapshot: ProfileSnapshot, kind: 'seconds' | 'payments'): ProfileSnapshot {
  const copy = { ...snapshot };
  delete copy[kind];
  return copy;
}

test('an absent map lifts only the wholesale restriction: a sealed winner with no `seconds` map still takes no plaintext', async () => {
  const newer = withoutKind(snap({
    nodes: [node('x', 200, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealedUnderOtherPin() },
  }), 'seconds');
  const older = snap({
    nodes: [node('x', 100, { A: 1, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealed() },
    seconds: { x: '{"password2":"plain"}' },
  });

  for (const merged of bothOrders(newer, older)) {
    assert.equal(merged.seconds?.x, undefined, 'rule 4 still holds: a protected entry gains no plaintext value');
  }
});
