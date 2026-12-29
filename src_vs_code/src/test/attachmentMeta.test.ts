import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  carryThroughDetails,
} from '../attachmentMeta';
import { EntityMetadata } from '../types';

test('EditingAConfigsName_KeepsItsCodeAccessKey — the bug this seam surfaced', () => {
  // The form rebuilds details from its inputs and knows nothing of configKeyHash; before the
  // seam, an ordinary rename wrote details wholesale and the hash died — every `creds config`
  // call refused from that moment, with nothing saying why.
  const old = { id: 'c', name: 'conf', isConfig: true, configKeyHash: 'HASH' } as EntityMetadata;
  const renamed = carryThroughDetails(
    { details: { id: 'c', name: 'renamed', isConfig: true } as EntityMetadata },
    old, 'a@b', 1,
  );
  assert.equal(renamed.configKeyHash, 'HASH');

  // A kind change retires the key deliberately — the same scrub sharing does.
  const converted = carryThroughDetails(
    { details: { id: 'c', name: 'now-a-note' } as EntityMetadata },
    old, 'a@b', 1,
  );
  assert.equal(converted.configKeyHash, undefined);
});

test('an edit never takes an entry\'s PIN mark off — the mark follows the values (D3)', () => {
  // The form rebuilds `details` from an allow-list that knows nothing of `pinProtected`, so every
  // Edit+Save dropped it: the row went :pinoff, Remove PIN Protection… disappeared while the slots
  // stayed locked, and agents saw the entry again. A save never DECIDES protection; it carries it.
  const old = { id: 'e', name: 'n', pinProtected: true } as EntityMetadata;

  const renamed = carryThroughDetails({ details: { id: 'e', name: 'renamed' } as EntityMetadata }, old, 'a@b', 1);

  assert.equal(renamed.pinProtected, true);
  // And the other direction: an unprotected entry is not marked by the carry.
  const plain = carryThroughDetails({ details: { id: 'e', name: 'renamed' } as EntityMetadata }, { id: 'e', name: 'n' } as EntityMetadata, 'a@b', 1);
  assert.equal(plain.pinProtected, undefined);
});
