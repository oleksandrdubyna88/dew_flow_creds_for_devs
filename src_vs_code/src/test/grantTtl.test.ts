import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GrantRegistry } from '../grantRegistry';

/**
 * A token's lifetime used to be the window's. That is the right ceiling and the wrong floor:
 * a token pasted into an agent transcript that outlives the task kept buying unattended access
 * for days. These pin the two limits that end it sooner — an idle window and a call cap —
 * and the one thing they must never do: cut off a token an agent is actively using.
 */

const T0 = 1_700_000_000_000;
const HOUR = 60 * 60_000;
const IDLE_HOUR = { idleMs: HOUR, maxUses: 0 };

const mint = (registry: GrantRegistry, now = T0) => registry.mint('acct', 'ent', 'prod-db', 'db', now);

test('reserve is ONE step: the check and the count cannot be interleaved', () => {
  // The whole of audit finding #3's cap half. `lookup` ran before the request body was read and
  // before a human was asked; `touch` counted after both, and the broker shares one consent
  // dialog between concurrent first calls on purpose — so two requests under `maxCalls: 1` both
  // passed at `uses: 0` and both ran. Node cannot interleave a function with no `await` in it.
  const registry = new GrantRegistry();
  const grant = mint(registry);
  const one = { idleMs: 0, maxUses: 1 };

  assert.equal(registry.reserve(grant.secret, T0, one).kind, 'live');
  assert.deepEqual(registry.reserve(grant.secret, T0, one), { kind: 'expired', reason: 'uses' });
  assert.equal(registry.get(grant.secret), undefined, 'and the spent grant is gone, not re-refusable');
});

test('an ALLOWED grant still expires — precedence is about refusals, not about immunity', () => {
  const registry = new GrantRegistry();
  const allowed = mint(registry);
  registry.allow(allowed.secret);

  assert.deepEqual(registry.lookup(allowed.secret, T0 + 2 * HOUR, IDLE_HOUR), {
    kind: 'expired',
    reason: 'idle',
  });
});
