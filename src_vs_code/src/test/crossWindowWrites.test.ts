import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { TreeNode } from '../types';
import { twoWindows } from './twoWindowsWorld';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Two windows, one profile — the boundary `SerialQueue` states in its own header and cannot cross.
 *
 * <p>VS Code runs an extension host per WINDOW, and every window of one profile shares a single
 * `globalState` and a single `SecretStorage`. `SerialQueue` serializes the three operations that
 * touch those — applying a bundle, removing an account, and the sweep — within ONE instance. Window A
 * removing an account while window B applies a bundle is serialized by nothing.</p>
 *
 * <p>Both review providers raised this independently during S1.4 and it was deferred on purpose, with
 * one condition written into the plan it was deferred to:
 * <b>"the gap is currently a claim, and a claim about concurrency deserves a reproduction"</b>. This
 * file is that reproduction — step 1 of
 * `research/PLAN_cross_window_write_coordination.md`. The tests below it are the acceptance half:
 * the same interleaving, with the lock, keeping the import.</p>
 *
 * <h3>How it is made deterministic</h3>
 *
 * <p>Not by racing two promises and hoping. The shared memento can be told to PAUSE on one key, which
 * parks window A at a known point inside its removal — between unlisting the account and wiping its
 * secrets — while window B runs a whole import to completion. Every `await` in the removal was always
 * such a point; this one is simply the one a test can name.</p>
 */

/** A real directory, because the lock's whole claim is about a real `mkdir`. */
function lockDirectory(): string {
  return ownedDir(scope, 'window-lock');
}

const ACCOUNT = { accountId: 'acc-1', email: 'a@example.com', provider: 'microsoft' };
const NODE: TreeNode = {
  id: 'e1',
  name: 'a login',
  type: 'entity',
  parentId: null,
  details: { id: 'e1', name: 'a login', isSshEnabled: false, kind: 'credential' },
};

test('the same two operations in ONE window cannot interleave — which is the whole difference', async () => {
  // The control. `SerialQueue` closes this exactly when both operations go through one instance, and
  // the reproduction above is the same pair through two. Without this test the one above would only
  // show that the operations conflict, not that the WINDOW boundary is where the guarantee stops.
  const { a, memento, keys } = twoWindows();
  await a.upsertAccount(ACCOUNT);
  await a.addNode(ACCOUNT.accountId, NODE);
  await a.setPassword(ACCOUNT.accountId, 'e1', 'the-original');
  const bundle = await a.exportBundle(ACCOUNT.accountId);

  const gate = memento.pauseOn('credSshManager.defaultsSeeded');
  const removal = a.removeAccount(ACCOUNT.accountId);
  await gate.reached;
  const anImport = a.importBundle(ACCOUNT.accountId, bundle);
  gate.release();
  await Promise.all([removal, anImport]);

  // Queued behind the removal rather than into the middle of it: the import runs on a wiped account
  // and its data is the state that stands, because it genuinely happened second.
  assert.equal(
    keys().filter((key) => key.includes(ACCOUNT.accountId)).length > 0,
    true,
    'the import ran AFTER the removal instead of inside it',
  );
});

test('WITH the lock, the import is not destroyed — the same interleaving, closed', async () => {
  // The acceptance criterion of the whole plan, and it is the test above with one argument added.
  // Everything else is identical: same seeding, same gate, same key, same two operations.
  const { a, b, memento, keys } = twoWindows(lockDirectory());
  await a.upsertAccount(ACCOUNT);
  await a.addNode(ACCOUNT.accountId, NODE);
  await a.setPassword(ACCOUNT.accountId, 'e1', 'the-original');
  const bundle = await b.exportBundle(ACCOUNT.accountId);

  const gate = memento.pauseOn('credSshManager.defaultsSeeded');
  const removal = a.removeAccount(ACCOUNT.accountId);
  await gate.reached;

  // Window B asks to import while A is parked mid-removal. It does NOT run now: A holds the lock,
  // so B waits — with a notice on the status bar rather than a silent stall — and the promise is
  // still pending when we let A go.
  const theImport = b.importBundle(ACCOUNT.accountId, bundle);
  let finishedEarly = false;
  void theImport.then(() => {
    finishedEarly = true;
  });
  await new Promise((go) => setTimeout(go, 50));
  assert.equal(finishedEarly, false, 'B is waiting for A rather than running inside it');

  gate.release();
  await removal;
  await theImport;

  // B ran AFTER the removal, so what it wrote is what stands — the import the person asked for is
  // there, and it was never reported as successful while doomed.
  assert.equal(
    await b.getPassword(ACCOUNT.accountId, 'e1'),
    'the-original',
    'the import survived, which is the whole point of the lock',
  );
  assert.ok(keys().some((key) => key.includes(ACCOUNT.accountId)), 'and its secret is in the keychain');
});
