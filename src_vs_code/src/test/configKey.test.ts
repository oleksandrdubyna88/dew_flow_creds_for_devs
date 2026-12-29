import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CONFIG_KEY_PREFIX,
  configKeyHash,
  newConfigKey,
} from '../configKey';

/**
 * The key an application holds to read one config.
 *
 * <p>Not a grant token, and the difference is its whole reason for existing: grants die with the
 * window and carry that window's TCP port in their text, while this is pasted into a `Program.cs`
 * or an `.env` and has to still work in a year.</p>
 */

test('a fresh key is prefixed, long, and never the same twice', () => {
  const a = newConfigKey();
  const b = newConfigKey();

  assert.ok(a.startsWith(CONFIG_KEY_PREFIX));
  assert.notEqual(a, b);
  assert.ok(a.length > 40, `too short to be 256 bits: ${a.length}`);
});

test('the vault stores a hash, and the hash is not the key', () => {
  const key = newConfigKey();
  const hash = configKeyHash(key);

  assert.notEqual(hash, key);
  assert.equal(hash.includes(key.slice(CONFIG_KEY_PREFIX.length)), false, 'the key is IN the hash');
  assert.equal(configKeyHash(key), hash, 'the same key hashes the same way twice');
});
