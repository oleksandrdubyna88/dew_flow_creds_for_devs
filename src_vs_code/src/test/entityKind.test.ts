import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canBurnOnAgentUse,
  resolveKind,
  stampKind,
} from '../entityKind';
import { ENTITY_KINDS, EntityMetadata } from '../types';
import { kindOf } from '../entityKind';

/**
 * One place of truth for "what kind is this" (audit 2026-08-25, A4).
 *
 * <p>The kind used to be re-derived from a bag of flags by everyone who needed it, which cost
 * two shipped-but-unreachable features. It is now carried on the record, with the flags kept
 * in step so a machine on an older build reads the same entity.</p>
 */

function details(over: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'thing', isSshEnabled: false, ...over };
}

test('a record written before `kind` existed still answers, via its flags', () => {
  // The migration IS the fallback: nothing rewrites old vaults, they are simply read right.
  assert.equal(resolveKind(details({ isVpn: true })), 'vpn');
  assert.equal(resolveKind(details({ isDb: true })), 'db');
  assert.equal(resolveKind(details({ isSshKey: true })), 'sshkey');
  assert.equal(resolveKind(details({ isTerminal: true })), 'terminal');
  assert.equal(resolveKind(details({ isScript: true })), 'script');
  assert.equal(resolveKind(details({ isSshEnabled: true })), 'ssh');
  assert.equal(resolveKind(details()), 'credential');
  assert.equal(resolveKind(undefined), 'credential');
});

test('a write states the kind AND keeps the legacy flags in step for older machines', () => {
  // Dropping the flags would make every synced entity read as a plain credential on a build
  // that predates `kind` — silently taking away its Connect, its Start, its Run.
  const stamped = stampKind(details({ kind: 'vpn' }));

  assert.equal(stamped.kind, 'vpn');
  assert.equal(stamped.isVpn, true);
  assert.equal(kindOf(stamped), 'vpn', 'an older build derives the same kind from the flags');
});

test('changing the type clears the flags of what it used to be', () => {
  // A stale flag would win on the older machine, so the entity would be two things at once.
  const wasDb = stampKind(details({ kind: 'db', isDb: true }));
  const nowTerminal = stampKind({ ...wasDb, kind: 'terminal' });

  assert.equal(nowTerminal.isDb, undefined);
  assert.equal(nowTerminal.isTerminal, true);
  assert.equal(kindOf(nowTerminal), 'terminal');
});

test('every other kind may burn on agent use, and keeps the policy through a write', () => {
  // `payment` joined the exclusion list with the kind itself: the broker serves no payment field
  // and the agent surface carries none, so there is no path on which a one-use burn could fire.
  for (const kind of ENTITY_KINDS.filter((k) => !['sshkey', 'config', 'payment'].includes(k))) {
    assert.equal(canBurnOnAgentUse(kind), true, kind);
    assert.equal(stampKind(details({ kind, burnPolicy: 'oneUse' })).burnPolicy, 'oneUse', kind);
  }
});

test('a time-based burn is allowed for every kind, sshkey included', () => {
  // TTL is a property of the entry's lifetime, not of who can use it — the sweep deletes any
  // entity. Only the AGENT-use burn depends on the broker serving that kind.
  for (const kind of ENTITY_KINDS) {
    const stamped = stampKind(details({ kind, burnPolicy: 'ttl', expiresAt: 123 }));
    assert.equal(stamped.burnPolicy, 'ttl', kind);
    assert.equal(stamped.expiresAt, 123, kind);
  }
});
