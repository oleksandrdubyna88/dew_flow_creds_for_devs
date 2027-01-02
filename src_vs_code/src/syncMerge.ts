import { FallbackRule, decideProtection, fallbackRuleFor, fallbackValue, sealedIn, settleBorrowed } from './syncPinRule';
import { TreeNode } from './types';
import {
  Tombstone,
  VersionVector,
  concurrent,
  covers,
  dominates,
  emptyVector,
  isEmptyVector,
  lastWriter,
  mergeVectors,
  normalizeTombstone,
} from './versionVector';

/**
 * Pure two-way merge of one profile's state between this machine and the
 * remote copy (NAS file or vault server). Conflict resolution is CAUSAL,
 * via per-entity version vectors (`node.v`) plus a per-profile `horizon`:
 *
 *  - node vs node: the vector that DOMINATES wins; truly concurrent edits
 *    fall back to the higher `updatedAt`, then the lexicographically-greater
 *    last-writer deviceId — deterministic and order-independent.
 *  - node vs tombstone (same id): whichever vector dominates decides
 *    alive/deleted; concurrent delete-vs-edit falls back to timestamp, and a
 *    tie is resolved as deleted (deletion wins).
 *  - **rollback/phantom rejection**: a node present on only one side whose
 *    vector is already covered by the OTHER side's horizon has been seen and
 *    superseded there (typically deleted then GC'd) — it is rejected, so a
 *    restored >90-day-old backup cannot resurrect a deleted entry.
 *  - tombstones are hard-deleted after the TTL; the horizon (never pruned)
 *    preserves the causal knowledge that keeps phantoms out afterwards.
 *  - legacy entries (empty vector) keep the old updatedAt/tombstone-time
 *    behaviour, so pre-vector vaults merge unchanged and migrate on write.
 *  - secrets follow the surviving side; orphaned children re-parent to root.
 *
 * Kept free of `vscode` imports so it is unit-testable under node:test.
 */

export interface ProfileSnapshot {
  nodes: TreeNode[];
  passwords: Record<string, string>;
  privateKeys: Record<string, string>;
  vpnConfigs: Record<string, string>;
  dbConnections: Record<string, string>;
  notes: Record<string, string>;
  attachments: Record<string, string>;
  images: Record<string, string>;
  /** entityId -> canonical `otpauth://` URI. */
  totps: Record<string, string>;
  /** entityId -> config file contents. A secret, merged exactly like the notes. */
  configs: Record<string, string>;
  /** entityId -> login/URL JSON. A secret, merged exactly like the notes; absent before 0.82. */
  fields?: Record<string, string>;
  /**
   * entityId -> a payment instrument's fields as JSON. A secret, merged exactly like the notes;
   * absent before the `payment` kind.
   *
   * <p>Carried here by the story that ADDED the kind, not the later one that planned to, and the code
   * review found why it could not wait: the `SECRET_KINDS` row already put payments into the snapshot
   * `getSnapshot` builds, so a snapshot returning from a merge WITHOUT them read as an absence, and
   * `dropAbsentKinds` deleted the `:payment` key of every entity. Save a card, let any ordinary change
   * arrive from another machine, lose the card — CVV and PIN included, which exist nowhere else.</p>
   *
   * <p>This list is hand-maintained rather than driven from `SecretMapKey`, which is exactly how the
   * two came to disagree. A kind added to that table and not to this interface does not fail to sync;
   * it DELETES.</p>
   */
  payments?: Record<string, string>;
  /**
   * entityId -> an entry's SECOND values as JSON. A secret, merged exactly like the notes; absent
   * before the `seconds` kind.
   *
   * <p>Added in the SAME commit as its `SECRET_KINDS` row, which is the whole lesson of the
   * paragraph above: a kind in that table and not in this interface does not fail to sync, it
   * DELETES. Optional, and an ABSENT map is kept apart from an empty one — by the vault reader
   * (`syncManager.ts`) and at the merge (`copySecret`) — so a snapshot from a build that predates the
   * kind contributes nothing rather than erasing the other side's values.</p>
   */
  seconds?: Record<string, string>;
  /** id -> soft-delete record (object form; legacy number is normalized in). */
  tombstones: Record<string, Tombstone | number>;
  /** Element-wise max of every vector ever observed for this profile. */
  horizon: VersionVector;
}

export interface MergeResult {
  merged: ProfileSnapshot;
  localChanged: boolean;
  remoteChanged: boolean;
}

const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function emptySnapshot(): ProfileSnapshot {
  return {
    nodes: [],
    passwords: {},
    privateKeys: {},
    vpnConfigs: {},
    dbConnections: {},
    notes: {},
    attachments: {},
    images: {},
    totps: {},
    configs: {},
    fields: {},
    payments: {},
    seconds: {},
    tombstones: {},
    horizon: {},
  };
}

function vectorOf(node: TreeNode | undefined): VersionVector {
  return node?.v ?? emptyVector();
}

function nodeTime(node: TreeNode | undefined): number {
  return node?.updatedAt ?? 0;
}

/** Pick the causally-later of two present nodes for the same id. */
// eslint-disable-next-line complexity
function pickNode(a: TreeNode, b: TreeNode): TreeNode {
  const va = vectorOf(a);
  const vb = vectorOf(b);
  if (dominates(va, vb)) {
    return a;
  }
  if (dominates(vb, va)) {
    return b;
  }
  // Concurrent (or both legacy/empty): newest wall-clock, then last-writer id.
  if (nodeTime(a) !== nodeTime(b)) {
    return nodeTime(a) > nodeTime(b) ? a : b;
  }
  return lastWriter(va) >= lastWriter(vb) ? a : b;
}

/**
 * The node kept for one id, whether it is this machine's — the side its secrets are copied from — and
 * whether it wins wholesale (two sealed sides that raced: no sealed slot is borrowed, `syncPinRule`).
 */
interface Kept {
  readonly node: TreeNode;
  readonly local: boolean;
  readonly wholesale: boolean;
}

/**
 * Both present: the causally-later node, then the protection rule over a CONCURRENT disagreement
 * about whether the entry is sealed (`syncPinRule.ts`, entry-PIN plan §5.9). One present: that one.
 */
function pickWinner(
  id: string,
  localNode: TreeNode | undefined,
  remoteNode: TreeNode | undefined,
  local: ProfileSnapshot,
  remote: ProfileSnapshot,
): Kept | undefined {
  if (localNode === undefined || remoteNode === undefined) {
    return onlyOne(localNode, remoteNode);
  }
  const decided = decideProtection(
    { node: localNode, sealed: sealedIn(local, id) },
    { node: remoteNode, sealed: sealedIn(remote, id) },
    pickNode(localNode, remoteNode),
  );
  return { node: decided.node, local: decided.from === 'a', wholesale: decided.wholesale };
}

function onlyOne(localNode: TreeNode | undefined, remoteNode: TreeNode | undefined): Kept | undefined {
  if (localNode !== undefined) {
    return { node: localNode, local: true, wholesale: false };
  }
  return remoteNode === undefined ? undefined : { node: remoteNode, local: false, wholesale: false };
}

function normalizeTombstones(
  raw: Record<string, Tombstone | number>,
): Record<string, Tombstone> {
  const out: Record<string, Tombstone> = {};
  for (const [id, value] of Object.entries(raw)) {
    out[id] = normalizeTombstone(value);
  }
  return out;
}

/** Canonical JSON for change detection (order-insensitive). */
function fingerprint(snapshot: ProfileSnapshot): string {
  // Takes undefined, so a caller needs no `?? {}` per slot: four of those had accumulated as optional
  // maps were added, and `payments` becoming the fifth pushed this function past the complexity
  // ceiling. One coalesce here instead of one per slot, and the next optional map adds no branch.
  const sortRecord = (r: Record<string, unknown> | undefined) =>
    Object.fromEntries(Object.entries(r ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({
    nodes: [...snapshot.nodes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((n) => ({ ...n, children: undefined })),
    passwords: sortRecord(snapshot.passwords),
    privateKeys: sortRecord(snapshot.privateKeys),
    vpnConfigs: sortRecord(snapshot.vpnConfigs),
    dbConnections: sortRecord(snapshot.dbConnections),
    notes: sortRecord(snapshot.notes),
    attachments: sortRecord(snapshot.attachments),
    images: sortRecord(snapshot.images),
    totps: sortRecord(snapshot.totps),
    configs: sortRecord(snapshot.configs),
    fields: sortRecord(snapshot.fields),
    payments: sortRecord(snapshot.payments),
    seconds: sortRecord(snapshot.seconds),
    tombstones: sortRecord(
      Object.fromEntries(
        Object.entries(normalizeTombstones(snapshot.tombstones)).map(([id, t]) => [
          id,
          // eslint-disable-next-line no-restricted-syntax -- a hash key for comparing tombstones, never markup
          `${t.deletedAt}|${JSON.stringify(sortRecord(t.v))}`,
        ]),
      ),
    ),
    horizon: sortRecord(snapshot.horizon),
  });
}

// eslint-disable-next-line complexity, max-lines-per-function
export function mergeProfiles(
  local: ProfileSnapshot,
  remote: ProfileSnapshot,
  now: number,
): MergeResult {
  const localById = new Map(local.nodes.map((n) => [n.id, n]));
  const remoteById = new Map(remote.nodes.map((n) => [n.id, n]));
  const localTombs = normalizeTombstones(local.tombstones);
  const remoteTombs = normalizeTombstones(remote.tombstones);
  const localHorizon = local.horizon ?? {};
  const remoteHorizon = remote.horizon ?? {};

  // Merged tombstones: latest deletedAt, union of the deletion vectors.
  const tombstones: Record<string, Tombstone> = {};
  for (const id of new Set([...Object.keys(localTombs), ...Object.keys(remoteTombs)])) {
    const a = localTombs[id];
    const b = remoteTombs[id];
    if (a !== undefined && b !== undefined) {
      tombstones[id] = {
        deletedAt: Math.max(a.deletedAt, b.deletedAt),
        v: mergeVectors(a.v, b.v),
      };
    } else {
      tombstones[id] = (a ?? b) as Tombstone;
    }
  }

  const passwords: Record<string, string> = {};
  const privateKeys: Record<string, string> = {};
  const vpnConfigs: Record<string, string> = {};
  const dbConnections: Record<string, string> = {};
  const notes: Record<string, string> = {};
  const attachments: Record<string, string> = {};
  const images: Record<string, string> = {};
  const totps: Record<string, string> = {};
  const configs: Record<string, string> = {};
  const fields: Record<string, string> = {};
  const payments: Record<string, string> = {};
  const seconds: Record<string, string> = {};
  const nodes: TreeNode[] = [];
  const allIds = new Set([...localById.keys(), ...remoteById.keys()]);

  for (const id of allIds) {
    const localNode = localById.get(id);
    const remoteNode = remoteById.get(id);

    // Reject a one-sided node the OTHER side has already causally surpassed
    // (deleted + GC'd) — the rollback/phantom guard.
    if (localNode !== undefined && remoteNode === undefined) {
      const lv = vectorOf(localNode);
      if (!isEmptyVector(lv) && remoteTombs[id] === undefined && covers(remoteHorizon, lv)) {
        continue;
      }
    }
    if (remoteNode !== undefined && localNode === undefined) {
      const rv = vectorOf(remoteNode);
      if (!isEmptyVector(rv) && localTombs[id] === undefined && covers(localHorizon, rv)) {
        continue;
      }
    }

    const decided = pickWinner(id, localNode, remoteNode, local, remote);
    if (decided === undefined) {
      continue;
    }
    const winner = decided.node;
    const winnerVec = vectorOf(winner);

    const tomb = tombstones[id];
    if (tomb !== undefined && isDeleted(tomb, winner, winnerVec)) {
      continue; // deletion wins
    }
    if (tomb !== undefined) {
      delete tombstones[id]; // a newer edit resurrected it
    }

    nodes.push({ ...winner, children: undefined });

    const localWins = decided.local;
    const primary = localWins ? local : remote;
    const fallback = localWins ? remote : local;
    // The fallback takes a slot the winner lacks only in the winner's own sealed state (§5.9 rule 4):
    // a sealed winner takes no plaintext, an unsealed one no envelope — and two sealed sides that
    // raced take nothing from each other (row 4: one node wins wholesale). Attachments and images are
    // outside the PIN, so they are judged as unsealed whatever the entry is.
    const rule = fallbackRuleFor(sealedIn(primary, id), decided.wholesale);
    copySecret(passwords, id, primary.passwords, fallback.passwords, rule);
    copySecret(privateKeys, id, primary.privateKeys, fallback.privateKeys, rule);
    copySecret(vpnConfigs, id, primary.vpnConfigs, fallback.vpnConfigs, rule);
    copySecret(dbConnections, id, primary.dbConnections, fallback.dbConnections, rule);
    copySecret(notes, id, primary.notes, fallback.notes, rule);
    copySecret(attachments, id, primary.attachments, fallback.attachments, 'plain');
    copySecret(images, id, primary.images, fallback.images, 'plain');
    // No `?? {}` on the maps below, deliberately: a snapshot decoded from a vault written before a
    // kind existed (totps before 0.57, then configs, fields, payments, seconds) carries no record for
    // it at all, and `copySecret` must tell that ABSENT map from an empty one — see its comment.
    copySecret(totps, id, primary.totps, fallback.totps, rule);
    copySecret(configs, id, primary.configs, fallback.configs, rule);
    copySecret(fields, id, primary.fields, fallback.fields, rule);
    copySecret(payments, id, primary.payments, fallback.payments, rule);
    copySecret(seconds, id, primary.seconds, fallback.seconds, rule);
    settleBorrowed({ passwords, privateKeys, vpnConfigs, dbConnections, notes, totps, configs, fields, payments, seconds }, primary, id);
  }

  // Re-parent children whose parent did not survive the merge.
  const survivingIds = new Set(nodes.map((n) => n.id));
  const reparented = nodes.map((n) =>
    n.parentId != null && !survivingIds.has(n.parentId) ? { ...n, parentId: null } : n,
  );

  // Horizon = everything either side already knew, plus every vector present
  // now. Never pruned — this is what keeps phantoms out after tombstone GC.
  let horizon = mergeVectors(localHorizon, remoteHorizon);
  for (const n of reparented) {
    horizon = mergeVectors(horizon, vectorOf(n));
  }
  for (const t of Object.values(tombstones)) {
    horizon = mergeVectors(horizon, t.v);
  }

  // Hard-delete tombstones past the TTL; the horizon still remembers them.
  for (const [id, t] of Object.entries(tombstones)) {
    if (now - t.deletedAt > TOMBSTONE_TTL_MS) {
      delete tombstones[id];
    }
  }

  const merged: ProfileSnapshot = {
    nodes: reparented,
    passwords,
    privateKeys,
    vpnConfigs,
    dbConnections,
    notes,
    attachments,
    images,
    totps,
    configs,
    fields,
    payments,
    seconds,
    tombstones,
    horizon,
  };
  // Three canonical serializations, not four: the merged side is printed once and compared to
  // both. (An idle cycle never reaches this line at all — see `syncIdle.ts`.)
  const mergedPrint = fingerprint(merged);
  return {
    merged,
    localChanged: mergedPrint !== fingerprint(local),
    remoteChanged: mergedPrint !== fingerprint(remote),
  };
}

/** Whether a tombstone beats the surviving node candidate. */
// eslint-disable-next-line complexity
function isDeleted(tomb: Tombstone, winner: TreeNode, winnerVec: VersionVector): boolean {
  if (isEmptyVector(tomb.v) || isEmptyVector(winnerVec)) {
    // Legacy path: compare by time (deletion wins ties).
    return tomb.deletedAt >= nodeTime(winner);
  }
  if (dominates(winnerVec, tomb.v)) {
    return false; // edited after the delete
  }
  if (dominates(tomb.v, winnerVec)) {
    return true; // deleted after this edit
  }
  // Concurrent delete vs edit: later timestamp wins; tie → deleted.
  return concurrent(winnerVec, tomb.v) ? tomb.deletedAt >= nodeTime(winner) : true;
}

/**
 * One slot of the kept entry: the winner's value, else the loser's as the fallback rule allows.
 *
 * <p>An ABSENT map on the winner — the key missing from its snapshot, not an empty record — is not a
 * deletion. The winner was written by a build that predates the kind, and a build cannot have deleted
 * a value it has no way to store. So a wholesale win (two sealed sides that raced, `syncPinRule`
 * rule 5) must not turn "could not hold it" into "dropped it": the loser's SEALED value fills the
 * slot. That can leave one entry holding values under two PINs — the lesser harm, because Edit names
 * the slot it cannot open and nothing is lost — against losing what may be the only copy; and on the
 * machine whose edit lost, `syncProtection` records its values as a kept version anyway. Only the
 * wholesale restriction lifts: a sealed winner still takes no plaintext and an unsealed one no
 * envelope (rule 4). An EMPTY map is a build that knows the kind and holds none, and stays wholesale.</p>
 */
function copySecret(
  out: Record<string, string>,
  id: string,
  primary: Record<string, string> | undefined,
  fallback: Record<string, string> | undefined,
  rule: FallbackRule,
): void {
  const value = valueIn(primary, id) ?? fallbackValue(valueIn(fallback, id), ruleOver(primary, rule));
  if (value !== undefined) {
    out[id] = value;
  }
}

function valueIn(map: Record<string, string> | undefined, id: string): string | undefined {
  return map?.[id];
}

/** The fallback rule for one map: a winner with NO map for the kind cannot have decided against the loser's sealed value. */
function ruleOver(primary: Record<string, string> | undefined, rule: FallbackRule): FallbackRule {
  return primary === undefined && rule === 'none' ? 'sealed' : rule;
}
