import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { KEY, click, settled, world, writtenKey } from './personRoadsWorld';

const scope = cleanupScope();
after(() => scope.close());

test('SW2: switch off, Open Remote Bridge is the released road: a token minted, the forward to the main broker port, no listener of its own, no note', async () => {
  const w = world({ bridgeFlow: false, clicks: [writtenKey('/storage/keys/1/call.key')] });
  await click(w, 'openRemoteBridge');
  await settled();

  assert.equal(w.shares.length, 1, 'one token minted, as the released road does');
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
