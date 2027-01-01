import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeTmuxFields, claudeTmuxFormScript, claudeTmuxRefusal } from '../claudeTmuxFormFields';
import { claudeTwinIn } from '../commandTargets';
import type { EntityFormOptions } from '../entityFormShape';
import type { StorageManager } from '../storageManager';
import type { EntityMetadata, TreeNode } from '../types';
import { MiniDocument, runFragment } from './miniDom';
import { HOST_CHK } from './mcpFormFixture';
import { sshNode } from './sshRoadWorld';
import { loadWithVscode } from './vscodeStub';

/** #593: *Keep in tmux and start Claude Code* in the form of a Terminal entry: what the page shows, what is saved, and what is refused. */

interface Typed {
  readonly on?: boolean;
  readonly server?: string;
  readonly host?: string;
  readonly folder?: string;
}

const TYPED_HOST: Typed = { on: true, server: '@typed', host: ' dev-server ', folder: '/srv/app' };

const posted = (claudeTmux: Typed, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'api-work',
  entityType: 'terminal',
  lifetime: 'keep',
  command: 'echo old',
  commandArgs: [{ value: 'one' }],
  terminalOs: 'linux',
  sshEntityId: 'of-the-command',
  claudeTmux,
  ...extra,
});

const said: string[] = [];
const panel = loadWithVscode<typeof import('../entityFormPanel')>('../entityFormPanel', {
  window: {
    showWarningMessage: (text: string) => Promise.resolve(void said.push(text)),
    showErrorMessage: (text: string) => Promise.resolve(void said.push(text)),
  },
  workspace: { getConfiguration: () => ({ get: (_key: string, whenUnset: unknown) => whenUnset }) },
  EventEmitter: class {
    event = (): void => undefined;
  },
});

function saved(claudeTmux: Typed, extra: Record<string, unknown> = {}): Partial<EntityMetadata> {
  const { details } = panel.toValues(posted(claudeTmux, extra), { entityId: 'e1' } as EntityFormOptions);
  const { command, commandArgs, terminalOs, sshEntityId, claudeTmux: kept } = details;
  return JSON.parse(JSON.stringify({ command, commandArgs, terminalOs, sshEntityId, claudeTmux: kept })) as Partial<EntityMetadata>;
}

test('the ticked box saves the server and the folder and no command; a chosen SSH entry replaces the typed host', () => {
  assert.deepEqual(saved(TYPED_HOST), { claudeTmux: { host: 'dev-server', folder: '/srv/app' } });
  assert.deepEqual(saved({ ...TYPED_HOST, server: 's1', folder: '' }), { sshEntityId: 's1', claudeTmux: {} });
  const own = { command: 'echo old', commandArgs: [{ value: 'one' }], terminalOs: 'linux', sshEntityId: 'of-the-command' };
  assert.deepEqual(saved({ ...TYPED_HOST, on: false }), own, 'unticked, the entry is an ordinary command again');
  assert.equal(saved(TYPED_HOST, { entityType: 'ssh' }).claudeTmux, undefined, 'another kind drops it');
  const inTypedFolder = panel.toValues(posted(TYPED_HOST), { entityId: 'e1', lockedKind: 'ssh' } as EntityFormOptions);
  assert.equal(inTypedFolder.details.claudeTmux, undefined, 'the kind of a typed folder decides over the posted one');
});

test('a name, a folder or a server that cannot run keeps the form open and says what to change', async () => {
  const cases: [Typed, Record<string, unknown>, RegExp][] = [
    [TYPED_HOST, { name: 'api work' }, /name/],
    [{ ...TYPED_HOST, folder: '~/app' }, {}, /full path/],
    [{ ...TYPED_HOST, server: '' }, {}, /server/i],
    [{ ...TYPED_HOST, host: '' }, {}, /server/i],
    [{ ...TYPED_HOST, host: '-oProxyCommand=x' }, {}, /host/],
    [{ ...TYPED_HOST, server: 'gone' }, {}, /server/i],
  ];
  const options = { entityId: 'e1', sshCandidates: [{ id: 's1', name: 'prod box' }] } as EntityFormOptions;
  for (const [form, extra, says] of cases) {
    said.length = 0;
    assert.equal(await panel.agreed(posted(form, extra), options), false, JSON.stringify([form, extra]));
    assert.match(said.join('\n'), says);
  }
  assert.equal(await panel.agreed(posted(TYPED_HOST), options), true);
  assert.equal(await panel.agreed(posted({ ...TYPED_HOST, server: 's1' }), options), true);
});

test('a second entry with the same session on the same server in another folder is refused; in the same folder, on another server or in the Trash it is not', () => {
  const entry = (id: string, details: Partial<EntityMetadata>, parentId: string | null = 'f'): TreeNode => ({ id, name: 'api-work', type: 'entity', parentId, details: { id, name: 'api-work', isSshEnabled: false, isTerminal: true, ...details } });
  const folders: TreeNode[] = [{ id: 'f', name: 'sessions', type: 'folder', parentId: null }, { id: 'trash', name: 'Trash', type: 'folder', parentId: null, isTrash: true }];
  const refusal = (other: TreeNode, form: Typed = { ...TYPED_HOST, host: 'deploy@prod.example' }): string | undefined => {
    const nodes = [...folders, sshNode('s1'), other];
    const storage = { getNodes: () => nodes, getNode: (_account: string, id: string) => nodes.find((node) => node.id === id) } as unknown as StorageManager;
    return claudeTmuxRefusal(posted(form), { claudeTwin: claudeTwinIn(storage, 'a1', 'e1') });
  };
  const overEntry = { sshEntityId: 's1', claudeTmux: { folder: '/srv/other' } };

  assert.match(refusal(entry('e2', overEntry)) ?? '', /^Another entry in the folder "sessions" already has the tmux session "api-work" on this server, in another folder\./);
  assert.deepEqual(
    [entry('e2', { ...overEntry, claudeTmux: { folder: '/srv/app' } }), entry('e2', { claudeTmux: { host: 'elsewhere' } }), entry('e2', overEntry, 'trash'), entry('e1', overEntry), entry('e2', { command: 'ls', sshEntityId: 's1' })].map((other) => refusal(other)),
    [undefined, undefined, undefined, undefined, undefined],
  );
});

test('the page shows the fields of the box in place of the command, the host only for the last line, and what will run', () => {
  const document = new MiniDocument();
  const ids = ['commandFields', 'argumentFields', 'claudeTmuxFields', 'claudeHostField', 'claudeNameError', 'claudeFolderError', 'claudePreview', 'claudeTmux', 'claudeServer', 'claudeHost', 'claudeFolder', 'name'];
  const at = Object.fromEntries(ids.map((id) => [id, document.place(id)]));
  const host = `function val(id) { return document.getElementById(id).value; }\nfunction currentKind() { return 'terminal'; }`;
  runFragment(`${HOST_CHK}\n${host}\n${claudeTmuxFormScript()}`, document, ['wireClaudeTmux']).wireClaudeTmux();
  const hidden = (): string[] => ids.filter((id) => at[id].hidden);
  assert.deepEqual(hidden(), ['claudeTmuxFields', 'claudeHostField', 'claudeNameError', 'claudeFolderError']);

  Object.assign(at.claudeTmux, { checked: true });
  Object.assign(at.claudeServer, { value: '@typed' });
  Object.assign(at.claudeHost, { value: 'dev-server' });
  Object.assign(at.claudeFolder, { value: '/srv/app' });
  Object.assign(at.name, { value: 'api-work' });
  at.claudeTmux.fire('change');
  assert.deepEqual(hidden(), ['commandFields', 'argumentFields', 'claudeNameError', 'claudeFolderError']);
  assert.equal(at.claudePreview.value, 'Claude Code in tmux session "api-work" on dev-server, in /srv/app');

  Object.assign(at.name, { value: 'api work' });
  Object.assign(at.claudeFolder, { value: 'app' });
  at.name.fire('input');
  assert.deepEqual(hidden(), ['commandFields', 'argumentFields'], 'both rules are shown as it is typed');
});

test('the form opens on the stored server: the SSH entry, the typed host, or an entry that is gone', () => {
  const page = (details: Partial<EntityMetadata>): string => claudeTmuxFields({ name: 'x', ...details }, [{ id: 's1', name: '<b>' }]);
  const chosen = (details: Partial<EntityMetadata>): string[] => [...page(details).matchAll(/<option value="([^"]*)" selected>([^<]*)</g)].map(([, value, label]) => `${value} ${label}`);
  assert.deepEqual(chosen({ claudeTmux: {}, sshEntityId: 's1' }), ['s1 &lt;b&gt; · SSH entry']);
  assert.deepEqual(chosen({ claudeTmux: { host: 'dev-server' } }), ['@typed Another host from my ssh config…']);
  assert.deepEqual(chosen({ claudeTmux: {}, sshEntityId: 'gone' }), ['gone (missing entry)']);
  assert.match(page({ claudeTmux: {}, sshEntityId: 'gone' }), /\(missing entry\)<\/option><option value="@typed">[^<]*<\/option><\/select>/, 'the typed host stays the last line');
});
