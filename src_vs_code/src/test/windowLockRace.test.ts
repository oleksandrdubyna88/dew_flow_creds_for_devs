import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { BROKE_IN_WAIT_MS, BridgeSessions, windowOwnership } from '../bridgeSessions';
import { nodeBoardFs, ownerFolderOf } from '../bridgeBoard';
import { HEARTBEAT_MS, LOCK_TTL_MS, type LockFs, WindowLock, nodeLockFs } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * F-M7-7 (`todo/PLAN_bridge_m7_findings.md`, L): two windows that start together after a reboot both restored one bridge. The old lock
 * folder of the bridge is there and stale; both windows judge it so; one breaks it and claims; the other then runs the rename it had
 * already decided, which moves whatever stands at the name NOW — the first window's live claim. On real files, because the defect is what
 * a rename moves, and the fake filesystem of `windowLock.test.ts` does not move a folder's files.
 */

const scope = cleanupScope();
after(() => scope.close());

/** A stale lock, as a window killed before a reboot leaves it. */
async function staleLock(dir: string): Promise<void> {
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'holder.json'), JSON.stringify({ id: 'before-the-reboot', at: Date.now() - LOCK_TTL_MS * 4 }));
}

/** The real filesystem, with the stale break's rename held until `go` is called: the moment between B's decision and B's rename. */
function heldAtBreak(io: LockFs): { readonly io: LockFs; readonly reached: Promise<void>; go(): void } {
  let go: () => void = () => undefined;
  let reach: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  let first = true;
  return {
    io: {
      ...io,
      rename: async (from, to) => {
        if (first && path.basename(to).includes('.stale-')) {
          first = false;
          reach();
          await gate;
        }
        return io.rename(from, to);
      },
    },
    reached,
    go: () => go(),
  };
}

/** Linux's rename replaces an empty folder; this one refuses any existing target, as Windows does (P1), so the place road runs here too. */
function placingFs(): LockFs {
  const io = nodeLockFs();
  return {
    ...io,
    placeDir: async (staged, dir) => {
      if (await fsp.stat(dir).then(() => true, () => false)) {
        throw Object.assign(new Error(`EEXIST: ${dir}`), { code: 'EEXIST' });
      }
      await fsp.rename(staged, dir);
    },
  };
}

for (const [road, base] of [['mkdir', nodeLockFs], ['place', placingFs]] as const) {
  test(`L (${road}): a window that judged a stale lock does not move the claim another window made since; exactly one holds`, async () => {
    const dir = path.join(ownedDir(scope, `race-${road}`), 'bridge-owners', 'lock');
    await staleLock(dir);
    const b = heldAtBreak(base());
    const bTake = new WindowLock(dir, b.io, () => 'B').take();
    await b.reached;

    const aHeld = await new WindowLock(dir, base(), () => 'A').take();
    assert.notEqual(aHeld, undefined, 'fixture: A broke the stale lock and claimed while B waited between its decision and its rename');
    b.go();
    const bHeld = await bTake;

    assert.equal(bHeld, undefined, 'B took nothing: what it moved was A\'s live claim, not the lock it judged stale');
    assert.equal(await new WindowLock(dir, base(), () => 'X').holds(aHeld!), true, 'A\'s claim stands at the name, its holder intact');
    const left = (await fsp.readdir(path.dirname(dir))).filter((name) => name !== 'lock');
    assert.deepEqual(left, [], 'no folder is left aside');
  });
}

test('L: a fresh lock is still refused, and a stale one is still broken, on the place road', async () => {
  const dir = path.join(ownedDir(scope, 'place-basic'), 'bridge-owners', 'lock');
  const first = await new WindowLock(dir, placingFs(), () => 'A').take();
  assert.notEqual(first, undefined);
  assert.equal(first?.broke, undefined, 'a claim on a free name did not break in');
  assert.equal(await new WindowLock(dir, placingFs(), () => 'B').take(), undefined);
  await fsp.rm(dir, { recursive: true });
  await staleLock(dir);
  const broke = await new WindowLock(dir, placingFs(), () => 'C').take();
  assert.equal(broke?.broke, true, 'a claim after a stale break says so');
  assert.deepEqual((await fsp.readdir(path.dirname(dir))).sort(), ['lock'], 'no staged claim or stale folder is left');
});

test('L: a holder write that lands in another window\'s folder (the mkdir road) leaves one holder, and the replaced one does not hold', async () => {
  const dir = path.join(ownedDir(scope, 'moved-write'), 'bridge-owners', 'lock');
  // The mkdir road on every platform: on Windows `nodeLockFs` builds a claim aside and renames it into place, which this case is not.
  const { placeDir: _onWindows, ...io } = nodeLockFs();
  let swapped = false;
  const moving: LockFs = {
    ...io,
    // Between A's mkdir and A's write, C breaks A's folder as stale (it judged it with no holder) and claims the name.
    writeFile: async (file, text) => {
      if (!swapped) {
        swapped = true;
        await fsp.rename(dir, `${dir}.stale-x`);
        await fsp.rm(`${dir}.stale-x`, { recursive: true });
        await fsp.mkdir(dir);
        await fsp.writeFile(path.join(dir, 'holder.json'), JSON.stringify({ id: 'C', at: Date.now() }));
      }
      return io.writeFile(file, text);
    },
  };
  const a = await new WindowLock(dir, moving, () => 'A').take();
  const reader = new WindowLock(dir, io, () => 'X');
  assert.equal(await reader.holds({ id: 'C' }), false, 'C, the window that broke in, does not hold: its wait finds that out before it serves');
  assert.equal(a !== undefined && (await reader.holds(a)), true, 'and the one holder at the name is A');
});

test('L, three windows: a holder that broke in waits a beat before it serves, and serves nothing when the lock is not its own by then', async () => {
  const owners = path.join(ownedDir(scope, 'three-windows'), 'bridge-owners');
  const key = 'acct:srv';
  const folder = ownerFolderOf(owners, key);
  await staleLock(folder);
  const waited: number[] = [];
  // During C's wait, the window whose claim C moved aside is put back at the name (the breaker's put-back), with its own holder.
  const putBack = async (ms: number): Promise<void> => {
    waited.push(ms);
    await fsp.writeFile(path.join(folder, 'holder.json'), JSON.stringify({ id: 'A', at: Date.now() }));
  };
  const own = await windowOwnership(owners, nodeLockFs(), nodeBoardFs(), { wait: putBack })(key);
  assert.deepEqual(waited, [BROKE_IN_WAIT_MS], 'C broke in, so it waited one beat and a second');
  assert.equal(own, undefined, 'and the lock was not its own after the wait: C serves nothing');
  assert.equal(JSON.parse(await fsp.readFile(path.join(folder, 'holder.json'), 'utf8')).id, 'A', 'C did not release A\'s lock');

  await fsp.rm(folder, { recursive: true });
  const fresh = await windowOwnership(owners, nodeLockFs(), nodeBoardFs(), { wait: putBack })(key);
  assert.notEqual(fresh, undefined, 'a claim on a free name serves at once');
  assert.deepEqual(waited, [BROKE_IN_WAIT_MS], 'with no wait');
  await fresh?.release();
});

test('L (review): a holder whose beat finds its lock broken (a frozen host, or three windows) closes its bridge at once, and keeps the restore record', async (t) => {
  const owners = path.join(ownedDir(scope, 'lost-lock'), 'bridge-owners');
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  const closedByRequest: string[] = [];
  const a = new BridgeSessions({ takeOwnership: windowOwnership(owners), unlocked: () => true, onState: () => undefined });
  a.whenClosedByRequest = (key: string) => void closedByRequest.push(key);
  try {
    let stopped = false;
    await a.open('acct:srv', () => Promise.resolve({ remotePath: '/tmp/s.sock', exited: new Promise<void>(() => undefined), stop: () => void (stopped = true), publish: () => Promise.resolve({ ok: true }) }));
    // Another window broke the lock and claimed: its holder now stands at the name.
    await fsp.writeFile(path.join(ownerFolderOf(owners, 'acct:srv'), 'holder.json'), JSON.stringify({ id: 'C', at: Date.now() }));
    mock.timers.tick(HEARTBEAT_MS);
    const deadline = Date.now() + 3_000;
    while (a.has('acct:srv') && Date.now() < deadline) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(a.has('acct:srv'), false, 'the beat found the lock not its own and closed the bridge');
    assert.equal(stopped, true, 'its connection ended');
    assert.deepEqual(closedByRequest, [], 'the restore record is not dropped');
    assert.equal(JSON.parse(await fsp.readFile(path.join(ownerFolderOf(owners, 'acct:srv'), 'holder.json'), 'utf8')).id, 'C', 'and C\'s lock stands');
  } finally {
    a.dispose();
  }
});

test('L (review): a claim on a free name while another window\'s break is in progress (a fresh .stale- folder beside it) waits a beat; an old one does not', async () => {
  const dir = path.join(ownedDir(scope, 'breaking-beside'), 'lock');
  await fsp.mkdir(path.dirname(dir), { recursive: true });
  await fsp.mkdir(`${dir}.stale-${Date.now()}-other`);
  const during = await new WindowLock(dir, nodeLockFs(), () => 'C').take();
  assert.equal(during?.broke, true, 'a third window\'s claim waits like one that broke in');
  await fsp.rm(dir, { recursive: true });
  await fsp.rm(`${path.dirname(dir)}`, { recursive: true });
  await fsp.mkdir(path.dirname(dir), { recursive: true });
  await fsp.mkdir(`${dir}.stale-${Date.now() - LOCK_TTL_MS * 2}-old`);
  const later = await new WindowLock(dir, nodeLockFs(), () => 'D').take();
  assert.notEqual(later, undefined);
  assert.equal(later?.broke, undefined, 'an old .stale- folder is no break in progress');
});
