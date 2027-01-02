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

type Row = TreeElement & { node: TreeNode };
const nodeRow = (id: string): Row => ({ kind: 'node', accountId: 'one', node: { id, name: id } }) as unknown as Row;
const [SEARCH, ACCOUNT] = [{ kind: 'search' }, { kind: 'account' }] as unknown as TreeElement[];
const [CLOSED, OPEN] = [nodeRow('closed'), nodeRow('open')];
/** What the tree has open, from the top: two rows that cannot be revealed, a closed folder, an open one and the entries in it. */
const ROWS = [SEARCH, ACCOUNT, CLOSED, OPEN, ...Array.from({ length: 396 }, (_, at) => nodeRow(`${at + 4}`))];
const COUNT = ROWS.length;
const UNDER = new Map<TreeElement | undefined, TreeElement[]>([[undefined, [SEARCH, ACCOUNT]], [ACCOUNT, [CLOSED, OPEN]], [CLOSED, [nodeRow('hidden')]], [OPEN, ROWS.slice(4)]]);
const nodeOf = (id: string): TreeNode | undefined => (ROWS.find((row) => row.kind === 'node' && row.node.id === id) as Row | undefined)?.node;

interface Meanwhile {
  readonly view: { selection: TreeElement[] };
  readonly tree: { searchQuery: string };
  readonly reveal: (accountId: string, id: string) => Promise<void>;
}

/** A list that scrolls as little as it can, as the editor's tree does. Answers the first row on the screen after the reveal of one. */
async function topAfter(target: number, height: number, from: number, onStep: (now: Meanwhile) => void = () => {}, onFirst: (now: Meanwhile) => void = () => {}): Promise<number> {
  let top = from;
  const view = {
    selection: [] as TreeElement[],
    reveal: async (element: TreeElement, options: { select: boolean }): Promise<void> => {
      const at = ROWS.findIndex((row) => row.kind === 'node' && row.node.id === (element as Row).node.id);
      assert.ok(at >= 0, 'only a folder or an entry that the tree has open can be revealed');
      (options.select ? onFirst : onStep)({ view, tree, reveal });
      top = Math.min(at, Math.max(top, at - height + 1));
      view.selection = options.select ? [element] : view.selection;
    },
  };
  const tree = { searchQuery: '', getChildren: (under?: TreeElement) => UNDER.get(under) ?? [], getTreeItem: (row: TreeElement) => ({ collapsibleState: row === CLOSED ? 1 : UNDER.has(row) ? 2 : 0 }) };
  const reveal = rowReveals({ view, tree: tree as never, nodeOf: (_account, id) => nodeOf(id), arrivals: new ArrivalHighlights(), repaintTints: () => {} });
  await reveal('one', (ROWS[target] as Row).node.id);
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

test('a row near an end of the tree stays in sight, with no jump past it', async () => {
  for (let height = 9; height <= 100; height += 1) {
    assert.ok((await topAfter(5, height, COUNT - height)) <= 2); // the two rows above cannot be revealed
    assert.equal(await topAfter(COUNT - 3, height, 0), COUNT - height);
  }
});

test('a click on another row, a new search, a later arrival and a row that cannot be shown each end the move to the middle', async () => {
  const lastRow = (ROWS[COUNT - 1] as Row).node.id;
  const count = async (end: (now: Meanwhile) => void, when: 'first' | 'step'): Promise<number> => {
    let steps = 0;
    const step = (now: Meanwhile): void => {
      steps += 1;
      if (when === 'step' && steps === 1) {
        end(now);
      }
    };
    await topAfter(200, 30, 0, step, when === 'first' ? end : undefined);
    return steps;
  };
  assert.equal(await count(({ view }) => { view.selection = [ROWS[7]]; }, 'step'), 1);
  assert.equal(await count(({ tree }) => { tree.searchQuery = 'mail'; }, 'step'), 1);
  assert.equal(await count(({ tree }) => { tree.searchQuery = 'mail'; }, 'first'), 0);
  assert.equal(await count(() => { throw new Error('not shown'); }, 'first'), 0);
  assert.equal(await count(({ view, reveal }) => {
    void reveal('one', lastRow);
    view.selection = [ROWS[200]]; // the view does not know of the later row yet
  }, 'step'), 1);
});
