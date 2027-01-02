import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { ArrivalHighlights } from '../arrivalHighlight';
import { FoundRows } from '../foundRow';
import { rowReveals } from '../rowReveal';
import { askedOverSearch, searchBoxOpener } from '../searchBox';
import type { TreeElement, TreeNode } from '../types';

/** The editor's box: it is hidden by Esc, by Enter and by any other question, without a reason, and says so again when it is disposed. */
function filterBox(tree: { filter: string }, onClosed: () => void) {
  const hidden: (() => void)[] = [];
  let changed = (_value: string): void => {};
  const hide = (): void => hidden.forEach((listener) => listener());
  const box = {
    value: '', title: '', placeholder: '', prompt: '', ignoreFocusOut: false,
    onDidChangeValue: (listener: (value: string) => void) => { changed = listener; },
    onDidAccept: () => {},
    onDidHide: (listener: () => void) => { hidden.push(listener); },
    show: () => {}, hide, dispose: hide,
  };
  searchBoxOpener(() => box as never, onClosed)({ before: tree.filter, current: () => tree.filter, apply: (value: string) => { tree.filter = value; } } as never);
  return { type: (value: string) => { box.value = value; changed(value); }, hide };
}

test('the PIN of a found entry leaves the filter on, given or declined; Esc still drops it', async () => {
  for (const answer of ['1234', undefined]) {
    const tree = { filter: '' };
    const box = filterBox(tree, () => {});
    box.type('mail');
    assert.equal(await askedOverSearch(async () => { box.hide(); return answer; }), answer);
    assert.equal(tree.filter, 'mail');
  }

  const tree = { filter: '' };
  let closed = 0;
  const box = filterBox(tree, () => { closed += 1; });
  box.type('mail');
  await assert.rejects(askedOverSearch(() => Promise.reject(new Error('no box')))); // an earlier question that failed is over
  box.hide();
  assert.deepEqual([tree.filter, closed], ['', 1]);
});

test('the end of a filter goes once to the row clicked last under it', () => {
  const found = new FoundRows();
  const [a, sameIdElsewhere] = [{ accountId: 'one', id: 'x' }, { accountId: 'two', id: 'x' }];
  found.clicked(a, 'mail');
  found.selected(sameIdElsewhere, 'mail');
  assert.equal(found.takeAfter('mail'), undefined);
  found.selected(sameIdElsewhere, ''); // the repaint after an emptied box
  assert.deepEqual(found.takeAfter('  '), sameIdElsewhere);
  assert.equal(found.takeAfter(''), undefined);

  for (const elsewhere of [() => found.clicked(a, ''), () => found.selected(sameIdElsewhere, '')]) { // at the row they want already
    found.clicked(a, 'mail');
    elsewhere();
    assert.equal(found.takeAfter(''), undefined);
  }
});

const COUNT = 400;
const ROWS = Array.from({ length: COUNT }, (_, at) => ({ kind: 'node', accountId: 'one', node: { id: `${at}`, name: `${at}` } }) as unknown as TreeElement & { node: TreeNode });

/** A list that scrolls as little as it can, as the editor's tree does. Answers the first row on the screen after the reveal of one. */
interface Meanwhile {
  readonly view: { selection: TreeElement[] };
  readonly tree: { searchQuery: string };
  readonly reveal: (accountId: string, id: string) => Promise<void>;
}

async function topAfter(target: number, height: number, from: number, onStep: (now: Meanwhile) => void = () => {}): Promise<number> {
  let top = from;
  const view = {
    selection: [] as TreeElement[],
    reveal: async (element: TreeElement, options: { select: boolean }): Promise<void> => {
      const at = ROWS.indexOf(ROWS.find((row) => row.node.id === (element as { node: TreeNode }).node.id) as never);
      top = Math.min(at, Math.max(top, at - height + 1));
      if (options.select) {
        view.selection = [element];
      } else {
        onStep({ view, tree, reveal });
      }
    },
  };
  const tree = { searchQuery: '', getChildren: (under?: TreeElement) => (under === undefined ? ROWS : []), getTreeItem: () => ({ collapsibleState: 0 }) };
  const reveal = rowReveals({ view, tree: tree as never, nodeOf: (_account, id) => ROWS[Number(id)]?.node, arrivals: new ArrivalHighlights(), repaintTints: () => {} });
  await reveal('one', `${target}`);
  await new Promise((done) => setImmediate(done));
  return top;
}

test('a row from far away ends near the middle of the view, whatever the height', async () => {
  for (let height = 9; height <= 100; height += 1) {
    for (const from of [0, COUNT - height]) {
      const place = (200 - (await topAfter(200, height, from)) + 0.5) / height;
      assert.ok(place > 0.3 && place < 0.7, `${height} rows, from ${from}: at ${Math.round(place * 100)} %`);
    }
  }
});

test('a row near an end of the tree stays in sight, and the tree is then at that end', async () => {
  for (let height = 9; height <= 100; height += 1) {
    assert.equal(await topAfter(2, height, COUNT - height), 0);
    assert.equal(await topAfter(COUNT - 3, height, 0), COUNT - height);
  }
});

test('a click on another row, a new search and a later arrival each end the move to the middle', async () => {
  const enders: ((now: Meanwhile) => void)[] = [
    ({ view }) => { view.selection = [ROWS[7]]; },
    ({ tree }) => { tree.searchQuery = 'mail'; },
    ({ reveal }) => { void reveal('one', '399'); }, // the last row: it has no move of its own
  ];
  for (const end of enders) {
    let steps = 0;
    await topAfter(200, 30, 0, (now) => {
      steps += 1;
      if (steps === 1) {
        end(now);
      }
    });
    assert.ok(steps <= 2, `${steps} steps`); // the second one is the last row itself
  }
});
