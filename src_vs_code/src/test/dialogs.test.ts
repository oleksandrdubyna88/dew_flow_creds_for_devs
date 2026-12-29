import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { StoredAccount, TreeNode } from '../types';

/**
 * The QuickPicks and input boxes the tree's commands put in front of a person (audit A3).
 *
 * <p>Three of these carry a real decision rather than a prompt. The folder-type list is
 * DERIVED from `ENTITY_KINDS` because it used to be a hand-written copy, and adding a kind
 * left the picker offering the old five — so a folder of the new kind could not be created at
 * all. The move-target list excludes the moving node AND its descendants, which is the only
 * thing preventing a folder being made its own grandchild. And the account picker must not
 * ask a question with one possible answer.</p>
 */

type Dialogs = typeof import('../dialogs');

interface Picked {
  label: string;
  description?: string;
  value?: unknown;
  parentId?: string | null;
  account?: StoredAccount;
}

interface World {
  mod: Dialogs;
  /** Every QuickPick's items, in the order they were offered. */
  offered: Picked[][];
  inputs: Record<string, unknown>[];
  infos: string[];
}

function world(answer: (items: Picked[]) => Picked | undefined, inputAnswer?: string): World {
  const w: World = { mod: undefined as never, offered: [], inputs: [], infos: [] };
  w.mod = loadWithVscode<Dialogs>('../dialogs', {
    window: {
      showQuickPick: (items: Picked[]): Promise<Picked | undefined> => {
        w.offered.push(items);
        return Promise.resolve(answer(items));
      },
      showInputBox: (o: Record<string, unknown>): Promise<string | undefined> => {
        w.inputs.push(o);
        return Promise.resolve(inputAnswer);
      },
      showInformationMessage: (m: string): Promise<undefined> => {
        w.infos.push(m);
        return Promise.resolve(undefined);
      },
    },
  });
  return w;
}

const first = (items: Picked[]): Picked | undefined => items[0];

function folder(id: string, name: string): TreeNode {
  return { id, name, type: 'folder' } as TreeNode;
}

/** A storage whose folder tree is a straight line: root → a → b. */
function storageOf(nodes: TreeNode[], descendants: Record<string, string[]> = {}): unknown {
  return {
    getNodes: (): TreeNode[] => nodes,
    isSelfOrDescendant: (_account: string, ancestor: string, candidate: string): boolean =>
      ancestor === candidate || (descendants[ancestor] ?? []).includes(candidate),
  };
}

test('a folder cannot be moved INTO itself or into its own descendant', async () => {
  // Without this the tree becomes a cycle: a folder that is its own grandparent, and every
  // walk over it never terminates.
  const moving = folder('a', 'Team');
  const storage = storageOf([moving, folder('b', 'Child'), folder('c', 'Elsewhere')], { a: ['b'] });
  const w = world(first);

  await w.mod.pickTargetFolder(storage as never, 'acct', moving);

  const labels = w.offered[0].map((i) => i.label);
  assert.ok(!labels.some((l) => l.includes('Team')), 'not itself');
  assert.ok(!labels.some((l) => l.includes('Child')), 'and not its own child');
  assert.ok(labels.some((l) => l.includes('Elsewhere')), 'an unrelated folder is still offered');
});

test('an ENTITY is never offered as a move target — only a folder can contain things', async () => {
  // An entity cannot contain another entity; offering one would produce a move that has no
  // meaning and no way back.
  const w = world(first);
  const nodes = [folder('b', 'Child'), { id: 'e1', name: 'prod-db', type: 'entity' } as TreeNode];

  await w.mod.pickTargetFolder(storageOf(nodes) as never, 'acct', folder('a', 'Team'));

  assert.ok(!w.offered[0].some((i) => i.label.includes('prod-db')));
});

