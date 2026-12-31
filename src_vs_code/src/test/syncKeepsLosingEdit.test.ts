import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Revision } from '../revisionHistory';
import { isLockedSecret, readSecret, unlockSecret } from '../secretEnvelope';
import type { StorageManager } from '../storageManager';
import { ProfileSnapshot, emptySnapshot } from '../syncMerge';
import { TreeNode } from '../types';
import { ACCOUNT, PIN, clickVscode, locked, memoryStorage, sinks, stored } from './pinWorld';
import { KEY, Parts, World, envelope, manager, world } from './syncWorld';

/**
 * #574: the edit that loses to a protection decision is kept WHICHEVER computer syncs first.
 *
 * <p>When a decision beats a later clock, the kept node carries the merge of both vectors, so the computer
 * whose edit lost sees an ordinary newer write and cannot know that anything raced. Only the computer that
 * merges can keep that edit. Over the real merge, the real cycle and the real `StorageManager`; the other
 * computer is the remote side.</p>
 */

const ID = 'x';
const NAME = 'orest payoneer';

interface Side {
  readonly value: string;
  readonly v: Record<string, number>;
  readonly updatedAt: number;
  readonly pinEpoch?: number;
  readonly name?: string;
}

function snapshot(side: Side): ProfileSnapshot {
  const name = side.name ?? NAME;
  const details = { id: ID, name, kind: 'credential', isSshEnabled: false, ...(isLockedSecret(stored(side.value)) ? { pinProtected: true } : {}) };
  const { v, updatedAt, pinEpoch } = side;
  const node = { id: ID, name, type: 'entity', parentId: null, updatedAt, v, details, ...(pinEpoch === undefined ? {} : { pinEpoch }) } as unknown as TreeNode;
  return { ...emptySnapshot(), nodes: [node], passwords: { [ID]: side.value } };
}

interface Computer {
  readonly storage: StorageManager;
  readonly w: World;
  /** One cycle against a vault that holds `remote`. */
  sync(remote: ProfileSnapshot): Promise<void>;
  kept(): Promise<Revision[]>;
  /** The notices about the entry, in the order they were said. */
  notices(): string[];
}

async function computer(holds: ProfileSnapshot): Promise<Computer> {
  const storage = memoryStorage(clickVscode([], sinks()));
  await storage.upsertAccount({ accountId: ACCOUNT, email: 'me@corp.com', provider: 'google' });
  await storage.applySnapshot(ACCOUNT, holds);
  const w = world();
  return {
    storage,
    w,
    sync: async (remote): Promise<void> => {
      const parts: Parts = { raw: envelope(), key: KEY, remoteNodes: remote.nodes, remoteExtra: { passwords: remote.passwords } };
      const cycle = manager(w, parts, storage as never);
      try {
        await cycle.syncNow();
      } finally {
        cycle.dispose();
      }
    },
    kept: () => storage.getHistory(ACCOUNT, ID),
    notices: () => w.warnings.filter((said) => said.startsWith(`"${NAME}"`)),
  };
}

const PROTECTED = async (): Promise<ProfileSnapshot> => snapshot({ value: await locked('the card'), v: { A: 2, B: 1 }, updatedAt: 100, pinEpoch: 1 });
const PLAIN_EDIT = snapshot({ value: 'typed on B', v: { A: 1, B: 2 }, updatedAt: 200, name: 'renamed on B' });

/** What a kept value opens to under the entry's PIN; it must be sealed. */
async function opened(value: unknown): Promise<string> {
  const read = readSecret(stored(String(value)));
  assert.equal(read.kind, 'locked', 'the kept value is sealed');
  return read.kind === 'locked' ? unlockSecret(read.envelope, ACCOUNT, PIN) : '';
}

test('a Protect that beats a later plain edit keeps that edit on the computer that merges, once, on every road after it', async () => {
  const a = await computer(await PROTECTED());

  await a.sync(PLAIN_EDIT);

  const [kept, ...more] = await a.kept();
  assert.equal(kept?.secrets.password, 'typed on B', 'the edit that lost is the newest previous version');
  assert.equal(kept.name, 'renamed on B');
  assert.equal(more.length, 0);
  assert.equal(a.notices().length, 1);
  assert.match(a.notices()[0], /^"orest payoneer" stays protected with its own PIN: another machine changed it .* newest previous version on this machine/);

  await a.sync(PLAIN_EDIT); // the push failed, or an older copy came back
  assert.equal((await a.kept()).length, 1, 'the same loss is not kept twice');
  assert.equal(a.notices().length, 1, 'nor said twice');

  // B itself, or a third computer that had already taken B's edit.
  const c = await computer(PLAIN_EDIT);
  await c.sync(await a.storage.getSnapshot(ACCOUNT));
  assert.equal(await opened(await c.storage.getPassword(ACCOUNT, ID)), 'the card', 'it takes the protected entry');
  assert.deepEqual([await c.kept(), c.notices()], [[], []], 'the edit is kept where the merge was made, and nowhere twice');
});

test('a plain edit kept under a Protect is sealed at once when this window holds the PIN', async () => {
  const a = await computer(await PROTECTED());
  // After `world()` a plain require answers the instance the cycle captured (`loadEachWithVscode`).
  const { grantPin, pinEpoch } = require('../pinSession') as typeof import('../pinSession');
  grantPin(ACCOUNT, ID, PIN, pinEpoch());

  await a.sync(PLAIN_EDIT);
  const until = Date.now() + 5000;
  while (a.w.background.length === 0 && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await a.w.background[0];

  assert.equal(await opened((await a.kept())[0]?.secrets.password), 'typed on B');
});

test('a Remove PIN that beats a later edit under the PIN keeps that edit sealed on the computer that merges', async () => {
  const theirs = await locked('typed under the PIN on B');
  const a = await computer(snapshot({ value: 'the card', v: { A: 2, B: 1 }, updatedAt: 100, pinEpoch: 2 }));

  await a.sync(snapshot({ value: theirs, v: { A: 1, B: 2 }, updatedAt: 200, pinEpoch: 1 }));

  assert.equal(await a.storage.getPassword(ACCOUNT, ID), 'the card', 'the PIN stays off');
  assert.equal(await opened((await a.kept())[0]?.secrets.password), 'typed under the PIN on B');
  assert.match(a.notices().join('|'), /^"orest payoneer" stays without its own PIN: [^|]* still sealed under that PIN[^|]*$/);
});

test('an apply that fails and is repeated keeps the losing edit once, and evicts no more than one older version', async () => {
  const a = await computer(await PROTECTED());
  const older = (at: number): Revision => ({ at, name: `version ${at}`, details: { id: ID, name: NAME, kind: 'credential', isSshEnabled: false }, secrets: { password: stored(`old ${at}`) } });
  for (const at of [1, 2, 3]) {
    await a.storage.recordRevision(ACCOUNT, ID, older(at));
  }
  const apply = a.storage.applySnapshot.bind(a.storage);
  a.storage.applySnapshot = (): Promise<void> => Promise.reject(new Error('the keychain refused'));
  await a.sync(PLAIN_EDIT);
  await a.sync(PLAIN_EDIT);
  a.storage.applySnapshot = apply;
  await a.sync(PLAIN_EDIT);

  assert.deepEqual((await a.kept()).map((one) => one.secrets.password), ['typed on B', 'old 3', 'old 2']);
  assert.equal(a.notices().length, 1, 'said when the merge is applied');
});

test('where the losing computer still sees the race, it alone keeps its copy — nothing is kept twice', async () => {
  const mine = snapshot({ value: await locked('mine'), v: { A: 2, B: 1 }, updatedAt: 300, pinEpoch: 1 });
  const losers = [snapshot({ value: await locked('theirs'), v: { A: 1, B: 2 }, updatedAt: 200, pinEpoch: 1 }), PLAIN_EDIT];
  for (const theirs of losers) {
    const winner = await computer(mine);
    await winner.sync(theirs);
    assert.deepEqual([await winner.kept(), winner.notices()], [[], []], 'the clock agreed with the outcome, so the vectors stay apart');

    const loser = await computer(theirs);
    await loser.sync(await winner.storage.getSnapshot(ACCOUNT));
    assert.equal((await loser.kept())[0]?.secrets.password, theirs.passwords[ID]);
    assert.equal(loser.notices().length, 1);
  }
});

test('a sync that applies a change keeps the previous versions of an entry that stays, and drops those of one that is gone', async () => {
  const a = await computer(snapshot({ value: 'first', v: { A: 1 }, updatedAt: 100 }));
  const version: Revision = { at: 1, name: NAME, details: { id: ID, name: NAME, kind: 'credential', isSshEnabled: false }, secrets: { password: stored('older') } };
  await a.storage.recordRevision(ACCOUNT, ID, version);

  await a.sync(snapshot({ value: 'changed on B', v: { A: 1, B: 1 }, updatedAt: 200 }));
  assert.equal(await a.storage.getPassword(ACCOUNT, ID), 'changed on B');
  assert.equal((await a.kept())[0]?.secrets.password, 'older');

  await a.storage.applySnapshot(ACCOUNT, emptySnapshot());
  assert.deepEqual(await a.kept(), []);
});
