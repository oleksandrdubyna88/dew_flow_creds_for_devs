import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { plainStoreIn } from '../dbPlainStore';
import { loadWithVscode } from './vscodeStub';

/**
 * The checkbox of the *Settings* page decides whether a stored database password may go to a server that no public CA vouches for. So the page
 * writes the User value only, takes nothing but a boolean, and after a save that failed shows what is still stored, not what was clicked.
 */

const NAMES: Readonly<Record<string, string>> = { 'a/e': 'demo-cache', 'b/s': 'demo-server' };

type Message = { type: string; value?: unknown; rows?: { id: string; text: string }[] };

function page(stored: boolean, update: () => Promise<void> = () => Promise.resolve(), storageDir = '/nonexistent') {
  const world = { stored, updates: [] as unknown[][], posted: [] as Message[], errors: [] as string[], html: '', click: (_message: unknown): void => undefined };
  const hook = { dispose: (): void => undefined };
  const webview = {
    set html(value: string) { world.html = value; },
    postMessage: (message: Message) => { world.posted.push(message); return Promise.resolve(true); },
    onDidReceiveMessage: (listener: (message: unknown) => void) => { world.click = listener; return hook; },
  };
  const configuration = {
    get: (_key: string, fallback: unknown) => fallback,
    inspect: () => ({ defaultValue: false, globalValue: world.stored, workspaceValue: true }),
    update: async (key: string, value: boolean, target: number) => { world.updates.push([key, value, target]); await update(); world.stored = value; },
  };
  loadWithVscode<typeof import('../settingsPanel')>('../settingsPanel', {
    ViewColumn: { Active: -1 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    workspace: { getConfiguration: () => configuration, onDidChangeConfiguration: () => hook },
    window: {
      createWebviewPanel: () => ({ webview, reveal: () => undefined, onDidDispose: () => hook, onDidChangeViewState: () => hook }),
      showErrorMessage: (text: string) => { world.errors.push(text); return Promise.resolve(undefined); },
    },
  }).showSettings({ storageDir, nameOf: (accountId, entityId) => NAMES[`${accountId}/${entityId}`] });
  return world;
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const shown = (world: ReturnType<typeof page>): unknown => world.posted.filter((message) => message.type === 'acceptSelfSigned').at(-1)?.value;

test('the box shows and writes the User value only, and takes nothing but a boolean', async () => {
  const world = page(false);
  assert.ok(!/id="acceptSelfSigned" checked/.test(world.html), 'a workspace value does not tick it');
  world.click({ type: 'acceptSelfSigned', value: 'true' });
  await settle();
  assert.deepEqual(world.updates, []);
  world.click({ type: 'acceptSelfSigned', value: true });
  await settle();
  assert.deepEqual(world.updates, [['acceptSelfSignedDatabaseCertificates', true, 1]]);
  assert.equal(shown(world), true);
});

test('a box that could not be turned off shows that it is still on', async () => {
  const world = page(true, () => Promise.reject(new Error('settings.json has unsaved changes')));
  assert.ok(/id="acceptSelfSigned" checked/.test(world.html));
  world.click({ type: 'acceptSelfSigned', value: false });
  await settle();
  assert.equal(shown(world), true);
  assert.match(world.errors[0], /is still on/);
});

test('a permission to send a Redis password without TLS is listed and can be taken back', async () => {
  const scope = cleanupScope();
  try {
    const storageDir = ownedDir(scope, 'settings');
    const store = plainStoreIn(storageDir);
    const key = { accountId: 'a', entityId: 'e', serverAccountId: 'b', serverEntityId: 's', address: { host: 'localhost', port: 6379 } };
    store.allow(key);
    const [file] = fs.readdirSync(path.join(storageDir, 'db-plain-passwords'));
    assert.doesNotMatch(fs.readFileSync(path.join(storageDir, 'db-plain-passwords', file), 'utf8'), /localhost|6379/, 'the address is not in the file');
    const world = page(false, undefined, storageDir);
    world.click({ type: 'ready' });
    await settle();
    const [row] = world.posted.at(-1)?.rows ?? [];
    assert.match(row.text, /^"demo-cache", as seen from "demo-server", allowed on \d{4}-\d\d-\d\d$/);
    world.click({ type: 'forgetPlain', id: row.id });
    await settle();
    assert.deepEqual([world.posted.at(-1)?.rows, store.allowed(key)], [[], false]);
  } finally {
    scope.close();
  }
});
