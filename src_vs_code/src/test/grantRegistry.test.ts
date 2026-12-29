import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GrantRegistry } from '../grantRegistry';

/**
 * The consent state machine. A grant is minted pending, settles once, and
 * never un-settles — the rule that makes "Deny" mean something and keeps a
 * late consent timeout from demoting a grant the human already allowed.
 */

const mint = (registry: GrantRegistry) =>
  registry.mint('acct-1', 'entity-1', 'prod-db', 'ssh');

/** What the MCP door and the alias route mint: one request's capability, never handed out. */
const mintForOneCall = (registry: GrantRegistry) =>
  registry.mint('acct-1', 'entity-1', 'prod-db', 'ssh', Date.now(), 'call');

test('allow and deny each settle exactly once', () => {
  const registry = new GrantRegistry();
  const allowed = mint(registry);
  const denied = mint(registry);

  registry.allow(allowed.secret);
  registry.deny(allowed.secret); // late timeout, or a second dialog: ignored
  assert.equal(registry.get(allowed.secret)?.status, 'allowed');

  registry.deny(denied.secret);
  registry.allow(denied.secret); // a denied token never comes back
  assert.equal(registry.get(denied.secret)?.status, 'denied');
});

test('the log label never contains the whole secret', () => {
  const registry = new GrantRegistry();
  const grant = mint(registry);

  assert.equal(GrantRegistry.describe(grant).includes(grant.secret), false);
});

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 2, B.1 — a call refused before anybody was asked holds nothing, and the cap reaches a token last (A4)
 * ------------------------------------------------------------------------------------------------------------- */

/** The status the registry holds for a grant, or `undefined` when it holds none (evicted). */
const statusOf = (registry: GrantRegistry, grant: { secret: string }): string | undefined => registry.get(grant.secret)?.status;

/** Assert, for each grant, the status the registry should still hold for it. */
function assertStatuses(registry: GrantRegistry, expected: ReadonlyArray<readonly [{ secret: string }, string | undefined, string]>): void {
  for (const [grant, status, why] of expected) {
    assert.equal(statusOf(registry, grant), status, why);
  }
}

/** A denied token: a tombstone. */
function tombstone(registry: GrantRegistry): { secret: string } {
  const grant = mint(registry);
  registry.deny(grant.secret);
  return grant;
}



/** An allowed token. */
function allowedToken(registry: GrantRegistry): { secret: string } {
  const grant = mint(registry);
  registry.allow(grant.secret);
  return grant;
}

test('A4: 300 allowed call grants (silent MCP use) evict only calls — a tombstone, an open token and an allowed token all stay', () => {
  const registry = new GrantRegistry();
  const open = mint(registry);
  const dead = tombstone(registry);
  const allowed = allowedToken(registry);
  for (let i = 0; i < 300; i += 1) {
    registry.allow(mintForOneCall(registry).secret);
  }
  assertStatuses(registry, [
    [open, 'pending', 'allowed calls are tier two: an open token is not reached'],
    [dead, 'denied', 'nor a tombstone'],
    [allowed, 'allowed', 'nor an allowed token'],
  ]);
});

/* ---------------------------------------------------------------------------------------------------------------
 * E1.4 — the journal says which bridge (C13, C14, Q9)
 * ------------------------------------------------------------------------------------------------------------- */

