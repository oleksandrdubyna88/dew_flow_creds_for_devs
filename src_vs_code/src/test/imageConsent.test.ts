import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_IMAGES_BUTTON, IMAGE_GRANT_USES } from '../imageGrants';
import { ASK_WINDOW_MS, consentStampsFor } from '../mcpConsentPolicy';
import type { McpAccess } from '../mcpAccess';
import type { TreeNode } from '../types';
import { MAX_REQUEST_BODY_BYTES } from '../brokerProtocol';
import { MAX_PUT_IMAGE_BODY_BYTES } from '../putImageRequest';
import { Answer, call, share, world } from './brokerWorld';
import { loadWithVscode } from './vscodeStub';

// #515: "Allow images for this session" is a consent of its own. It must quiet later images of that one session and nothing else, and it must
// not outlive a Forget. The real broker over production's own `mcpUseHooks`; only the action is scripted.

const IMAGE = { entry: 'e1', session: 'work', destination: 'deploy@prod', port: 22, format: 'png', data: 'x' };

function windowOf(mcp: McpAccess, options: { answers?: (string | undefined)[]; holdDialogs?: boolean; consentTimeoutMs?: number }) {
  const hooks = loadWithVscode<typeof import('../mcpHooks')>('../mcpHooks', { window: {} });
  const held = new Map<string, unknown>();
  const state = { get: <T,>(key: string): T | undefined => held.get(key) as T | undefined, update: (key: string, value: unknown) => Promise.resolve(void held.set(key, value)) };
  const nodes: TreeNode[] = [
    { id: 'f1', name: 'Projects', type: 'folder', parentId: null, mcp },
    { id: 'e1', name: 'prod', type: 'entity', parentId: 'f1', details: { id: 'e1', name: 'prod', kind: 'ssh', isSshEnabled: true } },
  ];
  const source = { getAccounts: () => [{ accountId: 'a1' }], getNode: (_a: string, id: string) => nodes.find((node) => node.id === id) };
  const clock = { now: 1_700_000_000_000 };
  const { resolveMcpUse, rememberMcpConsent, imageGrants } = hooks.mcpUseHooks(source, state, () => clock.now);
  const w = world({ ...options, mcpResolve: resolveMcpUse, mcpRemember: rememberMcpConsent, supports: ['exec', 'putImage'], hooks: { imageGrants } });
  return { w, held, nodes, clock, forget: () => consentStampsFor(state).forgetAll(clock.now) };
}

const image = (port: number, more: Record<string, unknown> = {}): Promise<Answer> => call(port, '/v1/mcp/use/putImage', { body: { ...IMAGE, ...more } });
const exec = (port: number): Promise<Answer> => call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

async function until(ready: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!ready()) {
    assert.ok(Date.now() < end, 'timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

for (const ask of ['always', 'every12h'] as const) {
  test(`${ask}: the third button quiets the next image of that session, and exec still asks, with no stamp for the entry`, async () => {
    const { w, held } = windowOf({ use: true, ask }, { answers: [ALLOW_IMAGES_BUTTON, 'Deny'] });
    try {
      const { port } = await share(w);

      assert.equal((await image(port)).status, 200);
      assert.equal((await image(port)).status, 200);
      assert.equal(w.dialogs.length, 1, 'the second image asked nobody');
      assert.deepEqual(w.buttons[0], ['Allow', ALLOW_IMAGES_BUTTON, 'Deny']);
      assert.ok(w.dialogs[0].includes('100 more images from any agent on this machine for the session name "work" on deploy@prod, port 22, for up to 12 hours'), w.dialogs[0]);
      assert.ok(w.audit.some((line) => line.includes('images allowed for this session')), 'the quiet call is in the journal');

      assert.equal((await exec(port)).status, 403, 'a command is asked about, and was denied');
      assert.equal(w.dialogs.length, 2);
      assert.deepEqual(w.buttons[1], ['Allow', 'Deny']);
      assert.equal(held.size, 0, 'no 12-hour stamp of the entry');
    } finally {
      w.server.dispose();
    }
  });
}

test('the grant is of one session, address and set of switches: anything else asks again', async () => {
  const { w, nodes } = windowOf({ use: true }, { answers: [ALLOW_IMAGES_BUTTON, 'Deny', 'Deny', 'Deny', 'Deny'] });
  try {
    const { port } = await share(w);
    await image(port);

    for (const other of [{ session: 'other' }, { destination: 'root@prod' }, { port: 2222 }]) {
      const asked = w.dialogs.length;
      assert.equal((await image(port, other)).status, 403, JSON.stringify(other));
      assert.equal(w.dialogs.length, asked + 1, JSON.stringify(other));
    }
    nodes[0].mcp = { use: true, edit: true };
    assert.equal((await image(port)).status, 403, 'the switches changed');
  } finally {
    w.server.dispose();
  }
});

test('a plain Allow covers one image only', async () => {
  const { w } = windowOf({ use: true }, { answers: ['Allow', 'Deny'] });
  try {
    const { port } = await share(w);

    assert.equal((await image(port)).status, 200);
    assert.equal((await image(port)).status, 403, 'asked again, and denied');
  } finally {
    w.server.dispose();
  }
});

test('Forget ends the grant, also the one of a dialog that was open while it ran', async () => {
  const { w, forget } = windowOf({ use: true }, { holdDialogs: true });
  try {
    const { port } = await share(w);
    const first = image(port);
    await until(() => w.openDialogs.length === 1);
    await forget();
    w.openDialogs[0](ALLOW_IMAGES_BUTTON);
    assert.equal((await first).status, 200, 'the image the person allowed is stored');

    const second = image(port);
    await until(() => w.openDialogs.length === 2);
    w.openDialogs[1]('Deny');
    assert.equal((await second).status, 403, 'the next one asks');
  } finally {
    w.server.dispose();
  }
});

test('a click on the third button after the call timed out allows nothing', async () => {
  const { w } = windowOf({ use: true }, { holdDialogs: true, consentTimeoutMs: 40 });
  try {
    const { port } = await share(w);
    await image(port);
    w.openDialogs[0](ALLOW_IMAGES_BUTTON);
    await until(() => w.notices.length === 1);

    await image(port);
    assert.equal(w.openDialogs.length, 2, 'asked again');
    assert.deepEqual(w.ran, []);
  } finally {
    w.server.dispose();
  }
});

test('the grant ends after its last image, also when two calls want it at once, and at 12 hours', async () => {
  const { w, clock } = windowOf({ use: true }, { answers: [ALLOW_IMAGES_BUTTON] });
  try {
    const { port } = await share(w);
    await image(port);
    for (let used = 0; used < IMAGE_GRANT_USES - 1; used += 1) {
      clock.now += 1;
      await image(port, {}).then((answer) => assert.ok([200, 429].includes(answer.status)));
    }
    w.answers.push(ALLOW_IMAGES_BUTTON);
    assert.equal(w.dialogs.length, 1);
    await Promise.all([image(port), image(port)]);
    assert.equal(w.dialogs.length, 2, 'one of the two asked');

    clock.now += ASK_WINDOW_MS;
    await image(port);
    assert.equal(w.dialogs.length, 3, 'twelve hours later it asks');
  } finally {
    w.server.dispose();
  }
});

test('only the image route takes a large body', async () => {
  const { w } = windowOf({ use: true, ask: 'never' }, {});
  try {
    const { port } = await share(w);
    const large = 'A'.repeat(MAX_REQUEST_BODY_BYTES);

    assert.equal((await image(port, { data: large })).status, 200);
    assert.equal((await image(port, { data: 'A'.repeat(MAX_PUT_IMAGE_BODY_BYTES) })).status, 413);
    assert.equal((await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: large } })).status, 413);
    assert.equal(w.ran.length, 1);
  } finally {
    w.server.dispose();
  }
});
