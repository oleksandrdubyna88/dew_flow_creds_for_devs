import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { folderRunScope, listedRows } from '../folderRunList';
import { siblingOrder } from '../stateKeys';
import { isTrashFolder } from '../trash';
import { EntityMetadata, TreeElement, TreeNode } from '../types';
import { loadWithVscode } from './vscodeStub';

/**
 * The picker lists what the FILTERED tree shows under the folder (#463, D7): checked against the REAL `CredTreeDataProvider`
 * under the `vscode` stub, never against a copy of its rule. The expected ids are collected by walking the provider's own
 * `getChildren`, minus `skip` folders and the Trash.
 */

class FakeTreeItem {
  constructor(readonly label: string, readonly collapsibleState?: number) {}
}

const STUB = {
  TreeItem: FakeTreeItem,
  ThemeIcon: class {
    constructor(readonly id: string, readonly color?: unknown) {}
  },
  ThemeColor: class {
    constructor(readonly id: string) {}
  },
  MarkdownString: class {
    value = '';
    appendText(text: string): void {
      this.value += text;
    }
  },
  EventEmitter: class {
    event = (): void => {};
    fire(): void {}
  },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  Uri: { joinPath: (...parts: unknown[]): object => ({ parts }), from: (parts: unknown): object => ({ parts }) },
};

interface Provider {
  getChildren(element?: TreeElement): TreeElement[];
  setSearchQuery(value: string): void;
  shownChildrenOf(accountId: string, parent: TreeNode | null): readonly TreeNode[];
}

const folder = (id: string, name: string, parentId: string | null, extra: Partial<TreeNode> = {}): TreeNode => ({ id, name, type: 'folder', folderType: 'terminal', parentId, ...extra });
const entry = (id: string, parentId: string, details: Partial<EntityMetadata> = {}): TreeNode => ({
  id,
  name: id,
  type: 'entity',
  parentId,
  details: { id, name: id, isSshEnabled: false, isTerminal: true, command: 'tmux attach', commandArgs: [{ value: '-t {name}' }], ...details },
});

const TOP = folder('f', 'sessions', null);
const NODES: readonly TreeNode[] = [
  TOP,
  folder('w', 'workers', 'f'),
  folder('k', 'skip', 'f'),
  folder('t', 'Old', 'f', { isTrash: true }),
  folder('d', 'deep', 'w'),
  entry('alpha-api', 'f'),
  entry('beta-db', 'f', { dependsOn: ['alpha-api'] }),
  entry('worker-one', 'w'),
  entry('worker-two', 'w', { tags: ['prod'] }),
  entry('deep-api', 'd'),
  entry('skipped-api', 'k'),
  entry('trashed-api', 't'),
  entry('pw', 'f', { isTerminal: false, command: undefined, commandArgs: [] }),
];

function storage() {
  const accounts = [{ accountId: 'a1', email: 'one@example.com', provider: 'microsoft' }];
  return {
    getAccounts: () => accounts,
    getAccount: (id: string) => accounts.find((a) => a.accountId === id),
    getNodes: () => NODES,
    getNode: (_a: string, id: string) => NODES.find((n) => n.id === id),
    getChildren: (_a: string, parentId: string | null) => NODES.filter((n) => (n.parentId ?? null) === parentId).sort(siblingOrder),
    getPassword: () => Promise.resolve(undefined),
  };
}

function provider(query: string): Provider {
  const mod = loadWithVscode<{ CredTreeDataProvider: new (s: unknown, u: unknown) => Provider }>('../treeDataProvider', STUB);
  const made = new mod.CredTreeDataProvider(storage(), { fsPath: '/ext' });
  made.setSearchQuery(query);
  return made;
}

/** Terminal entry ids the tree draws under `node`, through `getChildren`, minus `skip` folders and the Trash. */
function drawnUnder(p: Provider, node: TreeNode): string[] {
  const children = p.getChildren({ kind: 'node', accountId: 'a1', node } as TreeElement);
  return children.flatMap((child) => (child.kind === 'node' ? drawnAt(p, child.node) : []));
}

function drawnAt(p: Provider, node: TreeNode): string[] {
  return node.type === 'folder' ? drawnInFolder(p, node) : [node.id].filter(() => node.details?.isTerminal === true);
}

function drawnInFolder(p: Provider, node: TreeNode): string[] {
  return node.name === 'skip' || isTrashFolder(node) ? [] : drawnUnder(p, node);
}

function listed(query: string): string[] {
  const p = provider(query);
  const source = {
    childrenOf: (id: string) => storage().getChildren('a1', id),
    factsOf: () => ({ shellRefusal: () => undefined, isOpen: () => false, lookup: () => undefined }),
    titleOf: (name: string, parent: TreeNode) => `${parent.name}/${name}`,
    nodeOf: (id: string) => storage().getNode('a1', id),
  };
  const searched = query.trim().length > 0;
  const list = listedRows(TOP, folderRunScope(TOP, source), searched ? (node) => p.shownChildrenOf('a1', node) : undefined);
  return list.kind === 'list' ? list.rows.map((r) => r.row.id).sort() : [];
}

const QUERIES = ['api', 'worker one', 'workers', 'sessions', 'has:deps', 'has:x', '   ', 'nothing-matches-this'];

test('for_every_query_the_list_is_what_the_filtered_tree_shows_under_the_folder', () => {
  for (const query of QUERIES) {
    const expected = drawnUnder(provider(query), TOP).sort();
    assert.deepEqual(listed(query), expected, `query ${JSON.stringify(query)}`);
  }
  // The fixture reaches every shape it is meant to: a term, two terms, a subfolder's name, the folder's own name, a predicate.
  assert.deepEqual(listed('api'), ['alpha-api', 'deep-api']);
  assert.deepEqual(listed('worker one'), ['worker-one']);
  assert.deepEqual(listed('workers'), ['worker-one', 'worker-two']);
  // The tree's shortcut opens the matched folder's DIRECT children only; a subfolder is filtered again, and the picker follows the tree.
  assert.deepEqual(listed('sessions'), ['alpha-api', 'beta-db']);
  assert.deepEqual(listed('has:deps'), ['beta-db']);
  assert.deepEqual(listed('nothing-matches-this'), []);
});

test('a_skip_folder_that_the_search_finds_is_still_left_out_of_the_real_trees_list', () => {
  assert.ok(provider('skipped').shownChildrenOf('a1', TOP).some((n) => n.id === 'k'), 'the tree itself shows the skip folder');
  assert.deepEqual(listed('skipped'), []);
});

const SRC = path.join(__dirname, '..', '..', 'src');
const importsOf = (file: string): string[] =>
  [...readFileSync(path.join(SRC, file), 'utf8').matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);

test('the_list_builder_imports_no_search_module', () => {
  const imports = importsOf('folderRunList.ts');
  assert.ok(!imports.includes('./treeSearch') && !imports.includes('./searchPredicates') && !imports.includes('./providerSearch'), imports.join(', '));
});

test('the_scan_finds_the_provider_importing_tree_search', () => {
  assert.ok(importsOf('treeDataProvider.ts').includes('./treeSearch'), 'the scan above must be able to see an import');
});
