import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReadinessView, refreshReadinessOf } from '../readinessRefresh';

/**
 * The owner's two windows of 2026-12-31 (#464): one said "Vault locked" while the vaults were open. A repaint waited for the servers with
 * the lock state it had read before, and painted it over a newer one.
 */

interface Shown {
  bar?: boolean;
  rows: Record<string, string>;
}

/** A window with two accounts whose servers answer only when the test lets each run's question go, in any order. */
function world(locked: boolean) {
  const shown: Shown = { rows: {} };
  const answers: (() => void)[] = [];
  const painted: Shown['rows'] = {};
  const view = (askServers: () => Promise<void>): ReadinessView<{ accountId: string }> => ({
    accounts: () => [{ accountId: 'a' }, { accountId: 'b' }],
    isLocked: () => w.locked,
    localFacts: async ({ accountId }) => {
      assert.notEqual(accountId, w.broken, 'the keychain does not answer');
      return { hasLocation: true, hasStoredPin: true, hasSecurityKey: false };
    },
    row: ({ accountId }, readiness) => void (painted[accountId] = readiness.state),
    repaintRows: () => void (shown.rows = { ...painted }), // a row shows what was set only once the tree is painted
    bar: (state) => void (shown.bar = state),
    askServers,
  });
  const w = {
    locked,
    shown,
    /** The account whose keychain read fails from now on. */
    broken: '',
    /** Start a repaint that never gets as far as the servers. */
    failingRepaint: (): Promise<void> => refreshReadinessOf(view(() => assert.fail('the servers were asked'))),
    /** Start a repaint, and wait until it asks the servers. */
    repaint: async (): Promise<{ serversAnswer(): Promise<void> }> => {
      const asked = answers.length;
      const run = refreshReadinessOf(view(() => new Promise<void>((resolve) => answers.push(resolve))));
      while (answers.length === asked) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      return { serversAnswer: () => (answers[asked](), run) };
    },
  };
  return w;
}

const OPEN: Shown = { bar: false, rows: { a: 'ready', b: 'ready' } };
const LOCKED: Shown = { bar: true, rows: { a: 'locked', b: 'locked' } };

for (const [name, before, after] of [
  ['a window that starts locked and is opened by another one says open', true, OPEN],
  ['a window that was open and is locked by another one says locked', false, LOCKED],
] as const) {
  test(`${name}: before any server answers, and also when the older repaint ends last`, async () => {
    const w = world(before);
    const older = await w.repaint();

    w.locked = !before;
    const newer = await w.repaint();
    assert.deepEqual(w.shown, after, 'no server has answered yet');

    await newer.serversAnswer();
    await older.serversAnswer();
    assert.deepEqual(w.shown, after, 'the older repaint ended last');
  });
}

test('a lock is shown on every row also when the keychain fails for one account, and the failure is still told', async () => {
  const w = world(false);
  await w.repaint();

  [w.locked, w.broken] = [true, 'a'];
  await assert.rejects(w.failingRepaint(), /the keychain does not answer/);
  assert.deepEqual(w.shown, LOCKED);
});
