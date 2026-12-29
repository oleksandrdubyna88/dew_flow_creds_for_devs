import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TreeNode } from '../types';
import {
  matchesTerms,
  nodeHaystack,
} from '../treeSearch';



function entity(id: string, name: string, details: Partial<TreeNode['details']> = {}): TreeNode {
  return {
    id,
    name,
    type: 'entity',
    details: { id, name, isSshEnabled: false, ...details },
  };
}


test('secrets are never part of what a term is matched against', () => {
  // The point of the whole module: a filter that matched secrets would confirm a password's
  // contents one keystroke at a time, to anyone at an unlocked window.
  const node = entity('e', 'bank', {
    notes: 'memorable-secret-note',
    script: 'echo hunter2',
    scriptVars: [{ value: 'hunter2', name: 'PW' } as never],
  });
  const hay = nodeHaystack(node);

  for (const secret of ['memorable', 'hunter2', 'echo']) {
    assert.equal(matchesTerms(hay, [secret]), false, `${secret} must not be searchable`);
  }
  assert.ok(matchesTerms(hay, ['bank']), 'the name still is');
});
