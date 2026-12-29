import assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { type BoardEntry, nodeBoardFs, ownerFolderOf, readBoard, requestClose } from '../bridgeBoard';
import type { BridgeConnection, SessionState } from '../bridgeSession';
import { BridgeSessions, windowOwnership } from '../bridgeSessions';
import { HEARTBEAT_MS } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * F-M7-8 (`research/PLAN_bridge_every_window.md`), BB2: two windows are two `BridgeSessions` over ONE owners folder, each with the real
 * `windowOwnership` (the real lock and the real board files). The window that holds a bridge puts its state where the other one reads it, and
 * the other one can ask it to close, which it does at its next heartbeat. The heartbeat's `setInterval` is the one clock driven by hand here
 * (`mock.timers`); the files, the lock and the board are real.
 */

const scope = cleanupScope();
after(() => scope.close());

const KEY = 'acct:srv';

function connections() {
  const made: { stopped: boolean }[] = [];
  const connect = async (): Promise<BridgeConnection> => {
    let end: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      end = resolve;
    });
    const record = { stopped: false };
    made.push(record);
    return {
      remotePath: `/tmp/s-${made.length}.sock`,
      exited,
      stop: () => {
        record.stopped = true;
        end();
      },
      publish: () => Promise.resolve({ ok: true }),
    };
  };
  return { made, connect };
}

/** A window: its sessions, the states it was told of, and the board as it reads it. */
function window(owners: string) {
  const states: SessionState[] = [];
  const sessions = new BridgeSessions({ takeOwnership: windowOwnership(owners), unlocked: () => true, onState: (_key, state) => states.push(state) });
  return { sessions, states };
}

/** Re-reads `read` until `done` holds or `ms` pass (real files settle on real time); the last value comes back either way. */
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 3_000): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    value = await read();
  }
  return value;
}

const keysOf = (entries: readonly BoardEntry[]): string[] => entries.map((entry) => `${entry.key}=${entry.state}`);

test('BB2: a bridge window A opens is on the board in state open, with its account, node and lock folder (F-M7-8, the regression)', async () => {
  const owners = path.join(ownedDir(scope, 'board-sessions-open'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  try {
    assert.deepEqual(await readBoard(io, owners), [], 'fixture: nothing is held yet');
    assert.deepEqual(await a.sessions.open(KEY, connections().connect), { remotePath: '/tmp/s-1.sock' });
    assert.equal(a.sessions.stateOf(KEY), 'open', 'window A\'s own session is open');

    const board = await until(() => readBoard(io, owners), (entries) => entries.some((entry) => entry.state === 'open'));
    assert.deepEqual(keysOf(board), [`${KEY}=open`], 'the board shows the bridge in the state A\'s session has');
    assert.deepEqual(
      board.map((entry) => [entry.accountId, entry.nodeId, entry.folder]),
      [['acct', 'srv', ownerFolderOf(owners, KEY)]],
    );
  } finally {
    a.sessions.dispose();
  }
  assert.deepEqual(await until(() => readBoard(io, owners), (entries) => entries.length === 0), [], 'the window going lets its bridge off the board');
});

test('BB2: a close request window B writes is obeyed by window A at its next heartbeat: A closes, the board is empty (a close request ends the bridge)', async (t) => {
  const owners = path.join(ownedDir(scope, 'board-sessions-close'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  const aConn = connections();
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  try {
    const closedByRequest: string[] = [];
    a.sessions.whenClosedByRequest = (key) => void closedByRequest.push(key);
    await a.sessions.open(KEY, aConn.connect);
    const [entry] = await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    assert.ok(entry !== undefined, 'fixture: A\'s bridge is on the board');
    assert.equal(a.sessions.has(KEY), true);

    // Window B asks (what `closeElsewhere` does first), and A has not beaten yet: the bridge is still up.
    assert.equal(await requestClose(io, entry), true);
    assert.equal(a.sessions.has(KEY), true, 'nothing closes before A\'s heartbeat');

    mock.timers.tick(HEARTBEAT_MS);
    const closed = await until(async () => a.sessions.has(KEY), (has) => !has);
    assert.equal(closed, false, 'A\'s heartbeat read the request and closed the session');
    assert.equal(aConn.made[0]?.stopped, true, 'and ended its connection');
    assert.deepEqual(await until(() => readBoard(io, owners), (entries) => entries.length === 0), [], 'the board is empty after it');
    assert.ok(a.states.includes('closed'), 'the window was told the session closed (the tree repaints)');
    // Waited for, not read at once: the record goes after `close()` has finished, and that includes the release that removes the
    // folder, so the board can read empty a moment before it.
    assert.deepEqual(
      await until(() => Promise.resolve([...closedByRequest]), (keys) => keys.length > 0),
      [KEY],
      'the holder dropped its restore record: the bridge does not come back after a reboot',
    );
  } finally {
    a.sessions.dispose();
  }
});
