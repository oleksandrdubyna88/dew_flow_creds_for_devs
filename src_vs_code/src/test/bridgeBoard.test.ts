import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import {
  BoardWatch,
  type BoardFs,
  CLOSE_WAIT_MS,
  HOLDER_FILE,
  REQUEST_FILE,
  REQUEST_TTL_MS,
  STATE_FILE,
  closeElsewhere,
  lockState,
  nodeBoardFs,
  ownerFolderOf,
  readBoard,
  requestClose,
  takeCloseRequest,
  writeState,
} from '../bridgeBoard';
import type { SessionState } from '../bridgeSession';
import { entityKey } from '../entityFlags';
import { LOCK_TTL_MS } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The bridge board (F-M7-8, `research/PLAN_bridge_every_window.md`): what every window reads to see the bridges another window holds, and how it
 * asks that window to close one. BB1 (what the board believes), BB3 (the close request), BB3b (a new holder beside an old state), BB3c (a close
 * is believed only when the lock says so). The filesystem is the real one in an owned temp folder; only the clock is injected, so a "16
 * seconds old" holder is made by arithmetic and no test waits.
 */

const scope = cleanupScope();
after(() => scope.close());

/** A fixed instant: the board reads the clock only through `io.now()`, so nothing here depends on today. */
const T0 = 1_800_000_000_000;

interface Rig {
  readonly owners: string;
  readonly io: BoardFs;
  readonly clock: { t: number };
}

/** A fresh owners folder (made by the leftovers helper, removed by the scope) and a board over the real fs with a clock of its own. */
function rig(what: string, over: Partial<BoardFs> = {}): Rig {
  const clock = { t: T0 };
  const io: BoardFs = { ...nodeBoardFs(), now: () => clock.t, ...over };
  return { owners: path.join(ownedDir(scope, what), 'bridge-owners'), io, clock };
}

/** Takes the lock the way `WindowLock` leaves it: the folder, and `holder.json` = `{ id, at }`. Returns the folder. */
async function hold(r: Rig, key: string, id: string, at: number = r.clock.t): Promise<string> {
  const folder = ownerFolderOf(r.owners, key);
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id, at }));
  return folder;
}

/** A held bridge as the holding window publishes it. */
async function publish(r: Rig, accountId: string, nodeId: string, id: string, state: SessionState = 'open'): Promise<string> {
  const folder = await hold(r, entityKey(accountId, nodeId), id);
  await writeState(r.io, folder, { id, accountId, nodeId, state });
  return folder;
}

const exists = (file: string): Promise<boolean> => fsp.stat(file).then(() => true, () => false);

test('BB1: a written state reads back as an entry whose key is accountId:nodeId', async () => {
  const r = rig('board-readback');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1', 'open');
  assert.deepEqual(await readBoard(r.io, r.owners), [{ key: 'acct:node-1', accountId: 'acct', nodeId: 'node-1', state: 'open', id: 'lock-1', folder }]);
  assert.equal(folder, ownerFolderOf(r.owners, 'acct:node-1'), 'the entry sits in the folder the lock of that key is taken in');
});

test('BB1: an account id that itself contains a colon still reads back with its own account and node ids', async () => {
  const r = rig('board-colon');
  await publish(r, 'corp:tenant:42', 'node-9', 'lock-1');
  const [entry, ...rest] = await readBoard(r.io, r.owners);
  assert.equal(rest.length, 0);
  assert.equal(entry?.key, 'corp:tenant:42:node-9');
  assert.equal(entry?.accountId, 'corp:tenant:42');
  assert.equal(entry?.nodeId, 'node-9');
});

test('BB1: every live state is on the board, and `closed` is not (the release removes the folder, a stale `closed` is no bridge)', async () => {
  const r = rig('board-states');
  for (const state of ['connecting', 'open', 'waiting', 'locked'] as const) {
    await publish(r, 'acct', `n-${state}`, `lock-${state}`, state);
  }
  await publish(r, 'acct', 'n-closed', 'lock-closed', 'closed');
  const board = await readBoard(r.io, r.owners);
  assert.deepEqual(
    board.map((entry) => [entry.nodeId, entry.state]),
    [['n-connecting', 'connecting'], ['n-locked', 'locked'], ['n-open', 'open'], ['n-waiting', 'waiting']],
    'sorted by key; the closed state is left out',
  );
});

test('BB1: writing a state leaves no draft behind and replaces the earlier state of the same holder', async () => {
  const r = rig('board-atomic');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1', 'connecting');
  await writeState(r.io, folder, { id: 'lock-1', accountId: 'acct', nodeId: 'node-1', state: 'open' });
  assert.deepEqual((await fsp.readdir(folder)).sort(), [HOLDER_FILE, STATE_FILE], 'no .draft file stays');
  assert.equal((await readBoard(r.io, r.owners))[0]?.state, 'open');
});

test('BB1: a holder.json older than LOCK_TTL_MS hides the entry (the holder is dead), and one younger shows it', async () => {
  const r = rig('board-stale');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  assert.equal((await readBoard(r.io, r.owners)).length, 1, 'fixture: it is an entry while fresh');

  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-1', at: r.clock.t - (LOCK_TTL_MS - 1) }));
  assert.equal((await readBoard(r.io, r.owners)).length, 1, 'one millisecond inside the TTL still counts');

  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-1', at: r.clock.t - LOCK_TTL_MS }));
  assert.deepEqual(await readBoard(r.io, r.owners), [], 'at the TTL the holder is dead');

  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-1', at: r.clock.t - 16_000 }));
  assert.deepEqual(await readBoard(r.io, r.owners), [], '16 s without a beat hides it');
});

test('BB1: the clock moving on hides an entry nobody beats for, with no file touched', async () => {
  const r = rig('board-clock');
  await publish(r, 'acct', 'node-1', 'lock-1');
  assert.equal((await readBoard(r.io, r.owners)).length, 1);
  r.clock.t += LOCK_TTL_MS + 1;
  assert.deepEqual(await readBoard(r.io, r.owners), []);
});

test('BB1: an empty, broken or incomplete state.json is no entry, never a throw', async () => {
  const r = rig('board-broken-state');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  const state = path.join(folder, STATE_FILE);
  const good = await fsp.readFile(state, 'utf8');
  assert.equal((await readBoard(r.io, r.owners)).length, 1, 'fixture: the state is believed before it is broken');

  const broken: Record<string, string> = {
    empty: '',
    'not json': '{"id": "lock-1", "acc',
    'a number': '42',
    'null': 'null',
    'an array': '[]',
    'no state field': JSON.stringify({ id: 'lock-1', accountId: 'acct', nodeId: 'node-1' }),
    'a state that is not a state': JSON.stringify({ id: 'lock-1', accountId: 'acct', nodeId: 'node-1', state: 'running' }),
    'no account id': JSON.stringify({ id: 'lock-1', nodeId: 'node-1', state: 'open' }),
    'a numeric node id': JSON.stringify({ id: 'lock-1', accountId: 'acct', nodeId: 7, state: 'open' }),
  };
  for (const [why, text] of Object.entries(broken)) {
    await fsp.writeFile(state, text);
    assert.deepEqual(await readBoard(r.io, r.owners), [], `${why}: no entry`);
  }
  await fsp.rm(state);
  assert.deepEqual(await readBoard(r.io, r.owners), [], 'a folder with a holder and no state at all: no entry');
  await fsp.writeFile(state, good);
  assert.equal((await readBoard(r.io, r.owners)).length, 1, 'and the restored state is believed again');
});

test('BB1: an empty or broken holder.json is no holder, so no entry', async () => {
  const r = rig('board-broken-holder');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  const holder = path.join(folder, HOLDER_FILE);
  for (const text of ['', 'not json', '{}', JSON.stringify({ id: 'lock-1' }), JSON.stringify({ id: 'lock-1', at: 'now' })]) {
    await fsp.writeFile(holder, text);
    assert.deepEqual(await readBoard(r.io, r.owners), [], `holder ${JSON.stringify(text)}: no entry`);
  }
});

test('BB3b: a state.json of another lock acquisition than holder.json is no entry (a new holder beside the old holder\'s leftover state)', async () => {
  const r = rig('board-new-holder');
  const folder = await publish(r, 'acct', 'node-1', 'lock-old', 'open');
  assert.equal((await readBoard(r.io, r.owners)).length, 1, 'fixture: the old holder\'s state is an entry while it holds');

  // The old holder crashed, its lock was broken, a new window took the lock and has not published yet.
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-new', at: r.clock.t }));
  assert.deepEqual(await readBoard(r.io, r.owners), [], 'the old state does not speak for the new holder');

  await writeState(r.io, folder, { id: 'lock-new', accountId: 'acct', nodeId: 'node-1', state: 'connecting' });
  const [entry] = await readBoard(r.io, r.owners);
  assert.equal(entry?.id, 'lock-new');
  assert.equal(entry?.state, 'connecting', 'once the new holder publishes, its state is the entry');
});

test('BB1: a state.json whose key does not hash to its folder is no entry (the folder is the lock, and the lock is the truth)', async () => {
  const r = rig('board-wrong-folder');
  const folder = await hold(r, 'acct:node-1', 'lock-1');
  // The state names another bridge than the one this folder is the lock of.
  await writeState(r.io, folder, { id: 'lock-1', accountId: 'acct', nodeId: 'node-OTHER', state: 'open' });
  assert.deepEqual(await readBoard(r.io, r.owners), []);

  await writeState(r.io, folder, { id: 'lock-1', accountId: 'acct', nodeId: 'node-1', state: 'open' });
  assert.equal((await readBoard(r.io, r.owners)).length, 1, 'the same state with the right key is an entry');
});

test('BB1: readBoard of a missing owners folder is []', async () => {
  const r = rig('board-missing');
  assert.deepEqual(await readBoard(r.io, r.owners), []);
});

test('BB1: readBoard never throws: a failing list is [], and a folder that cannot be read is left out while its neighbour is kept', async () => {
  const r = rig('board-unreadable');
  await publish(r, 'acct', 'node-1', 'lock-1');
  // A stray FILE in the owners folder: reading `<file>/holder.json` fails with ENOTDIR, which nodeBoardFs rejects on.
  await fsp.writeFile(path.join(r.owners, 'stray'), 'x');
  assert.deepEqual((await readBoard(r.io, r.owners)).map((entry) => entry.key), ['acct:node-1']);

  const failing = rig('board-list-fails', { list: () => Promise.reject(new Error('EACCES')) });
  assert.deepEqual(await readBoard(failing.io, failing.owners), []);
});

test('BB1: nodeBoardFs answers undefined ONLY for a missing file, and rejects on any other error (the fake must not be looser)', async () => {
  const r = rig('board-nodefs');
  const io = nodeBoardFs();
  assert.equal(await io.readFile(path.join(r.owners, 'nothing.json')), undefined);
  assert.deepEqual(await io.list(path.join(r.owners, 'no-such-dir')), []);
  const dir = ownedDir(scope, 'board-nodefs-dir');
  await assert.rejects(io.readFile(dir), 'a directory is not "no file"');
  await assert.doesNotReject(io.removeFile(path.join(dir, 'gone.json')), 'removing a missing file is no error');
});

test('BB1: two bridges are listed in key order', async () => {
  const r = rig('board-order');
  await publish(r, 'b', 'n', 'lock-b');
  await publish(r, 'a', 'n', 'lock-a');
  assert.deepEqual((await readBoard(r.io, r.owners)).map((entry) => entry.key), ['a:n', 'b:n']);
});

/** A held bridge with a request written for it by "another window". */
async function requested(what: string, requestId?: string): Promise<{ r: Rig; folder: string; request: string }> {
  const r = rig(what);
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  const [entry] = await readBoard(r.io, r.owners);
  assert.ok(entry !== undefined, 'fixture: the bridge is on the board');
  assert.equal(await requestClose(r.io, { folder: entry.folder, id: requestId ?? entry.id }), true);
  const request = path.join(folder, REQUEST_FILE);
  assert.equal(await exists(request), true, 'fixture: the request is written');
  return { r, folder, request };
}

test('BB3: a fresh close request with the holder\'s id is taken: true, and the file is gone', async () => {
  const { r, folder, request } = await requested('board-take');
  r.clock.t += REQUEST_TTL_MS - 1;
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), true);
  assert.equal(await exists(request), false);
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), false, 'it is taken once');
});

test('BB3: a request older than REQUEST_TTL_MS is ignored (false) and deleted', async () => {
  const { r, folder, request } = await requested('board-stale-request');
  r.clock.t += REQUEST_TTL_MS;
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), false);
  assert.equal(await exists(request), false, 'whoever reads a stale request deletes it');
});

test('BB3: a request for another acquisition id is ignored (false) and deleted, so a later bridge is not closed by it', async () => {
  const { r, folder, request } = await requested('board-other-id', 'lock-of-a-dead-holder');
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), false);
  assert.equal(await exists(request), false);
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-of-a-dead-holder'), false, 'and it is gone for its own id too');
});

test('BB3: no request is false; an empty or broken request is false and deleted', async () => {
  const r = rig('board-none');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), false, 'none');
  const request = path.join(folder, REQUEST_FILE);
  for (const text of ['', 'not json', '[]', JSON.stringify({ id: 'lock-1' }), JSON.stringify({ id: 'lock-1', at: 'now' })]) {
    await fsp.writeFile(request, text);
    assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), false, `request ${JSON.stringify(text)}`);
    assert.equal(await exists(request), false);
  }
});

test('BB3: a request whose file cannot be deleted is still taken: the close it was for is not lost', async () => {
  const { r, folder } = await requested('board-take-undeletable');
  const stuck: BoardFs = { ...r.io, removeFile: () => Promise.reject(new Error('EBUSY: a scanner holds the file')) };
  assert.equal(await takeCloseRequest(stuck, folder, 'lock-1'), true);
});

test('BB3: requestClose answers false when the owner folder is gone (the lock was let go), and writes nothing', async () => {
  const r = rig('board-request-gone');
  const folder = ownerFolderOf(r.owners, 'acct:node-1');
  assert.equal(await requestClose(r.io, { folder, id: 'lock-1' }), false);
  assert.equal(await exists(folder), false);
});

/** A `closeElsewhere` rig: a held bridge, and a `sleep` that moves the fake clock (no test waits 10 real seconds). */
async function asking(what: string, over: Partial<BoardFs> = {}): Promise<{ r: Rig; folder: string; holder: string; slept: number[]; sleep: (ms: number) => Promise<void>; entry: { folder: string; id: string } }> {
  const r = rig(what, over);
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  const slept: number[] = [];
  const sleep = async (ms: number): Promise<void> => {
    slept.push(ms);
    r.clock.t += ms;
  };
  return { r, folder, holder: path.join(folder, HOLDER_FILE), slept, sleep, entry: { folder, id: 'lock-1' } };
}

test('BB3c: closeElsewhere writes the request, and answers closed when the holder lets go of the lock (holder.json gone)', async () => {
  const a = await asking('board-close-gone');
  let sawRequest = false;
  const sleep = async (ms: number): Promise<void> => {
    sawRequest = await exists(path.join(a.folder, REQUEST_FILE));
    await a.sleep(ms);
    await fsp.rm(a.folder, { recursive: true, force: true }); // the holder's release removes the whole folder
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'closed');
  assert.equal(sawRequest, true, 'the holder had a request to find while it was asked');
});

test('BB3c: a lock another acquisition took meanwhile (a reloaded window restored the bridge) is NOT a close: that holder is asked too, and the close is believed when it lets go', async () => {
  const a = await asking('board-close-taken');
  let asked: unknown;
  let round = 0;
  const sleep = async (ms: number): Promise<void> => {
    await a.sleep(ms);
    round += 1;
    if (round === 1) {
      await fsp.writeFile(a.holder, JSON.stringify({ id: 'lock-2', at: a.r.clock.t })); // the window reloaded and took the lock again
    } else if (round === 3) {
      asked = JSON.parse(await fsp.readFile(path.join(a.folder, REQUEST_FILE), 'utf8')) as unknown;
      await fsp.rm(a.folder, { recursive: true, force: true });
    }
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'closed');
  assert.ok(round >= 3, 'it kept waiting while another acquisition held the lock');
  assert.deepEqual(asked, { id: 'lock-2', at: T0 }, 'the new holder was asked to close, by its own id, and the request carries the date of the first one (the start of the wait)');
});

test('BB3c: a lock another acquisition took and holds to the deadline is no-answer, never closed', async () => {
  const a = await asking('board-close-taken-held');
  const sleep = async (ms: number): Promise<void> => {
    await a.sleep(ms);
    await fsp.writeFile(a.holder, JSON.stringify({ id: 'lock-2', at: a.r.clock.t })); // beaten again at every look
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'no-answer');
});

test('BB3c: a holder.json of another acquisition that has itself gone stale is released: closed', async () => {
  const a = await asking('board-close-other-stale');
  await fsp.writeFile(a.holder, JSON.stringify({ id: 'lock-0', at: a.r.clock.t - LOCK_TTL_MS }));
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'closed');
});

test('BB3c: a lock already let go before the first look is closed without sleeping', async () => {
  const a = await asking('board-close-already');
  await fsp.rm(a.folder, { recursive: true, force: true }); // the release removes the whole folder
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'closed');
  assert.deepEqual(a.slept, []);
});

test('BB3c: a lock still held to the deadline is no-answer, after waiting the whole wait (fake clock), never closed', async () => {
  const a = await asking('board-close-held');
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer');
  assert.ok(a.slept.length > 1, 'it looked more than once');
  assert.equal(a.r.clock.t - T0, a.slept.reduce((sum, ms) => sum + ms, 0));
  assert.ok(a.r.clock.t - T0 >= 10_000, 'it waited the whole CLOSE_WAIT_MS of the fake clock before giving up');
  assert.equal(await exists(a.holder), true, 'and the lock is untouched');
});

test('BB3c: the wait is the one asked for', async () => {
  const a = await asking('board-close-wait');
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep, 1_000), 'no-answer');
  assert.ok(a.r.clock.t - T0 >= 1_000 && a.r.clock.t - T0 < 10_000);
});

test('BB3c: a state.json that goes missing while the lock is still held is not a close', async () => {
  const a = await asking('board-close-state-gone');
  const sleep = async (ms: number): Promise<void> => {
    await a.sleep(ms);
    await fsp.rm(path.join(a.folder, STATE_FILE), { force: true });
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'no-answer');
});

test('BB3c: a holder.json that cannot be read during the whole wait is no-answer, never closed', async () => {
  const unreadable = async (file: string): Promise<string | undefined> => {
    if (file.endsWith(HOLDER_FILE)) {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    }
    return nodeBoardFs().readFile(file);
  };
  const a = await asking('board-close-unreadable', { readFile: unreadable });
  assert.equal((await lockState(a.r.io, a.folder, 'lock-1')).kind, 'unknown');
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer');
});

test('BB3c: a holder.json that is broken (empty, not JSON) during the whole wait is no-answer, never closed', async () => {
  for (const text of ['', 'not json', '{}']) {
    const a = await asking('board-close-broken');
    await fsp.writeFile(a.holder, text);
    assert.equal((await lockState(a.r.io, a.folder, 'lock-1')).kind, 'unknown', JSON.stringify(text));
    assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer', JSON.stringify(text));
  }
});

test('BB3c: an unreadable holder.json that later turns out released is closed (unknown is a wait, not a verdict)', async () => {
  const a = await asking('board-close-unknown-then-gone');
  await fsp.writeFile(a.holder, 'half-written');
  const sleep = async (ms: number): Promise<void> => {
    await a.sleep(ms);
    await fsp.rm(a.folder, { recursive: true, force: true });
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'closed');
});

test('BB3c: an owner folder with no holder.json (a take between its mkdir and its write) is no-answer for the whole wait, never closed', async () => {
  const a = await asking('board-close-folder-no-holder');
  await fsp.rm(a.holder);
  assert.equal(await exists(a.folder), true, 'fixture: the folder is there, holder.json is not');
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer');
  assert.ok(a.r.clock.t - T0 >= CLOSE_WAIT_MS, 'it waited the whole wait');
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-1'), { kind: 'unknown' });
});

test('BB3c: a folder with no holder.json that the holder\'s release then removes is closed (the folder going is the release)', async () => {
  const a = await asking('board-close-nohold-then-gone');
  await fsp.rm(a.holder);
  const sleep = async (ms: number): Promise<void> => {
    await a.sleep(ms);
    await fsp.rm(a.folder, { recursive: true, force: true });
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'closed');
});

test('BB3c: a folder whose existence cannot be told (exists throws) is unknown, never released', async () => {
  const a = await asking('board-close-exists-throws', { exists: () => Promise.reject(new Error('EACCES: permission denied')) });
  await fsp.rm(a.holder);
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-1'), { kind: 'unknown' });
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer');
});

test('BB1: nodeBoardFs.exists says true for a file and a folder, false only for a missing path, and rejects on any other error', async () => {
  const r = rig('board-nodefs-exists');
  const io = nodeBoardFs();
  const dir = ownedDir(scope, 'board-nodefs-exists-dir');
  const file = path.join(dir, 'there.json');
  await fsp.writeFile(file, 'x');
  assert.equal(await io.exists(dir), true);
  assert.equal(await io.exists(file), true);
  assert.equal(await io.exists(path.join(r.owners, 'nothing')), false);
  await assert.rejects(io.exists(path.join(file, 'below-a-file')), 'ENOTDIR is not "absent"');
});

test('BB3: the request lives exactly as long as the asker waits (REQUEST_TTL_MS is CLOSE_WAIT_MS)', () => {
  assert.equal(REQUEST_TTL_MS, CLOSE_WAIT_MS);
});

test('BB3: closeElsewhere dates its request at the start of its wait, so a holder reading it at the asker\'s deadline does not obey it', async () => {
  const a = await asking('board-req-dated-at-start');
  let dated: unknown;
  const sleep = async (ms: number): Promise<void> => {
    if (dated === undefined) {
      dated = JSON.parse(await fsp.readFile(path.join(a.folder, REQUEST_FILE), 'utf8')) as unknown;
    }
    await a.sleep(ms);
  };
  assert.equal(await closeElsewhere(a.r.io, a.entry, sleep), 'no-answer');
  assert.deepEqual(dated, { id: 'lock-1', at: T0 }, 'the date is the start of the wait');
  assert.ok(a.r.clock.t - T0 >= CLOSE_WAIT_MS, 'fixture: the asker has reached its deadline and said no-answer');

  // The request file is still there: nobody took it. The holder's beat at the asker's deadline must not act on it.
  assert.equal(await exists(path.join(a.folder, REQUEST_FILE)), true, 'fixture: the request is on the board');
  assert.equal(await takeCloseRequest(a.r.io, a.folder, 'lock-1'), false, 'a holder never closes after the asker told the person "still open"');
  assert.equal(await exists(path.join(a.folder, REQUEST_FILE)), false, 'and the stale request is deleted');
});

test('BB3: a request a holder reads one millisecond before the asker\'s deadline is still obeyed (the boundary is the asker\'s wait, no earlier)', async () => {
  const a = await asking('board-request-before-deadline');
  assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer');
  a.r.clock.t = T0 + CLOSE_WAIT_MS - 1;
  assert.equal(await takeCloseRequest(a.r.io, a.folder, 'lock-1'), true);
});

test('BB3: a request the asker dated at the start of its wait is not made younger by being written later (requestClose takes the date it is given)', async () => {
  const r = rig('board-request-given-date');
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  r.clock.t = T0 + 9_000;
  assert.equal(await requestClose(r.io, { folder, id: 'lock-1' }, T0), true);
  assert.deepEqual(JSON.parse(await fsp.readFile(path.join(folder, REQUEST_FILE), 'utf8')) as unknown, { id: 'lock-1', at: T0 });
  r.clock.t = T0 + CLOSE_WAIT_MS;
  assert.equal(await takeCloseRequest(r.io, folder, 'lock-1'), false, 'dated T0, it is expired at T0 + CLOSE_WAIT_MS');
  assert.equal(await requestClose(r.io, { folder, id: 'lock-1' }), true);
  assert.equal((JSON.parse(await fsp.readFile(path.join(folder, REQUEST_FILE), 'utf8')) as { at: number }).at, r.clock.t, 'with no date given it is dated now');
});

test('BB3c: lockState says held, taken (another live acquisition), released or unknown', async () => {
  const a = await asking('board-lockstate');
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-1'), { kind: 'held' });
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-2'), { kind: 'taken', id: 'lock-1' }, 'another acquisition holds it now');
  await fsp.writeFile(a.holder, JSON.stringify({ id: 'lock-1', at: a.r.clock.t - 60_000 }));
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-1'), { kind: 'held' }, 'the asked acquisition, even stale, is held: a frozen window may wake and still obey');
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-2'), { kind: 'released' }, 'another acquisition that is stale holds nothing');
  await fsp.rm(a.holder);
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-1'), { kind: 'unknown' }, 'no holder file in a folder that is there: a take between its mkdir and its write, not a release');
  await fsp.rm(a.folder, { recursive: true, force: true });
  assert.deepEqual(await lockState(a.r.io, a.folder, 'lock-1'), { kind: 'released' }, 'the folder is gone too');
});

test('BoardWatch: poll() calls onChange only when the set of key|state|id changed', async () => {
  const r = rig('board-watch');
  let changes = 0;
  const watch = new BoardWatch(r.io, r.owners, () => (changes += 1));
  assert.equal(await watch.poll(), false, 'an empty board is the starting set: no change');
  assert.equal(changes, 0);

  const folder = await publish(r, 'acct', 'node-1', 'lock-1', 'connecting');
  assert.equal(await watch.poll(), true, 'a bridge appeared');
  assert.equal(changes, 1);
  assert.deepEqual(watch.all().map((entry) => entry.key), ['acct:node-1']);
  assert.equal(watch.entryFor('acct:node-1')?.state, 'connecting');
  assert.equal(watch.entryFor('acct:other'), undefined);

  assert.equal(await watch.poll(), false, 'the same set is no change');
  assert.equal(changes, 1);

  r.clock.t += 3_000;
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-1', at: r.clock.t })); // a beat changes nothing the tree shows
  assert.equal(await watch.poll(), false, 'a heartbeat alone is no change');

  await writeState(r.io, folder, { id: 'lock-1', accountId: 'acct', nodeId: 'node-1', state: 'open' });
  assert.equal(await watch.poll(), true, 'the state changed');
  assert.equal(changes, 2);
  assert.equal(watch.entryFor('acct:node-1')?.state, 'open');

  await publish(r, 'acct', 'node-2', 'lock-2');
  assert.equal(await watch.poll(), true, 'a second bridge');
  assert.equal(changes, 3);

  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-1b', at: r.clock.t }));
  await writeState(r.io, folder, { id: 'lock-1b', accountId: 'acct', nodeId: 'node-1', state: 'open' });
  assert.equal(await watch.poll(), true, 'the same state under a new acquisition id is a change');
  assert.equal(changes, 4);

  await fsp.rm(folder, { recursive: true });
  assert.equal(await watch.poll(), true, 'a bridge went');
  assert.equal(changes, 5);
  assert.deepEqual(watch.all().map((entry) => entry.key), ['acct:node-2']);
});

test('BoardWatch: start() reads once at once, and dispose() stops its timer', async () => {
  const r = rig('board-watch-start');
  await publish(r, 'acct', 'node-1', 'lock-1');
  const seen: number[] = [];
  const watch = new BoardWatch(r.io, r.owners, () => seen.push(watch.all().length));
  watch.start();
  try {
    const deadline = Date.now() + 5_000;
    while (seen.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(seen, [1], 'the first read ran at start, without waiting a poll period');
  } finally {
    watch.dispose();
  }
});

test('BoardWatch: a slow read that ends after a newer one does not put back what the newer one saw gone', async () => {
  let gate: (() => void) | undefined;
  let armed = false;
  const slowState = async (file: string): Promise<string | undefined> => {
    const text = await nodeBoardFs().readFile(file);
    if (armed && file.endsWith(STATE_FILE)) {
      armed = false;
      await new Promise<void>((resolve) => {
        gate = resolve;
      });
    }
    return text;
  };
  const r = rig('board-watch-order', { readFile: slowState });
  const folder = await publish(r, 'acct', 'node-1', 'lock-1');
  let changes = 0;
  const watch = new BoardWatch(r.io, r.owners, () => (changes += 1));
  assert.equal(await watch.poll(), true);
  assert.equal(watch.all().length, 1, 'fixture: the bridge is on the board');

  armed = true;
  const older = watch.poll(); // reads the bridge, and waits before it answers
  while (gate === undefined) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  await fsp.rm(folder, { recursive: true });
  assert.equal(await watch.poll(), true, 'the newer read saw the bridge go');
  gate();
  assert.equal(await older, false, 'the older read is dropped');
  assert.deepEqual(watch.all(), [], 'and the bridge that went is not put back');
  assert.equal(changes, 2);
});
