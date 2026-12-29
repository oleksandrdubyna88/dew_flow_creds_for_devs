import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveSelection } from '../selectionResolver';
import { TreeElement, TreeNode } from '../types';

const entity = (id: string, parentId: string | null = null): TreeNode => ({
  id, name: `entity-${id}`, type: 'entity', parentId,
  details: { id, name: `entity-${id}`, isSshEnabled: false },
});
const at = (accountId: string, node: TreeNode): TreeElement => ({ kind: 'node', accountId, node });

test('the anchor decides the account; other profiles are counted out', () => {
  // Account roots are siblings in the tree — ctrl-click across them is an ordinary
  // gesture, not an error, so it is reported rather than refused.
  const mine = entity('e1');
  const theirs = entity('e2');
  const r = resolveSelection(at('a', mine), [at('a', mine), at('b', theirs)], [mine]);

  assert.deepEqual(r.targets.map((t) => t.node.id), ['e1']);
  assert.equal(r.skippedOtherAccount, 1);
});
