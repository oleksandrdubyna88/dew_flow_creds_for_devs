import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SECRET_SLOTS } from '../entitySlots';
import { SEALABLE_MAPS } from '../syncPinRule';




test('the maps the merge judges are exactly the slot table’s bundle keys — the same ten, by name', () => {
  assert.deepEqual(
    [...SEALABLE_MAPS].sort(),
    SECRET_SLOTS.map((slot) => slot.bundleKey).sort(),
    'SEALABLE_MAPS is derived from the vault’s kinds; the table is what the PIN wraps — the two must name the same maps',
  );
});


