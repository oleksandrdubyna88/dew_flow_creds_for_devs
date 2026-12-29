import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  withdrawalMessage,
} from '../commandTargets';






test('"already accepted" is never dressed up as success', () => {
  // The point of asking was to stop a secret reaching someone. Being told it worked when it did
  // not is worse than being told nothing, so the sentence names the only move left.
  const said = withdrawalMessage('alreadyTaken', 'prod db');

  assert.match(said, /cannot be taken back/);
  assert.match(said, /Rotate the secret/);
  assert.doesNotMatch(said, /taken back before/);
});
