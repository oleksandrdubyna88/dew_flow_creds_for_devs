import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TreeNode, isEntityMetadata } from '../types';
import {
  BurnPolicy,
  expiredNodes,
} from '../entityExpiry';

/**
 * The rule half of short-lived entries. The deleting half is deliberately elsewhere: expiry
 * must go through `deleteNodeRecursive`, which tombstones causally and wipes the revision
 * history, and nothing here should make a second way to do it look possible.
 */

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;

function entry(details: Record<string, unknown> = {}): TreeNode {
  return {
    id: 'e1',
    name: 'staging token',
    type: 'entity',
    details: { id: 'e1', name: 'staging token', isSshEnabled: false, ...details },
  } as TreeNode;
}

test('a sweep picks exactly the expired entries, and never a folder', () => {
  const folder: TreeNode = { id: 'f1', name: 'staging', type: 'folder' };
  const nodes = [
    entry({ burnPolicy: 'ttl', expiresAt: NOW - 1 }),
    entry({ burnPolicy: 'ttl', expiresAt: NOW + HOUR }),
    entry(),
    entry({ burnPolicy: 'oneUse' }),
    folder,
    { ...folder, details: { expiresAt: NOW - 1 } } as TreeNode,
  ];

  const doomed = expiredNodes(nodes, NOW);
  assert.equal(doomed.length, 1);
  assert.equal(doomed[0].details?.expiresAt, NOW - 1);
});

test('the fields survive the metadata validator — otherwise they are silently stripped', () => {
  // Every sync, import and sealed-slot read runs metadata through isEntityMetadata. A field
  // it does not know about is dropped, which would make a lifetime quietly evaporate.
  const details = {
    id: 'e1',
    name: 'staging token',
    isSshEnabled: false,
    expiresAt: NOW + HOUR,
    burnPolicy: 'ttl' as BurnPolicy,
  };

  assert.equal(isEntityMetadata(details), true);
  assert.equal(isEntityMetadata({ ...details, burnPolicy: 'whenever' }), false);
  assert.equal(isEntityMetadata({ ...details, expiresAt: 'soon' }), false);
});
