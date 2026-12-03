import assert from 'node:assert/strict';
import Module from 'node:module';
import { test } from 'node:test';
import type { BridgeSource } from '../bridgesSection';
import type { BridgeRowData, TreeElement, TreeNode } from '../types';

/**
 * The tree's side of F-M7-8: the Bridges section is the FIRST root, above the Search row, and only where the extension gave the provider a
 * bridge source; an entry's row shows the green dot right of its name while the bridge is up (state `open`), and offers Close (`:bridged`)
 * when the board says a bridge is held anywhere. The `vscode` stand-in is the one `treeProviderSearch.test.ts` uses, with the checkbox enum.
 */

class FakeTreeItem {
  id?: string;
  description?: string;
  contextValue?: string;
  iconPath?: unknown;
  tooltip?: unknown;
  command?: unknown;
  resourceUri?: unknown;
  checkboxState?: number;
  constructor(
    readonly label: string,
    readonly collapsibleState?: number,
  ) {}
}

interface Provider {
  bridgeSource: BridgeSource | undefined;
  isBridged: ((accountId: string, nodeId: string) => boolean) | undefined;
  getChildren(element?: TreeElement): TreeElement[];
  getTreeItem(element: TreeElement): Promise<FakeTreeItem> | FakeTreeItem;
  setSearchQuery(value: string): void;
}

const ProviderClass = ((): new (storage: unknown, uri: unknown) => Provider => {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  loader._load = function patched(request: string, ...rest: unknown[]): unknown {
    if (request === 'vscode') {
      return {
        TreeItem: FakeTreeItem,
        ThemeIcon: class {
          constructor(
            readonly id: string,
            readonly color?: unknown,
          ) {}
        },
        ThemeColor: class {
          constructor(readonly id: string) {}
        },
        MarkdownString: class {
          supportThemeIcons = false;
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
        TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
        Uri: {
          joinPath: (...parts: unknown[]): object => ({ parts }),
          from: (parts: unknown): object => ({ parts }),
        },
      };
    }
    return original.call(this, request, ...rest);
  };
  try {
    return (require('../treeDataProvider') as { CredTreeDataProvider: never }).CredTreeDataProvider as never;
  } finally {
    loader._load = original;
  }
})();

/** The ssh entry's details, built as the real type (`EntityMetadata`), so a new required field breaks the build here. */
function sshDetails(overrides: Partial<NonNullable<TreeNode['details']>> = {}): NonNullable<TreeNode['details']> {
  return { id: 'e1', name: 'Prod server', isSshEnabled: true, host: 'prod.example.com', ...overrides };
}

const SSH_NODE: TreeNode = { id: 'e1', name: 'Prod server', type: 'entity', details: sshDetails() };

function fakeStorage() {
  const accounts = [{ accountId: 'a1', email: 'one@example.com', provider: 'microsoft' }];
  return {
    getAccounts: () => accounts,
    getAccount: (id: string) => accounts.find((a) => a.accountId === id),
    getNodes: (accountId: string) => (accountId === 'a1' ? [SSH_NODE] : []),
    getNode: (accountId: string, id: string) => (accountId === 'a1' && id === 'e1' ? SSH_NODE : undefined),
    getChildren: (accountId: string, parentId: string | null) => (accountId === 'a1' && parentId === null ? [SSH_NODE] : []),
    getPassword: () => Promise.resolve(undefined),
  };
}

function build(): Provider {
  return new ProviderClass(fakeStorage(), { fsPath: '/ext' });
}

function source(states: Record<string, string>, rows: readonly BridgeRowData[] = []): BridgeSource {
  return { stateOf: (accountId, nodeId) => states[`${accountId}:${nodeId}`], rows: () => rows };
}

const NODE_ELEMENT: TreeElement = { kind: 'node', accountId: 'a1', node: SSH_NODE };

test('with a bridge source the roots start with the Bridges section, then Search, then the accounts', () => {
  const tree = build();
  tree.bridgeSource = source({});
  assert.deepEqual(
    tree.getChildren().map((root) => (root.kind === 'account' ? root.account.email : root.kind)),
    ['bridgesRoot', 'search', 'one@example.com'],
  );
});

test('without a bridge source the roots are unchanged: no Bridges section', () => {
  const tree = build();
  assert.equal(tree.bridgeSource, undefined);
  assert.deepEqual(
    tree.getChildren().map((root) => (root.kind === 'account' ? root.account.email : root.kind)),
    ['search', 'one@example.com'],
  );
});

test('the Bridges section stays above Search while a filter hides every account', () => {
  const tree = build();
  tree.bridgeSource = source({});
  tree.setSearchQuery('nothing-matches-this');
  assert.deepEqual(tree.getChildren().map((root) => root.kind), ['bridgesRoot', 'search']);
});

test('the Bridges root lists the source\'s rows, or the one inert row when none is held', async () => {
  const tree = build();
  tree.bridgeSource = source({});
  const [root] = tree.getChildren();
  assert.ok(root !== undefined);
  assert.deepEqual(tree.getChildren(root), [{ kind: 'bridgeRow', row: undefined }]);
  assert.equal((await tree.getTreeItem(root)).description, 'none');

  const held: BridgeRowData = { key: 'a1:e1', accountId: 'a1', nodeId: 'e1', state: 'open', here: false };
  tree.bridgeSource = source({}, [held]);
  const [heldRoot] = tree.getChildren();
  assert.ok(heldRoot !== undefined);
  assert.deepEqual(tree.getChildren(heldRoot), [{ kind: 'bridgeRow', row: held }]);
  const [rowElement] = tree.getChildren(heldRoot);
  assert.ok(rowElement !== undefined);
  const item = await tree.getTreeItem(rowElement);
  assert.equal(item.label, 'Prod server', 'the entry\'s name is looked up in this window\'s storage by its key');
  assert.equal(item.checkboxState, 1);
  assert.equal(item.description, '🟢 open · another window');
  assert.deepEqual(tree.getChildren(rowElement), [], 'a row has nothing under it');
});

test('an entity row\'s description starts with the green dot when the bridge source says open', async () => {
  const tree = build();
  tree.bridgeSource = source({ 'a1:e1': 'open' });
  const item = await tree.getTreeItem(NODE_ELEMENT);
  assert.ok(item.description?.startsWith('🟢'), `description: ${JSON.stringify(item.description)}`);
});

/** The description of the ssh entry's row under a bridge source with these states. */
async function descriptionWith(tree: Provider, states: Record<string, string>): Promise<string> {
  tree.bridgeSource = source(states);
  return (await tree.getTreeItem(NODE_ELEMENT)).description ?? '';
}

test('an entity row has no dot while the bridge is connecting, waiting or locked, or when none is held, or with no source', async () => {
  const tree = build();
  const plain = (await tree.getTreeItem(NODE_ELEMENT)).description ?? '';
  assert.equal(plain.includes('🟢'), false, 'no source: no dot');
  assert.equal(await descriptionWith(tree, {}), plain, 'a source with nothing held');
  for (const state of ['connecting', 'waiting', 'locked']) {
    assert.equal(await descriptionWith(tree, { 'a1:e1': state }), plain, `state ${state}: the description is the plain one`);
  }
  assert.equal(await descriptionWith(tree, { 'a1:e1': 'open' }), plain === '' ? '🟢' : `🟢 ${plain}`, 'the dot is the only difference when it is up');
});

/** The bridge token of an ssh entry's context value: `:bridged` (Close offered) or `:nobridge` (Open offered). */
async function bridgeToken(tree: Provider): Promise<string | undefined> {
  const item = await tree.getTreeItem(NODE_ELEMENT);
  return /:(bridged|nobridge)\b/.exec(item.contextValue ?? '')?.[1];
}

test('BB4: an ssh entity row is :nobridge when no window holds a bridge, and :bridged when the board says one is held anywhere', async () => {
  const tree = build();
  tree.isBridged = () => false;
  assert.equal(await bridgeToken(tree), 'nobridge', 'fixture: an ssh entry with no bridge offers Open');
  const board = source({ 'a1:e1': 'open' });
  tree.isBridged = (accountId, nodeId) => board.stateOf(accountId, nodeId) !== undefined;
  assert.equal(await bridgeToken(tree), 'bridged');
});
