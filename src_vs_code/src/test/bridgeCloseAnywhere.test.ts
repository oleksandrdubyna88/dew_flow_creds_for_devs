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

test('held elsewhere, and the lock goes: closed, the restore record is dropped, the board is re-read, closeHere is not used', async () => {
  const r = rig('close-elsewhere-closed', { sleep: () => fsp.rm(r.folder, { recursive: true, force: true }) });
  await hold(r.folder);
  assert.equal(await r.close('acct', 'node-1'), 'closed');
  assert.deepEqual(r.log.removeOptIn, ['acct:node-1']);
  assert.deepEqual(r.log.closeHere, []);
  assert.equal(r.log.polls, 1, 'the tree is re-read at once, so no row waits for the next poll');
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
  const r = rig('close-elsewhere-unread');
  await hold(r.folder);
  const outcome = await closeAnywhereOf({ ...r.deps, board: { io: { ...r.deps.board!.io, readFile: unreadable }, watch: r.deps.board!.watch } })('acct', 'node-1');
  assert.equal(outcome, 'no-answer');
  assert.deepEqual(r.log.removeOptIn, []);
});

test('no entry on this window\'s board yet, but a fresh lock in the owner folder: held elsewhere all the same (asked by the lock\'s id, restore record dropped when it goes)', async () => {
  let asked: unknown;
  const r = rig('close-fresh-no-entry', {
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

test('no entry on the board and the lock cannot be read: no-answer, this window does not close it, no restore record goes, and the board is polled', async () => {
  const unreadable = async (file: string): Promise<string | undefined> => {
    if (file.endsWith(HOLDER_FILE)) {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    }
    return nodeBoardFs().readFile(file);
  };
  const r = rig('close-noentry-unread', {}, false);
  await hold(r.folder);
  const outcome = await closeAnywhereOf({ ...r.deps, board: { io: { ...r.deps.board!.io, readFile: unreadable }, watch: r.deps.board!.watch } })('acct', 'node-1');
  assert.equal(outcome, 'no-answer', 'whether another window holds it is not known: the bridge may well be open');
  assert.deepEqual(r.log.closeHere, [], 'this window must not close what it cannot tell is its own');
  assert.deepEqual(r.log.removeOptIn, [], 'and the restore record of a bridge that may be open stays');
  assert.equal(r.log.polls, 1, 'the board is polled, so the row is drawn from what it says');
  assert.equal(await exists(path.join(r.folder, REQUEST_FILE)), false, 'nobody was asked: there is no holder to ask');
});

/** A lock whose holder went quiet past the TTL, with the process id its beats wrote. */
async function holdQuiet(folder: string): Promise<void> {
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, HOLDER_FILE), JSON.stringify({ id: 'lock-7', at: T0 - 60_000, pid: 4242 }));
}

/** Closes with no entry on the board, where process 4242 runs or not. */
function closeWhere(r: ReturnType<typeof rig>, alive: boolean): Promise<unknown> {
  const board = r.deps.board!;
  return closeAnywhereOf({ ...r.deps, board: { ...board, io: { ...board.io, alive: (pid) => alive && pid === 4242 } } })('acct', 'node-1');
}

test('a quiet lock whose holder\'s process still runs (a frozen window) that does not answer: no-answer, and the restore record stays, because its bridge comes back with it', async () => {
  const r = rig('close-frozen-holder', {}, false);
  await holdQuiet(r.folder);
  assert.equal(await closeWhere(r, true), 'no-answer');
  assert.deepEqual(r.log.closeHere, [], 'this window does not say closed for a bridge another window may still keep up');
  assert.deepEqual(r.log.removeOptIn, []);
});

test('a quiet lock whose holder\'s process is gone (a crashed window) is this window\'s to close', async () => {
  const r = rig('close-dead-holder', {}, false);
  await holdQuiet(r.folder);
  await closeWhere(r, false);
  assert.deepEqual(r.log.closeHere, ['acct:node-1']);
});
