import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';

/**
 * The checkbox of the *Settings* page decides whether a stored database password may go to a server that no public CA vouches for. So the page
 * writes the User value only, takes nothing but a boolean, and after a save that failed shows what is still stored, not what was clicked.
 */

type Message = { type: string; value?: unknown };

function page(stored: boolean, update: () => Promise<void> = () => Promise.resolve()) {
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
      createWebviewPanel: () => ({ webview, reveal: () => undefined, onDidDispose: () => hook }),
      showErrorMessage: (text: string) => { world.errors.push(text); return Promise.resolve(undefined); },
    },
  }).showSettings();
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
