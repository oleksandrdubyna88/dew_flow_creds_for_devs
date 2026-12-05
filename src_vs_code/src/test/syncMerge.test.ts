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

test('a TOTP seed follows the winning node, and a changed seed counts as a change', () => {
  const local = snap({ nodes: [node('x', 100, { A: 2 })], totps: { x: 'otpauth://totp/x?secret=NEW' } });
  const remote = snap({ nodes: [node('x', 900, { A: 1 })], totps: { x: 'otpauth://totp/x?secret=OLD' } });
  const { merged, remoteChanged } = mergeProfiles(local, remote, NOW);
  assert.deepEqual(merged.totps, { x: 'otpauth://totp/x?secret=NEW' });
  assert.equal(remoteChanged, true, 'the remote side must be rewritten with the newer seed');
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

test('a snapshot decoded from a pre-0.57 vault has no totps record and still merges', () => {
  const legacy = { ...snap({ nodes: [node('a', 100, { A: 1 })] }) } as Partial<ProfileSnapshot>;
  delete legacy.totps;
  const { merged } = mergeProfiles(legacy as ProfileSnapshot, snap({ totps: { a: 'otpauth://totp/a?secret=SEED' } }), NOW);
  assert.deepEqual(merged.totps, { a: 'otpauth://totp/a?secret=SEED' });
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

// ---- concurrent edits on different devices ----

test('concurrent edits (neither vector dominates) resolve by updatedAt', () => {
  const local = snap({ nodes: [node('x', 100, { A: 2, B: 1 }, { name: 'from A' })] });
  const remote = snap({ nodes: [node('x', 90, { A: 1, B: 2 }, { name: 'from B' })] });
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes[0].name, 'from A'); // higher updatedAt
});

test('concurrent edits with equal updatedAt resolve deterministically by last-writer id', () => {
  const local = snap({ nodes: [node('x', 100, { AA: 2, BB: 1 }, { name: 'AA' })] });
  const remote = snap({ nodes: [node('x', 100, { AA: 1, BB: 2 }, { name: 'BB' })] });
  const forward = mergeProfiles(local, remote, NOW).merged.nodes[0].name;
  const backward = mergeProfiles(remote, local, NOW).merged.nodes[0].name;
  assert.equal(forward, backward); // order-independent
  assert.equal(forward, 'BB'); // last-writer 'BB' > 'AA'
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

// ---- legacy (pre-vector) vaults ----

test('legacy nodes without vectors merge by updatedAt (backward compatible)', () => {
  const local = snap({ nodes: [{ id: 'x', name: 'old', type: 'entity', updatedAt: 100 }] });
  const remote = snap({ nodes: [{ id: 'x', name: 'newer', type: 'entity', updatedAt: 200 }] });
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes[0].name, 'newer');
});

test('a legacy numeric tombstone is honoured', () => {
  const local = snap({ nodes: [{ id: 'x', name: 'x', type: 'entity', updatedAt: 100 }] });
  const remote = snap({ tombstones: { x: 200 } }); // legacy bare-number tombstone
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes.length, 0);
});

// ---- children re-parent when a parent doesn't survive ----

test('children of a deleted folder re-parent to root', () => {
  const local = snap({ nodes: [node('child', 300, { A: 1 }, { parentId: 'folder' })] });
  const remote = snap({ tombstones: { folder: { deletedAt: NOW, v: { A: 5 } } } });
  const { merged } = mergeProfiles(local, remote, NOW);
  assert.equal(merged.nodes[0].parentId, null);
});

// ---- idempotence ----

test('identical sides produce no changes in either direction', () => {
  const a = snap({ nodes: [node('a', 100, { A: 1 })], passwords: { a: 'p' }, horizon: { A: 1 } });
  const { localChanged, remoteChanged } = mergeProfiles(a, structuredClone(a), NOW);
  assert.equal(localChanged, false);
  assert.equal(remoteChanged, false);
});

test('a project folder re-created after a removal survives its own tombstone', () => {
  // Epic 3 derives a project folder's node id from the account and the project, so re-assignment
  // yields the SAME id a removal tombstoned. The code round called that a collision that would make
  // the folder unrestorable; it is not, and this is why: the tombstone is resolved by version
  // vector, and a create that happened after the delete dominates it. (`addNode` also forgets the
  // tombstone outright, so this is the second of two guards, not the only one.)
  const id = 'derived-project-folder-id';
  const deleted: Tombstone = { deletedAt: NOW - DAY, v: { A: 2 } };
  const recreated = node(id, NOW, { A: 3 }, { type: 'folder', projectId: 'p1' });

  const { merged } = mergeProfiles(snap({ nodes: [recreated] }), snap({ tombstones: { [id]: deleted } }), NOW);

  assert.deepEqual(merged.nodes.map((n) => n.id), [id], 'the folder is back');
  assert.equal(merged.tombstones[id], undefined, 'and the deletion it outlived is gone');
});

test('a project folder deleted after its creation stays deleted', () => {
  // The other direction, so the test above is not just asserting that tombstones never work.
  const id = 'derived-project-folder-id';
  const deleted: Tombstone = { deletedAt: NOW, v: { A: 5 } };
  const stale = node(id, NOW - DAY, { A: 4 }, { type: 'folder', projectId: 'p1' });

  const { merged } = mergeProfiles(snap({ nodes: [stale] }), snap({ tombstones: { [id]: deleted } }), NOW);

  assert.deepEqual(merged.nodes, []);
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

test('a later concurrent Remove PIN beats an earlier sealed edit', async () => {
  // A removes the PIN (epoch 2); B edits under the PIN (epoch 1), concurrently, with the later clock.
  const a = snap({ nodes: [node('x', 100, { A: 3, B: 1 }, { details: plainDetails, pinEpoch: 2 } as Partial<TreeNode>)], passwords: { x: 'unwrapped on A' } });
  const b = snap({ nodes: [node('x', 200, { A: 2, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: await sealed() } });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.passwords.x, 'unwrapped on A', 'the later decision wins');
    assert.equal(merged.nodes[0].details?.pinProtected, undefined);
  }
});

test('equal epochs fail closed: the sealed side wins a concurrent disagreement', async () => {
  const a = snap({ nodes: [node('x', 100, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: await sealed() } });
  const b = snap({ nodes: [node('x', 200, { A: 1, B: 2 }, { details: plainDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: 'plain' } });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.passwords.x, await sealed());
  }
});

test('a DOMINATING plain value still wins — the rule never reaches past causality', async () => {
  // B saw the protection and removed it (or an older build unwrapped it on Edit): a decision made
  // knowing the state, which the rule must not overturn, whatever the epochs say.
  const a = snap({ nodes: [node('x', 200, { A: 2 }, { details: protectedDetails, pinEpoch: 3 } as Partial<TreeNode>)], passwords: { x: await sealed() } });
  const b = snap({ nodes: [node('x', 100, { A: 2, B: 1 }, { details: plainDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: 'unwrapped after seeing it' } });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.passwords.x, 'unwrapped after seeing it');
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

test('an UNSEALED winner borrows no envelope from the losing side — plan gate, finding 4', async () => {
  const a = snap({
    nodes: [node('x', 100, { A: 3, B: 1 }, { details: plainDetails, pinEpoch: 2 } as Partial<TreeNode>)],
    passwords: { x: 'unwrapped on A' },
  });
  const b = snap({
    nodes: [node('x', 200, { A: 2, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealed() },
    notes: { x: await sealed() },
  });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.notes.x, undefined, 'an entry just unprotected must not be handed an envelope it cannot show');
  }
});

test('between two unprotected sides the fallback still fills a slot the winner lacks', () => {
  const a = snap({ nodes: [node('x', 200, { A: 2, B: 1 })], passwords: { x: 'from A' } });
  const b = snap({ nodes: [node('x', 100, { A: 1, B: 2 })], notes: { x: 'only B has a note' } });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.notes.x, 'only B has a note');
  }
});

let otherPinValue: Promise<string> | undefined;
/** An envelope under a DIFFERENT PIN — what a concurrent protect on another machine leaves. */
const sealedUnderOtherPin = (): Promise<string> => (otherPinValue ??= lockSecret('B card', 'a1', '9999'));

test('two sealed sides that raced: one node wins wholesale — the winner borrows no sealed slot from the loser (§5.9, row 4)', async () => {
  // Both machines protected concurrently, with different PINs. The rule does not fire (both are
  // sealed), the clock picks B — and B must come through as B was: a note sealed under A's PIN
  // borrowed into B's entry would be a value B's PIN can never open.
  const a = snap({
    nodes: [node('x', 100, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealed() },
    notes: { x: await sealed() },
    attachments: { x: 'a file only A has' },
  });
  const b = snap({
    nodes: [node('x', 200, { A: 1, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealedUnderOtherPin() },
  });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.passwords.x, await sealedUnderOtherPin(), 'the later clock wins, as before');
    assert.equal(merged.notes.x, undefined, 'a sealed winner must not be mixed with the loser’s sealed values');
    assert.equal(merged.attachments.x, 'a file only A has', 'an attachment is outside the PIN and still fills in');
  }
});

test('two sealed sides where one DOMINATES still merge as before — wholesale is only for a race', async () => {
  const a = snap({ nodes: [node('x', 100, { A: 2, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: await sealed() } });
  const b = snap({ nodes: [node('x', 200, { A: 1, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)], passwords: { x: await sealed() }, notes: { x: await sealed() } });

  for (const merged of bothOrders(a, b)) {
    assert.equal(merged.notes.x, await sealed(), 'a causally later sealed write keeps the per-slot fill it always had');
  }
});

/** A snapshot as a build from before a kind decodes it: the map is not empty, it is not there at all. */
function withoutKind(snapshot: ProfileSnapshot, kind: 'seconds' | 'payments'): ProfileSnapshot {
  const copy = { ...snapshot };
  delete copy[kind];
  return copy;
}

test('two sealed sides that raced: a winner from a build with NO map for a kind does not delete the loser’s sealed value of it', async () => {
  // The newer winner was written by a build that predates `seconds`, so its snapshot carries no such
  // map. That is not a decision to delete the loser's second value — that build could not have stored
  // one — and "wholesale" must not turn "cannot hold it" into "dropped it".
  const newer = withoutKind(snap({
    nodes: [node('x', 200, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealedUnderOtherPin() },
  }), 'seconds');
  const older = snap({
    nodes: [node('x', 100, { A: 1, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealed() },
    seconds: { x: await sealed() },
  });

  for (const merged of bothOrders(newer, older)) {
    assert.equal(merged.passwords.x, await sealedUnderOtherPin(), 'the later clock still wins the node');
    assert.equal(merged.seconds?.x, await sealed(), 'the only copy of the second value survives the merge');
  }
});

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

test('an EMPTY map on the winner is still a wholesale win — only an absent one is "could not hold it"', async () => {
  const newer = snap({
    nodes: [node('x', 200, { A: 2, B: 1 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealedUnderOtherPin() },
    seconds: {},
  });
  const older = snap({
    nodes: [node('x', 100, { A: 1, B: 2 }, { details: protectedDetails, pinEpoch: 1 } as Partial<TreeNode>)],
    passwords: { x: await sealed() },
    seconds: { x: await sealed() },
  });

  for (const merged of bothOrders(newer, older)) {
    assert.equal(merged.seconds?.x, undefined, 'a build that knows the kind and holds none for the entry decided so');
  }
});
