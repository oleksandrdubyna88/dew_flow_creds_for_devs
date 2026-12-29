import * as assert from 'node:assert/strict';
import * as nodePath from 'node:path';
import { after, test } from 'node:test';
import { LeasedQueue } from '../leasedQueue';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { WindowLock, nodeLockFs } from '../windowLock';
import { loadBridgeModules, put } from './bridgeModules';

/**
 * The scope store across windows (S25): the real filesystem, a real directory, and two `LeasedQueue`s over two
 * `WindowLock`s on the one lock directory — two windows of one VS Code, in one process.
 *
 * <p>What the unit tests of `bridgeScope.test.ts` cannot show: that a narrow made in one window is the next read in
 * another, that a write made from an old copy cannot bring back what another window removed, and that two writers
 * racing for one server do not both land.</p>
 */

const M = loadBridgeModules();
const { NO_SCOPE, SCOPE_STALE, SCOPES_DIR, SCOPES_LOCK_DIR, nodeScopeFs, scopeFileName } = M.scope;

const A1 = 'a1';
const S1 = 'server1';

interface Windows {
  readonly dir: string;
  readonly scopesDir: string;
  readonly a: import('../bridgeScope').BridgeScopes;
  readonly b: import('../bridgeScope').BridgeScopes;
  readonly fileOf: (account: string, server: string) => string;
}

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/** Two windows over one storage folder; the folder is owned, so it is removed whatever the scenario did. */
async function twoWindows(scenario: (w: Windows) => Promise<void>): Promise<void> {
  const dir = ownedDir(scope, 'store');
  const scopesDir = nodePath.join(dir, SCOPES_DIR);
  const window = (): import('../bridgeScope').BridgeScopes =>
    new M.scope.BridgeScopes(scopesDir, nodeScopeFs(), new LeasedQueue(new WindowLock(nodePath.join(dir, SCOPES_LOCK_DIR), nodeLockFs())), () => 1_000);
  await scenario({ dir, scopesDir, a: window(), b: window(), fileOf: (account, server) => nodePath.join(scopesDir, scopeFileName(account, server)) });
}

test('S25: a scope narrowed in one window is the next read in another, with no reconnect', async () => {
  await twoWindows(async ({ a, b }) => {
    await put(a, A1, S1, ['e1', 'e2']);
    assert.deepEqual([...b.read(A1, S1).entries].sort(), ['e1', 'e2'], 'positive control: B sees what A wrote');
    await put(a, A1, S1, ['e1']);
    assert.deepEqual([...b.read(A1, S1).entries], ['e1'], 'A narrowed; B\'s next read is the narrowed scope');
    assert.equal(b.read(A1, S1).admits(A1, 'e2'), false);
    assert.notEqual(b.read(A1, S1).revision, NO_SCOPE);
  });
});

test('S25: a write made from an old copy is refused and restores nothing', async () => {
  await twoWindows(async ({ a, b }) => {
    await put(a, A1, S1, ['e1', 'e2']);
    const copy = b.read(A1, S1);
    assert.notEqual(copy.revision, NO_SCOPE, 'B looked at a scope that exists');
    await put(a, A1, S1, ['e1']);
    await assert.rejects(b.set(A1, S1, ['e1', 'e2'], false, copy.revision), { message: SCOPE_STALE });
    assert.deepEqual([...a.read(A1, S1).entries], ['e1'], 'A\'s narrow stands: nothing was restored');
    assert.notEqual(a.read(A1, S1).revision, copy.revision, 'and A\'s revision is not the one B held');
  });
});

test('S25: a window that forgot the scope cannot be undone by a window that still holds a copy', async () => {
  await twoWindows(async ({ a, b }) => {
    await put(a, A1, S1, ['e1']);
    const copy = a.read(A1, S1);
    await b.forget(A1, S1);
    await assert.rejects(a.set(A1, S1, ['e1'], false, copy.revision), { message: SCOPE_STALE }, 'the file is gone; it is NO_SCOPE now');
    assert.equal(a.read(A1, S1).entries.size, 0, 'still forgotten');
    assert.equal(a.read(A1, S1).revision, NO_SCOPE);
  });
});

test('S25: two sets racing for one server from two windows — exactly one lands, the other is stale', async () => {
  await twoWindows(async ({ a, b }) => {
    await put(a, A1, S1, ['e1']);
    const held = a.read(A1, S1).revision;
    const outcomes = await Promise.allSettled([a.set(A1, S1, ['from-a'], false, held), b.set(A1, S1, ['from-b'], false, held)]);
    const landed = outcomes.filter((outcome) => outcome.status === 'fulfilled');
    const refused = outcomes.filter((outcome) => outcome.status === 'rejected');
    assert.equal(landed.length, 1, 'one landed');
    assert.equal(refused.length, 1, 'and one was refused');
    assert.equal((refused[0] as PromiseRejectedResult).reason.message, SCOPE_STALE);
    const winner = (await Promise.all([outcomes[0].status === 'fulfilled' ? 'from-a' : 'from-b']))[0];
    assert.deepEqual([...b.read(A1, S1).entries], [winner], 'the file holds the winner');
    assert.equal(b.read(A1, S1).revision, (landed[0] as PromiseFulfilledResult<string>).value, 'at the winner\'s revision: the loser did not write on top');
  });
});


test('V1: forget, set again, and a copy from before the Close is stale — the revision is never reused', async () => {
  await twoWindows(async ({ a, b }) => {
    await put(a, A1, S1, ['e1', 'e2']);
    const copy = a.read(A1, S1); // A's picker looked at the scope as it was
    await b.forget(A1, S1); // the person closed the bridge in B...
    const reopened = await b.set(A1, S1, ['e1'], false, NO_SCOPE); // ...and opened it again: a new pick, from nothing
    assert.notEqual(reopened, copy.revision, 'the new file does not carry the old copy\'s revision');
    await assert.rejects(a.set(A1, S1, ['e1', 'e2'], false, copy.revision), { message: SCOPE_STALE }, 'A\'s copy from before the Close cannot save over the new pick');
    assert.deepEqual([...b.read(A1, S1).entries], ['e1'], 'the new pick stands');
  });
});
