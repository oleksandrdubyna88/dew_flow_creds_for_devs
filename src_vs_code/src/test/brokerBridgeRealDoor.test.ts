import * as assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { CONTEXT, OTHER, emptyWall, keyed, raw, refuses } from './bridgeDoorHarness';
import { share, world } from './brokerWorld';


/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

test('D11: dispose closes every listener', async () => {
  const w = world({ hooks: emptyWall() });
  await share(w);
  const a = await w.server.openBridgeListener(CONTEXT);
  const b = await w.server.openBridgeListener(OTHER);
  assert.equal((await raw(a.port, '/v1/health', keyed(a))).status, 200);
  w.server.dispose();
  assert.ok(await refuses(a.port));
  assert.ok(await refuses(b.port));
});

