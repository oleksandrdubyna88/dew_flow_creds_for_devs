import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { type BoardEntry, type BoardFs, HOLDER_FILE, REQUEST_FILE, nodeBoardFs, ownerFolderOf } from '../bridgeBoard';
import { type CloseAnywhereDeps, closeAnywhereOf } from '../bridgeCloseAnywhere';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The person's Close from any window (F-M7-8): this window's own bridge closes here; one another window holds is asked through the board and
 * is believed closed only when that window's lock is let go; its restore record goes only then. The board is the real files of an owned temp
 * folder with an injected clock; every other dependency is a recording fake.
 */

const scope = cleanupScope();
after(() => scope.close());

const T0 = 1_800_000_000_000;

/** What a close of `acct:node-1` needs, with every call recorded. */
function rig(what: string, over: Partial<CloseAnywhereDeps> = {}, held = true) {
  const clock = { t: T0 };
  const io: BoardFs = { ...nodeBoardFs(), now: () => clock.t };
  const owners = path.join(ownedDir(scope, what), 'bridge-owners');
  const folder = ownerFolderOf(owners, 'acct:node-1');
  const entry: BoardEntry = { key: 'acct:node-1', accountId: 'acct', nodeId: 'node-1', state: 'open', id: 'lock-1', folder };
  const log = {
    closeHere: [] as string[],
    removeOptIn: [] as string[],
    polls: 0,
    asked: [] as string[],
  };
  const sleep = async (ms: number): Promise<void> => {
    clock.t += ms;
    await over.sleep?.(ms);
  };
  const deps: CloseAnywhereDeps = {
    flowOn: true,
    holdsHere: () => false,
    closeHere: (accountId, nodeId) => {
      log.closeHere.push(`${accountId}:${nodeId}`);
      return Promise.resolve(false);
    },
    removeOptIn: (accountId, nodeId) => void log.removeOptIn.push(`${accountId}:${nodeId}`),
    board: {
      io,
      watch: {
        folderOf: (key) => ownerFolderOf(owners, key),
        entryFor: (key) => (held && key === entry.key ? entry : undefined),
        poll: () => {
          log.polls += 1;
          return Promise.resolve(false);
        },
      },
    },
    ...over,
    sleep,
  };
  return { deps, log, folder, entry, clock, io, close: closeAnywhereOf(deps) };
}

/** The lock of the entry as its holder leaves it, so the asker has something to wait on. */
async function hold(folder: string, id = 'lock-1', at = T0): Promise<void> {
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id, at }));
}

const exists = (file: string): Promise<boolean> => fsp.stat(file).then(() => true, () => false);

test('a bridge this window holds is closed here: closeHere is used, the answer is closed, and no request goes to the board', async () => {
  const r = rig('close-here', { holdsHere: () => true, closeHere: (a, n) => (r.log.closeHere.push(`${a}:${n}`), Promise.resolve(true)) });
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'closed');
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false, 'nobody else was asked');
  assert.deepEqual(r.log.removeOptIn, [], 'the restore record is this window\'s own Close\'s business, not the board path\'s');
});

test('nothing held anywhere is not-open, and this window\'s Close was asked', async () => {
  const r = rig('close-nothing', {}, false);
  assert.equal(await r.close('acct', 'node-1'), 'not-open');
  assert.deepEqual(r.log.closeHere, ['acct:node-1'], 'the last word is the window\'s own Close, which knows the old road too');
  assert.deepEqual(r.log.removeOptIn, []);
});

test('held elsewhere, and the lock goes: closed, the restore record is dropped, the board is re-read, closeHere is not used', async () => {
  const r = rig('close-elsewhere-closed', { sleep: () => fsp.rm(r.folder, { recursive: true, force: true }) });
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'closed');
  assert.deepEqual(r.log.removeOptIn, ['acct:node-1']);
  assert.deepEqual(r.log.closeHere, []);
  assert.equal(r.log.polls, 1, 'the tree is re-read at once, so no row waits for the next poll');
});

test('held elsewhere, the request is written for the board\'s acquisition id, before anything is waited for', async () => {
  let seen: unknown;
  const r = rig('close-elsewhere-request', {
    sleep: async () => {
      seen = JSON.parse(await fsp.readFile(path.join(r.folder, REQUEST_FILE), 'utf8')) as unknown;
      await fsp.rm(r.folder, { recursive: true, force: true });
    },
  });
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'closed');
  assert.deepEqual(seen, { id: 'lock-1', at: T0 });
});

test('held elsewhere and no answer: no-answer, the restore record is NOT dropped (the bridge is still open), the board is re-read', async () => {
  const r = rig('close-elsewhere-noanswer');
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'no-answer');
  assert.deepEqual(r.log.removeOptIn, [], 'a bridge that stays open keeps its restore record');
  assert.deepEqual(r.log.closeHere, []);
  assert.equal(r.log.polls, 1, 'the row is re-drawn from the board, so a cleared checkbox comes back checked');
  assert.ok(r.clock.t - T0 >= 10_000, 'it waited the whole wait on the fake clock');
  assert.equal(await exists(path.join(r.folder, HOLDER_FILE)), true);
});

test('held elsewhere and the holder\'s lock cannot be read: no-answer, never closed, the restore record stays', async () => {
  const unreadable = async (file: string): Promise<string | undefined> => {
    if (file.endsWith(HOLDER_FILE)) {
      throw new Error('EACCES');
    }
    return nodeBoardFs().readFile(file);
  };
  const r = rig('close-elsewhere-unreadable');
  await hold(r.folder);
  const outcome = await closeAnywhereOf({ ...r.deps, board: { io: { ...r.deps.board!.io, readFile: unreadable }, watch: r.deps.board!.watch } })('acct', 'node-1');
  assert.equal(outcome, 'no-answer');
  assert.deepEqual(r.log.removeOptIn, []);
});

test('with the new flow off (flowOn false) only this window\'s Close is used, even for a bridge the board shows', async () => {
  const r = rig('close-flow-off', { flowOn: false });
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'not-open');
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false, 'no request was written');
  assert.equal(r.log.polls, 0);
});

test('with no board given a Close reaches this window\'s bridges only', async () => {
  const r = rig('close-no-board', { board: undefined });
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'not-open');
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false);
});

test('the key looked up on the board is accountId:nodeId, so another bridge on the board is not asked to close', async () => {
  const r = rig('close-other-key');
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-2'), 'not-open', 'node-2 is not on the board');
  assert.deepEqual(r.log.closeHere, ['acct:node-2']);
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false);
});

test('no entry on this window\'s board yet, but a fresh lock in the owner folder: held elsewhere all the same (asked by the lock\'s id, restore record dropped when it goes)', async () => {
  let asked: unknown;
  const r = rig('close-fresh-lock-no-entry', {
    sleep: async () => {
      asked = JSON.parse(await fsp.readFile(path.join(r.folder, REQUEST_FILE), 'utf8')) as unknown;
      await fsp.rm(r.folder, { recursive: true, force: true });
    },
  }, false);
  await hold(r.folder, 'lock-7');
  assert.equal(await r.close('acct', 'node-1'), 'closed');
  assert.deepEqual(asked, { id: 'lock-7', at: T0 });
  assert.deepEqual(r.log.closeHere, [], 'this window did not close what another window holds');
  assert.deepEqual(r.log.removeOptIn, ['acct:node-1']);
});

test('no entry and a stale lock (its holder is dead): nobody holds it, so this window\'s own Close answers', async () => {
  const r = rig('close-stale-lock-no-entry', {}, false);
  await hold(r.folder, 'lock-7', T0 - 60_000);
  assert.equal(await r.close('acct', 'node-1'), 'not-open');
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false);
});

test('no entry on the board and the lock cannot be read: no-answer, this window does not close it, no restore record goes, and the board is polled', async () => {
  const unreadable = async (file: string): Promise<string | undefined> => {
    if (file.endsWith(HOLDER_FILE)) {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    }
    return nodeBoardFs().readFile(file);
  };
  const r = rig('close-no-entry-unreadable-lock', {}, false);
  await hold(r.folder);
  const outcome = await closeAnywhereOf({ ...r.deps, board: { io: { ...r.deps.board!.io, readFile: unreadable }, watch: r.deps.board!.watch } })('acct', 'node-1');
  assert.equal(outcome, 'no-answer', 'whether another window holds it is not known: the bridge may well be open');
  assert.deepEqual(r.log.closeHere, [], 'this window must not close what it cannot tell is its own');
  assert.deepEqual(r.log.removeOptIn, [], 'and the restore record of a bridge that may be open stays');
  assert.equal(r.log.polls, 1, 'the board is polled, so the row is drawn from what it says');
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false, 'nobody was asked: there is no holder to ask');
});

test('no entry and a folder that is there with no holder.json (a take between its mkdir and its write): unknown, so this window closes nothing and no restore record goes', async () => {
  const r = rig('close-no-entry-no-holder-file', {}, false);
  await fsp.mkdir(r.folder, { recursive: true });
  assert.equal(await r.close('acct', 'node-1'), 'no-answer');
  assert.deepEqual(r.log.closeHere, [], 'closeScoped would drop the restore record of a bridge another window is taking');
  assert.deepEqual(r.log.removeOptIn, []);
  assert.equal(r.log.polls, 1);
});

test('no entry and an empty or broken holder.json: unknown, so this window closes nothing', async () => {
  for (const [i, text] of ['', 'not json', '{}'].entries()) {
    const r = rig(`close-no-entry-broken-holder-${i}`, {}, false);
    await fsp.mkdir(r.folder, { recursive: true });
    await fsp.writeFile(path.join(r.folder, HOLDER_FILE), text);
    assert.equal(await r.close('acct', 'node-1'), 'no-answer', JSON.stringify(text));
    assert.deepEqual(r.log.closeHere, [], JSON.stringify(text));
  }
});

test("no entry and no owner folder at all: nobody holds it, so this window's own Close answers", async () => {
  const r = rig('close-no-entry-no-folder', {}, false);
  assert.equal(await r.close('acct', 'node-1'), 'not-open');
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
});

/** The same deps, with a board whose filesystem answers `alive` as given. */
function withAlive(deps: CloseAnywhereDeps, alive: (pid: number) => boolean): CloseAnywhereDeps {
  const board = deps.board!;
  return { ...deps, board: { ...board, io: { ...board.io, alive } } };
}

/** A lock its holder left quiet past the TTL, with the holder's process id (written with every beat since the F-M7-8 follow-up). */
async function holdQuiet(folder: string, pid: number): Promise<void> {
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-7', at: T0 - 60_000, pid }));
}

test('F (the F-M7-8 follow-up): no entry and a stale lock whose holder process still runs (a frozen window): it is asked like a live holder, and its restore record goes only when it lets go', async () => {
  let asked: unknown;
  const r = rig('close-frozen-holder', {
    // The frozen window thaws, beats, reads the request and lets its lock go.
    sleep: async () => {
      asked = JSON.parse(await fsp.readFile(path.join(r.folder, REQUEST_FILE), 'utf8')) as unknown;
      await fsp.rm(r.folder, { recursive: true, force: true });
    },
  }, false);
  const close = closeAnywhereOf(withAlive(r.deps, (pid) => pid === 4242));
  await holdQuiet(r.folder, 4242);
  assert.equal(await close('acct', 'node-1'), 'closed');
  assert.deepEqual(asked, { id: 'lock-7', at: T0 }, 'the request names the frozen acquisition');
  assert.deepEqual(r.log.closeHere, [], 'this window did not answer "closed" for a bridge another window may still keep up');
  assert.deepEqual(r.log.removeOptIn, ['acct:node-1']);
});

test('F: a frozen holder that does not thaw in the wait: no-answer, and the restore record stays', async () => {
  const r = rig('close-frozen-no-thaw', {}, false);
  await holdQuiet(r.folder, 4242);
  assert.equal(await closeAnywhereOf(withAlive(r.deps, () => true))('acct', 'node-1'), 'no-answer');
  assert.deepEqual(r.log.removeOptIn, []);
  assert.deepEqual(r.log.closeHere, []);
});

test('F: a stale lock whose holder process is gone (a crashed window) is still this window\'s to close, as before', async () => {
  const r = rig('close-dead-holder', {}, false);
  await holdQuiet(r.folder, 4242);
  assert.equal(await closeAnywhereOf(withAlive(r.deps, () => false))('acct', 'node-1'), 'not-open');
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false);
});
