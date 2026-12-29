import * as assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { CONTEXT } from './bridgeDoorHarness';
import { world } from './brokerWorld';








/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());








test('R4: a broker with no scope wall cannot open a bridge, and binds nothing', async () => {
  const w = world({});
  try {
    await assert.rejects(() => w.server.openBridgeListener(CONTEXT), { message: 'A Remote Bridge cannot open without its scope wall.' });
    assert.equal(w.outputChannels, 0, 'the broker was not even started for it: no port, no journal, no output channel');
  } finally {
    w.server.dispose();
  }
});
