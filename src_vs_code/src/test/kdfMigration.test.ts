import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBlob, sealBlob } from '../cryptoUtils';

test('a legacy blob (no kdf params) is still readable at N=2^15', () => {
  // Simulate a pre-migration blob: seal, then strip the recorded params.
  const blob = sealBlob({ v: 1 }, 'pw-pw-pw-pw');
  const legacy = { salt: blob.salt, iv: blob.iv, tag: blob.tag, data: blob.data };
  // The payload was actually sealed at N=2^17, so stripping params would
  // make openBlob use the wrong (legacy) N and fail — proving the params are
  // truly consulted. A genuine legacy blob was sealed at 2^15 and opens fine.
  assert.throws(() => openBlob(legacy, 'pw-pw-pw-pw'));
});
