import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sweepOrphanSecrets } from '../orphanSweep';
import { paymentSecretKey, secretKey } from '../secretKeys';

/**
 * The one torn state allowed to exist, and the sweep that collects it.
 *
 * <p>Not a payment test — a test for EVERY kind. The plan filed this as a payment story and the
 * exploration found it is not one: `§3d`'s rule ("secret, then node") is per-OPERATION, and read as
 * a global rule it breaks deletion. Two rounds of the review gate shaped the invariant, including
 * finding that my first version of it destroyed data on delete and that a single `applySecrets` call
 * cannot be right for a save that both adds and clears.</p>
 *
 * <blockquote>An orphaned secret — bytes in the keychain that no node references — is the only torn
 * state allowed to exist. It is invisible, harmless and collectable. A node claiming a record that is
 * not there is visible, broken, and it SYNCS.</blockquote>
 *
 * <p>From which: <b>Rule A</b> — the referrer is written on the safe side of its referent. Adding a
 * reference writes the referent first (secret, then node); removing one writes the referrer first
 * (node, then secret). <b>Rule B</b> — a durable record naming what is about to become unreachable
 * exists BEFORE it becomes unreachable; for a deletion that record is the tombstone.</p>
 */

const A = 'acct-1';

/** A keychain fake that records what was deleted, so the sweep can be watched rather than trusted. */
function store(initial: Record<string, string>): {
  get(key: string): Promise<string | undefined>;
  delete(key: string): Promise<void>;
  keys(): string[];
  deletes: string[];
} {
  const map = new Map(Object.entries(initial));
  const deletes: string[] = [];
  return {
    get: (key) => Promise.resolve(map.get(key)),
    delete: (key) => {
      deletes.push(key);
      map.delete(key);
      return Promise.resolve();
    },
    keys: () => [...map.keys()],
    deletes,
  };
}

test('the sweep deletes every key a departed entity owned, and nothing a live one does', async () => {
  const s = store({
    [secretKey(A, 'gone')]: 'pw',
    [paymentSecretKey(A, 'gone')]: '{"cvv":"123"}',
    [secretKey(A, 'alive')]: 'keep me',
  });

  const result = await sweepOrphanSecrets(s, A, ['gone', 'alive'], ['alive']);

  assert.equal(result.deleted, 2, 'both of the departed entity’s keys');
  assert.equal(result.checked, 1, 'one candidate — the live id was not a candidate at all');
  assert.deepEqual(s.keys(), [secretKey(A, 'alive')], 'the live entry is untouched');
});
