import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFields, pickFields, serializeFields } from '../entityFields';

test('a record round-trips through its JSON; unknown keys and blanks are dropped', () => {
  const raw = serializeFields({ login: ' me@corp.com ', url: 'https://x' });
  assert.equal(raw, JSON.stringify({ login: 'me@corp.com', url: 'https://x' }));
  assert.deepEqual(parseFields(raw), { login: 'me@corp.com', url: 'https://x' });
  assert.deepEqual(pickFields({ login: 'a', url: '', extra: 'no' }), { login: 'a' });
});
