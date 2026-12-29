import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeSender } from '../shareSender';

test('a folder share says the name is only a claim, and why', () => {
  // "unverified" on its own reads as "probably fine". The reason is the point.
  const shown = describeSender('vasya@company.com', '/mnt/nas/vault');

  assert.match(shown, /vasya@company\.com/);
  assert.match(shown, /unverified/);
  assert.match(shown, /shared folder lets anyone write this name/);
});
