import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import {
  type BoardFs,
  HOLDER_FILE,
  REQUEST_FILE,
  closeElsewhere,
  lockState,
  nodeBoardFs,
  ownerFolderOf,
  readBoard,
  writeState,
} from '../bridgeBoard';
import type { SessionState } from '../bridgeSession';
import { entityKey } from '../entityFlags';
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

test('BB3c: a holder.json that is broken (empty, not JSON) during the whole wait is no-answer, never closed', async () => {
  for (const text of ['', 'not json', '{}']) {
    const a = await asking('board-close-broken');
    await fsp.writeFile(a.holder, text);
    assert.equal((await lockState(a.r.io, a.folder, 'lock-1')).kind, 'unknown', JSON.stringify(text));
    assert.equal(await closeElsewhere(a.r.io, a.entry, a.sleep), 'no-answer', JSON.stringify(text));
  }
});
