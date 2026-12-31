import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { BRIDGE_FLOW_ENABLED } from '../bridgeFlowSwitch';
import { KEY, click, settled, world, writtenKey } from './personRoadsWorld';

const scope = cleanupScope();
after(() => scope.close());

test('SW1: the new flow is on, and the manifest starts the extension in every window, or a bridge would not come back after a restart', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { activationEvents?: string[] };
  assert.deepEqual([BRIDGE_FLOW_ENABLED, manifest.activationEvents], [true, ['onStartupFinished']]);
});

test('SW2: switch off, Open Remote Bridge is the old road: a token minted, the forward to the main broker port, no listener of its own, no note', async () => {
  const w = world({ bridgeFlow: false, clicks: [writtenKey('/storage/keys/1/call.key')] });
  await click(w, 'openRemoteBridge');
  await settled();

  assert.equal(w.shares.length, 1, 'one token minted, as the old road does');
  assert.deepEqual([w.listeners.length, w.notes.length], [0, 0], 'no listener of its own and no note on the server');
  assert.equal(w.children.length, 1, 'one bridge ssh');
  const forward = w.bridgeArgvs[0][w.bridgeArgvs[0].indexOf('-R') + 1];
  assert.match(forward, /:127\.0\.0\.1:4242$/, 'the forward goes to the main broker port');
  assert.ok(w.infos.some((text) => text.startsWith('Bridge open to "box". Open an SSH session there, paste the setup block')), `the setup block is offered: ${JSON.stringify(w.infos)}`);
  assert.equal(w.bridges.isOpen(KEY), true);
});

test('SW3: switch off, Close stops the old road\'s bridge', async () => {
  const w = world({ bridgeFlow: false, clicks: [writtenKey('/storage/keys/1/call.key')] });
  await click(w, 'openRemoteBridge');
  await settled();
  assert.equal(w.bridges.isOpen(KEY), true);

  await click(w, 'closeRemoteBridge');
  await settled();
  assert.ok(w.children[0].killed > 0, 'the bridge ssh was stopped');
  assert.ok(w.infos.includes('The bridge to "box" is closed.'), `Close said so: ${JSON.stringify(w.infos)}`);
});
