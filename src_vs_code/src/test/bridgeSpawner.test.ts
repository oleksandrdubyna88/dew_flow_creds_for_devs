import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { BridgeChild, ChildSpawn, bridgeProcessOf, bridgeSpawner } from '../bridgeSpawner';
import { BridgeProcess, BridgeSpawner, SshBridgeManager } from '../sshBridgeManager';

/**
 * The real spawner of a bridge (N16): `exited` always settles, and every `'error'` of the child is reported. A bridge's key file is
 * deleted when `exited` settles, and the row of a bridge leaves the tree when it does, so a start that fails must settle it too.
 */

const scope = cleanupScope();
after(() => scope.close());

type Report = (error: Error) => void;

/**
 * The two functions under test, typed as they are AFTER the fix. On the moved text (step 1) neither knows a reporter; a function
 * that takes less is still one of these, so this file compiles there too and its tests fail by their assertions.
 */
const processOf: (child: BridgeChild, report: Report) => BridgeProcess = bridgeProcessOf;
const spawnerOf: (parts: { report: Report; spawn?: ChildSpawn }) => BridgeSpawner = bridgeSpawner;

/** A child the test drives: an `EventEmitter` with a `pid` (absent when it never started). */
class FakeChild extends EventEmitter implements BridgeChild {
  kills = 0;
  constructor(readonly pid?: number) {
    super();
  }
  kill(): boolean {
    this.kills += 1;
    return true;
  }
}


const quiet: Report = () => undefined;
const PENDING = 'pending';

/** What `exited` settled with, or `pending` when it has not settled after every ready callback ran. */
async function stateOf(exited: Promise<number | null>): Promise<number | null | typeof PENDING> {
  const turns = async (): Promise<typeof PENDING> => {
    for (let turn = 0; turn < 5; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    return PENDING;
  };
  return Promise.race([exited, turns()]);
}


test('P4: the error of a STARTED child settles nothing, and its later exit settles exited with its code', async () => {
  const child = new FakeChild(4321);
  const bridge = processOf(child, quiet);

  assert.doesNotThrow(() => child.emit('error', new Error('kill EPERM')), 'P4: the error event of a started child has no listener');
  assert.doesNotThrow(() => child.emit('error', new Error('kill EPERM')), 'P4: a second error event has no listener');
  assert.equal(await stateOf(bridge.exited), PENDING, 'P4: the error of a started child settled exited, and its ssh may still run');

  child.emit('exit', 0, null);
  assert.equal(await stateOf(bridge.exited), 0);
});

test('P6: a REAL program that does not exist ends its bridge: exited settles with null, the row goes, and the cause is reported', { timeout: 20_000 }, async () => {
  const missing = path.join(ownedDir(scope, 'nossh'), 'no-such-ssh');
  const ended: [string, number | null][] = [];
  const reported: Error[] = [];
  const manager = new SshBridgeManager(spawnerOf({ report: (error) => void reported.push(error) }), (key, code) => void ended.push([key, code]));

  const bridge = manager.start('a1:e1', '/tmp/s.sock', missing, ['-N', '-i', '/storage/keys/1/call-real.key'], { ...process.env });

  assert.ok(bridge !== undefined, 'P6: the manager of a live window started nothing');
  assert.equal(await bridge.process.exited, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.isOpen('a1:e1'), false, 'P6: the row of a bridge whose ssh never started is still open');
  assert.deepEqual(ended, [['a1:e1', null]]);
  assert.equal(reported.length, 1, 'P6: the cause of the failed start was not reported once');
  assert.match(reported[0].message, /ENOENT/);
  assert.doesNotMatch(reported[0].message, /call-real\.key/, 'P6: the text of a real spawn error names the key file');
});
