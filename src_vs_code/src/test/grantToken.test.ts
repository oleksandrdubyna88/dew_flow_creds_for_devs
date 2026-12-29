import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSecret } from '../grantToken';

/**
 * The token carries the broker's port so the CLI dials the window that minted
 * it. Both halves of the product parse this format, so it gets asserted once
 * here rather than trusted twice.
 */

test('a minted secret is 256 bits of base64url and never repeats', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i += 1) {
    const secret = newSecret();
    assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(seen.has(secret), false);
    seen.add(secret);
  }
});
