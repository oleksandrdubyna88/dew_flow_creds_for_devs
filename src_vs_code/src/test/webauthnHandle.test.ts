import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webauthnUserHandle } from '../cryptoUtils';

test('two accounts never share a slot', () => {
  assert.equal(
    webauthnUserHandle('me@corp.dev').equals(webauthnUserHandle('other@corp.dev')),
    false,
  );
});
