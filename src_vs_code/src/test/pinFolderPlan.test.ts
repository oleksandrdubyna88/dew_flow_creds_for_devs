import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TreeNode } from '../types';
import { entriesUnder, runReport } from '../pinFolderPlan';
import { loadWithVscode } from './vscodeStub';
import { lockSecret } from '../secretEnvelope';

/**
 * What a folder run would DO, and what it SAYS before doing it.
 *
 * <p>The finding this file exists for: somebody running a folder with a new PIN expects the folder
 * to be uniformly theirs afterwards. It will not be — entries already wrapped under another PIN are
 * skipped and keep it — and somebody who does not know that PIN has just locked themselves out of
 * entries they could read yesterday, while believing the opposite.</p>
 */

const folder = (id: string, parentId: string | null = null): TreeNode =>
  ({ id, name: id, type: 'folder', parentId }) as TreeNode;

const entry = (id: string, parentId: string | null): TreeNode =>
  ({ id, name: id, type: 'entity', parentId, details: { id, name: id } }) as TreeNode;

test('the walk reaches entries at ANY depth, and stops at the folder it was given', () => {
  const nodes = [
    folder('top'),
    folder('inner', 'top'),
    folder('deeper', 'inner'),
    entry('a', 'top'),
    entry('b', 'inner'),
    entry('c', 'deeper'),
    folder('elsewhere'),
    entry('d', 'elsewhere'),
    entry('e', null),
  ];

  assert.deepEqual(
    entriesUnder(nodes, 'top').map((n) => n.id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    entriesUnder(nodes, 'elsewhere').map((n) => n.id),
    ['d'],
  );
});

/**
 * §2.3 — a new entry in a folder whose entries are protected.
 *
 * <p>The owner's requirement: <i>"при создании новой в такой папке — пин обязательное поле"</i>.
 * Asked BEFORE the form, so dismissing means no entry rather than an unprotected one sitting in a
 * folder whose whole point is that nothing in it is.</p>
 */
/**
 * A vault holding real values, keyed by entity id — because the question this asks is about the
 * WRAP, not about the mark beside it.
 */
function vaultWith(nodes: readonly TreeNode[], passwords: Record<string, string>): never {
  const nothing = (): Promise<undefined> => Promise.resolve(undefined);
  return {
    getNodes: () => nodes,
    getNode: (_a: string, id: string) => nodes.find((n) => n.id === id),
    getPassword: (_a: string, id: string) => Promise.resolve(passwords[id]),
    getNotes: nothing,
    getFieldsRaw: nothing,
    getSecondRaw: nothing,
    setSecondRaw: () => Promise.resolve(),
    getPaymentRaw: nothing,
    getConfigBody: nothing,
    getDbConnection: nothing,
    getVpnConfig: nothing,
    getTotp: nothing,
    getPrivateKey: nothing,
  } as never;
}

test('a folder with a protected entry asks; one without does not', async () => {
  // The ask is driven by the WRAP, not by `pinProtected`. That mark is the synchronous mirror the
  // agent surfaces need, and its staleness fails closed for them; here the same staleness would fail
  // the other way — a folder whose mark was lost would stop asking, and the next entry created in it
  // would be stored in the clear. So this vault carries a real locked value and no mark at all.
  const nodes = [folder('locked'), entry('a', 'locked'), folder('open'), entry('b', 'open')];
  const storage = vaultWith(nodes, { a: await lockSecret('hunter2', 'a1', 'correct-horse-battery') });
  const mod = loadWithVscode<typeof import('../pinOnCreate')>('../pinOnCreate', {
    window: { showInputBox: () => Promise.resolve(undefined) },
  });

  assert.deepEqual(await mod.pinForNewEntry(storage, 'a1', 'open'), { kind: 'none' });
  assert.deepEqual(
    await mod.pinForNewEntry(storage, 'a1', 'locked'),
    { kind: 'cancelled' },
    'dismissing the box means no entry is created — not an unprotected one',
  );
});

test('a PARTIAL run names what could not be done, and that a re-run finishes it', () => {
  const said = runReport(['a', 'b'], ['c', 'd']);

  assert.match(said, /2 entries are protected/);
  assert.match(said, /2 could not be: c, d/, 'which ones — not a count nobody can act on');
  assert.match(said, /unchanged and still readable/, 'and what state they are in');
  assert.match(said, /run it again/, 'and the repair, which is the same command');
});

