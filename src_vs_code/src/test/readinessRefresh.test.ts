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
      if (accountId === w.stuck) {
        await new Promise(() => undefined);
      }
      return { hasLocation: true, hasStoredPin: true, hasSecurityKey: false };
    },
    row: ({ accountId }, readiness) => void (painted[accountId] = readiness.state),
    dropLocked: ({ accountId }) => void (painted[accountId] === 'locked' && delete painted[accountId]),
    repaintRows: () => void (shown.rows = { ...painted }), // a row shows what was set only once the tree is painted
    bar: (state) => void (shown.bar = state),
    askServers,
  });
  const w = {
    locked,
    shown,
    /** The account whose keychain read fails, and the one whose read never ends, from now on. */
    broken: '',
    stuck: '',
    /** Start a repaint and do not wait for anything. */
    start: (askServers = async (): Promise<void> => undefined): Promise<void> => refreshReadinessOf(view(askServers)),
    /** Start a repaint, and wait until only the servers are left to answer. */
    repaint: async (): Promise<{ serversAnswer(): Promise<void> }> => {
      const asked = answers.length;
      const run = w.start(() => new Promise<void>((resolve) => answers.push(resolve)));
      await new Promise((resolve) => setImmediate(resolve)); // what this computer knows is read by now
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

test('a keychain that fails for one account: the others are painted, the servers are still asked, and the failure is told', async () => {
  const w = world(true);
  await w.start();

  [w.locked, w.broken] = [false, 'a'];
  let asked = false;
  await assert.rejects(w.start(async () => void (asked = true)), /the keychain does not answer/);
  assert.deepEqual([w.shown, asked], [{ bar: false, rows: { b: 'ready' } }, true]);
});

test('a keychain that never answers for one account: the others are painted, the servers are asked, and a lock is on every row at once', async () => {
  const w = world(true);
  await w.start();

  [w.locked, w.stuck] = [false, 'a'];
  let asked = false;
  void w.start(async () => void (asked = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([w.shown, asked], [{ bar: false, rows: { b: 'ready' } }, true]);

  w.locked = true;
  void w.start();
  assert.deepEqual(w.shown, LOCKED);
});
