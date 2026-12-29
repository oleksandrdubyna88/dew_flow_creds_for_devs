import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { KEY, Parts, World, click, settled, world, writtenKey } from './personRoadsWorld';

/**
 * N16, the bridge: the key file that *Open Remote Bridge…* wrote belongs to the command until the bridge's `ssh` holds it, and is
 * deleted when THAT `ssh` ends: not when the command returns, not when *Close* is pressed, and not when another bridge ends.
 */

const scope = cleanupScope();
after(() => scope.close());

const FIRST = '/storage/keys/1/call-first.key';
const SECOND = '/storage/keys/1/call-second.key';

async function opened(parts: Parts = {}): Promise<World> {
  const w = world({ clicks: [writtenKey(FIRST), writtenKey(SECOND)], ...parts });
  await click(w, 'openRemoteBridge');
  await settled();
  return w;
}

test('B1: an open bridge keeps its key file; the file is deleted once, when its ssh ends by itself', async () => {
  const w = await opened();

  assert.equal(w.children.length, 1, 'no bridge was started');
  assert.equal(w.bridges.isOpen(KEY), true);
  assert.deepEqual(w.forgotten, [], 'B1: the key file was deleted while the ssh that reads it runs');

  w.children[0].end(255);
  await settled();

  assert.deepEqual(w.ended, [KEY], 'the manager was not told the bridge ended');
  assert.deepEqual(w.forgotten, [FIRST], 'B1: the bridge ended and its key file stays');
});

test('B2: Close kills the ssh and deletes nothing; the key file is deleted when the ssh has ended', async () => {
  const w = await opened();

  await click(w, 'closeRemoteBridge');
  await settled();

  assert.equal(w.children[0].killed, 1, 'Close did not kill the ssh');
  assert.equal(w.bridges.isOpen(KEY), false);
  assert.deepEqual(w.forgotten, [], 'B2: Close deleted the key file of an ssh that has not ended');

  w.children[0].end(null);
  await settled();

  assert.deepEqual(w.ended, [], 'B2 stands on this: the manager reports no end for a bridge that was closed');
  assert.deepEqual(w.forgotten, [FIRST], 'B2: the closed bridge ended and its key file stays');
});
