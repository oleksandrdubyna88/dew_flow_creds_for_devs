import assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { BoardWatch, type BoardEntry, nodeBoardFs, ownerFolderOf, readBoard, requestClose } from '../bridgeBoard';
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

test('BB2: window B, which holds nothing, learns the bridge from the board, and its refused try changes nothing', async () => {
  const owners = path.join(ownedDir(scope, 'board-sessions-other-window'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  const b = window(owners);
  const bConn = connections();
  try {
    await a.sessions.open(KEY, connections().connect);
    await until(() => readBoard(io, owners), (entries) => entries.some((entry) => entry.state === 'open'));
    assert.equal(b.sessions.has(KEY), false, 'B holds nothing');
    assert.equal(b.sessions.stateOf(KEY), undefined);
    const watchB = new BoardWatch(io, owners, () => undefined);
    assert.equal(await watchB.poll(), true);
    assert.equal(watchB.entryFor(KEY)?.state, 'open');

    assert.equal(await b.sessions.open(KEY, bConn.connect), 'owned-elsewhere', 'B is refused, as before');
    assert.equal(bConn.made.length, 0);
    assert.deepEqual(keysOf(await readBoard(io, owners)), [`${KEY}=open`], 'and B\'s refused try does not change the board');
  } finally {
    a.sessions.dispose();
    b.sessions.dispose();
  }
});

test('BB2: the board follows the session through lock and unlock (locked, then open again)', async () => {
  const owners = path.join(ownedDir(scope, 'board-sessions-lock'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  try {
    await a.sessions.open(KEY, connections().connect);
    await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    a.sessions.lockAll();
    const locked = await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'locked');
    assert.deepEqual(keysOf(locked), [`${KEY}=${a.sessions.stateOf(KEY)}`], 'the board says what A\'s session says');
    assert.equal(a.sessions.stateOf(KEY), 'locked');
    a.sessions.unlockAll();
    const open = await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    assert.deepEqual(keysOf(open), [`${KEY}=open`]);
  } finally {
    a.sessions.dispose();
  }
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

test('BB3 at the session: a request for another acquisition (a dead holder\'s) does not close the bridge; a later one for its own id does', async (t) => {
  const owners = path.join(ownedDir(scope, 'board-sessions-other-id'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  try {
    const closedByRequest: string[] = [];
    a.sessions.whenClosedByRequest = (key) => void closedByRequest.push(key);
    await a.sessions.open(KEY, connections().connect);
    const [entry] = await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    assert.ok(entry !== undefined);

    assert.equal(await requestClose(io, { folder: entry.folder, id: 'lock-of-a-holder-long-dead' }), true);
    mock.timers.tick(HEARTBEAT_MS);
    // Let the beat run to its end (it reads, then deletes the request): the request file going is the sign it was looked at.
    const left = await until(() => nodeBoardFs().readFile(path.join(entry.folder, 'close-request.json')), (raw) => raw === undefined);
    assert.equal(left, undefined, 'the beat read and deleted the foreign request');
    assert.equal(a.sessions.has(KEY), true, 'but did not obey it');
    assert.deepEqual(closedByRequest, [], 'and dropped no restore record');
    assert.deepEqual(keysOf(await readBoard(io, owners)), [`${KEY}=open`]);

    assert.equal(await requestClose(io, entry), true);
    mock.timers.tick(HEARTBEAT_MS);
    assert.equal(await until(async () => a.sessions.has(KEY), (has) => !has), false, 'the request for its own acquisition closes it');
  } finally {
    a.sessions.dispose();
  }
});

test('BB2: the window\'s own Close takes the bridge off the board, and the bridge can be opened again by the other window', async () => {
  const owners = path.join(ownedDir(scope, 'board-sessions-own-close'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  const b = window(owners);
  try {
    await a.sessions.open(KEY, connections().connect);
    await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    assert.equal(await a.sessions.close(KEY), true);
    assert.deepEqual(await readBoard(io, owners), [], 'the lock was let go with its folder: no state is left to be believed');
    assert.deepEqual(await b.sessions.open(KEY, connections().connect), { remotePath: '/tmp/s-1.sock' });
    const board = await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    assert.deepEqual(keysOf(board), [`${KEY}=open`], 'B now holds it, and the board says so');
  } finally {
    a.sessions.dispose();
    b.sessions.dispose();
  }
});

test('BB2: the holder writes its state again at every beat, so a board file that was lost (a write that failed, a deleted file) comes back', async (t) => {
  const owners = path.join(ownedDir(scope, 'board-sessions-republish'), 'bridge-owners');
  const io = nodeBoardFs();
  const a = window(owners);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  try {
    await a.sessions.open(KEY, connections().connect);
    const [entry] = await until(() => readBoard(io, owners), (entries) => entries[0]?.state === 'open');
    assert.ok(entry !== undefined);
    await io.removeFile(path.join(entry.folder, 'state.json'));
    assert.deepEqual(await readBoard(io, owners), [], 'fixture: without its state file the bridge is not on the board');
    mock.timers.tick(HEARTBEAT_MS);
    assert.deepEqual(keysOf(await until(() => readBoard(io, owners), (entries) => entries.length === 1)), [`${KEY}=open`]);
  } finally {
    a.sessions.dispose();
  }
});
