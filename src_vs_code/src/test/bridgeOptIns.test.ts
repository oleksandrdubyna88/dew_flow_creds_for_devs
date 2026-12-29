import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BridgeOptIns, OPT_INS_FILE } from '../bridgeOptIns';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Change 11.1, the 72-hour slice, S2 (D8): the bridges opened and not Closed, kept across a reboot, and their restore. */

const scope = cleanupScope();
after(() => scope.close());

test('D8: an opened bridge is kept once, owner-only; a Close takes it off; a file that does not parse is an empty list', () => {
  const dir = ownedDir(scope, 'optins');
  const optIns = new BridgeOptIns(dir);
  optIns.add({ accountId: 'a', serverId: 's1' });
  optIns.add({ accountId: 'a', serverId: 's1' });
  optIns.add({ accountId: 'a', serverId: 's2' });
  assert.deepEqual(optIns.list(), [{ accountId: 'a', serverId: 's1' }, { accountId: 'a', serverId: 's2' }]);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dir, OPT_INS_FILE)).mode & 0o777, 0o600);
  }
  optIns.remove({ accountId: 'a', serverId: 's1' });
  assert.deepEqual(optIns.list(), [{ accountId: 'a', serverId: 's2' }]);
  fs.writeFileSync(path.join(dir, OPT_INS_FILE), '{not json');
  assert.deepEqual(optIns.list(), []);
});
