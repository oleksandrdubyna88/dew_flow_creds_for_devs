import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { nodesKey } from '../stateKeys';
import type { StorageManager } from '../storageManager';
import { ProfileSnapshot, emptySnapshot } from '../syncMerge';
import { TreeNode } from '../types';
import { ACCOUNT, locked, stored } from './pinWorld';
import { KEY, World, envelope, manager, node, world } from './syncWorld';
import { twoWindows } from './twoWindowsWorld';

/**
 * #578: what is saved while a sync runs stays saved. Over the real cycle, merge and `StorageManager`s: two windows of one profile
 * with the real lock between them; the other computer is the remote side.
 */

const scope = cleanupScope();
after(() => scope.close());

const entry = (id: string, v: Record<string, number> = { A: 1 }): TreeNode => ({ ...node(id, id), updatedAt: 100, v }) as TreeNode;
/** What the other computer brings in each of these cycles, so that there is something to apply. */
const THEIRS: ProfileSnapshot = { ...emptySnapshot(), nodes: [entry('theirs', { B: 1 })], passwords: { theirs: 'from the other computer' } };
const MINE: ProfileSnapshot = { ...emptySnapshot(), nodes: [entry('mine'), entry('unwanted')], passwords: { mine: 'old', unwanted: 'pw' } };

interface Computer {
  readonly a: StorageManager;
  readonly b: StorageManager;
  readonly w: World;
  readonly memento: ReturnType<typeof twoWindows>['memento'];
  keys(): string[];
  /** One manual cycle of window `a`; `during[i]` runs when its i-th snapshot was taken. */
  sync(remote: ProfileSnapshot, during?: readonly (() => Promise<unknown>)[]): Promise<void>;
  /** What the last push held. */
  pushed(): ProfileSnapshot;
}

async function computer(holds: ProfileSnapshot = MINE): Promise<Computer> {
  const { a, b, memento, keys } = twoWindows<StorageManager>(ownedDir(scope, 'mid-cycle-lock'));
  await a.upsertAccount({ accountId: ACCOUNT, email: 'me@corp.com', provider: 'google' });
  await a.applySnapshot(ACCOUNT, holds);
  const w = world();
  const snapshot = a.getSnapshot.bind(a);
  return {
    a,
    b,
    w,
    memento,
    keys,
    sync: async (remote, during = []): Promise<void> => {
      const left = [...during];
      a.getSnapshot = async (id): Promise<ProfileSnapshot> => {
        const taken = await snapshot(id);
        await left.shift()?.();
        return taken;
      };
      const cycle = manager(w, { raw: envelope(), key: KEY, remoteNodes: remote.nodes, remoteExtra: { passwords: remote.passwords } }, a as never);
      try {
        await cycle.syncNow();
      } finally {
        cycle.dispose();
        a.getSnapshot = snapshot;
      }
    },
    pushed: () => JSON.parse(w.writes.at(-1) ?? '{}') as ProfileSnapshot,
  };
}

const ids = (held: ProfileSnapshot): string[] => held.nodes.map((one) => one.id).sort();

test('a value, an entry and a deletion saved after the snapshot survive a cycle that applies a change, and are pushed', async () => {
  const c = await computer();

  await c.sync(THEIRS, [
    async (): Promise<void> => {
      await c.a.setPassword(ACCOUNT, 'mine', stored('new'));
      await c.a.addNode(ACCOUNT, entry('added'));
      await c.a.deleteNodeRecursive(ACCOUNT, 'unwanted');
    },
  ]);

  for (const held of [await c.a.getSnapshot(ACCOUNT), c.pushed()]) {
    assert.deepEqual(ids(held), ['added', 'mine', 'theirs']);
    assert.deepEqual(held.passwords, { mine: 'new', theirs: 'from the other computer' });
  }
});

test('one value alone moves the check, the one-time code included', async () => {
  const c = await computer();
  await c.sync(THEIRS, [(): Promise<unknown> => c.a.setTotp(ACCOUNT, 'mine', stored('otpauth://new'))]);

  assert.equal(await c.a.getTotp(ACCOUNT, 'mine'), 'otpauth://new');
  assert.equal(c.pushed().totps?.mine, 'otpauth://new');
});

test('a save that another window has half written when the snapshot is taken is waited for and kept whole', async () => {
  const c = await computer();
  const gate = c.memento.pauseOn(nodesKey(ACCOUNT));
  const save = c.b.writes.run(async () => {
    await c.b.setPassword(ACCOUNT, 'mine', stored('typed in window b'));
    await c.b.updateNodeFields(ACCOUNT, 'mine', { name: 'renamed in window b' });
  });
  await gate.reached;

  await c.sync(THEIRS, [
    (): Promise<void> => {
      gate.release();
      return Promise.resolve();
    },
  ]);
  await save;

  for (const held of [await c.a.getSnapshot(ACCOUNT), c.pushed()]) {
    assert.equal(held.nodes.find((one) => one.id === 'mine')?.name, 'renamed in window b');
    assert.equal(held.passwords.mine, 'typed in window b');
    assert.deepEqual(ids(held), ['mine', 'theirs', 'unwanted']);
  }
});

test('a cycle that only pushes does not push what was already replaced here', async () => {
  const c = await computer();
  await c.sync(emptySnapshot(), [(): Promise<unknown> => c.a.setPassword(ACCOUNT, 'mine', stored('new'))]);

  assert.deepEqual(c.w.writes.map((text) => (JSON.parse(text) as ProfileSnapshot).passwords.mine), ['new']);
});

test('an account that never stands still is left to the next cycle, and the person who asked is told', async () => {
  const c = await computer();
  let saves = 0;
  const save = (): Promise<unknown> => c.a.setPassword(ACCOUNT, 'mine', stored(`save ${(saves += 1)}`));
  await c.sync(THEIRS, Array.from({ length: 50 }, () => save));

  assert.ok(saves < 10, `it gives up: ${saves} attempts`);
  assert.deepEqual([ids(await c.a.getSnapshot(ACCOUNT)), c.w.writes.length], [['mine', 'unwanted'], 0], 'nothing applied, nothing pushed');
  assert.equal(await c.a.getPassword(ACCOUNT, 'mine'), `save ${saves}`);
  assert.equal(c.w.warnings.length, 1, c.w.warnings.join(' | '));
  assert.match(c.w.warnings[0], /being changed while it was synced.*run the sync again/);

  await c.sync(THEIRS);
  assert.deepEqual([ids(await c.a.getSnapshot(ACCOUNT)), c.pushed().passwords.mine], [['mine', 'theirs', 'unwanted'], `save ${saves}`]);
});

test('a protection conflict in a cycle that starts again is kept once and told once', async () => {
  const typed = { ...entry('mine', { A: 2, B: 1 }), updatedAt: 200 } as TreeNode;
  const c = await computer({ ...MINE, nodes: [typed, entry('unwanted')] });
  const sealed = { ...entry('mine', { A: 1, B: 2 }), pinEpoch: 1 } as TreeNode;
  const theirs: ProfileSnapshot = {
    ...emptySnapshot(),
    nodes: [{ ...sealed, details: { ...sealed.details, pinProtected: true } } as TreeNode],
    passwords: { mine: await locked('the card') },
  };

  await c.sync(theirs, [(): Promise<unknown> => c.a.addNode(ACCOUNT, entry('added'))]);

  assert.deepEqual((await c.a.getHistory(ACCOUNT, 'mine')).map((one) => one.secrets.password), ['old']);
  assert.equal(c.w.warnings.filter((said) => said.startsWith('"mine"')).length, 1);
  assert.ok(ids(await c.a.getSnapshot(ACCOUNT)).includes('added'));
});

test('what is saved while the apply runs waits for it and stays', async () => {
  const c = await computer();
  const apply = c.a.applySnapshot.bind(c.a);
  let go = (): void => undefined;
  const begun = new Promise<void>((arrive) => {
    c.a.applySnapshot = async (id, merged): Promise<void> => {
      const open = new Promise<void>((resolve) => {
        go = resolve;
      });
      arrive();
      await open;
      await apply(id, merged);
    };
  });

  const cycle = c.sync(THEIRS);
  await begun; // here, outside the cycle's own work, as a command of the person is
  const saves: Promise<unknown>[] = [];
  const run = c.a.writes.run.bind(c.a.writes);
  for (const save of [
    (): Promise<unknown> => c.a.setPassword(ACCOUNT, 'mine', stored('new')),
    (): Promise<unknown> => c.a.addNode(ACCOUNT, entry('added')),
    (): Promise<unknown> => c.a.deleteNodeRecursive(ACCOUNT, 'unwanted'),
  ]) {
    // On to the next once this one waits for the lease — or is through, which is the fault.
    await new Promise<void>((resolve) => {
      c.a.writes.run = <T>(work: () => Promise<T>): Promise<T> => {
        resolve();
        return run(work);
      };
      saves.push(save().finally(resolve));
    });
  }
  go();
  await Promise.all([cycle, ...saves]);

  const held = await c.a.getSnapshot(ACCOUNT);
  assert.deepEqual(ids(held), ['added', 'mine', 'theirs']);
  assert.deepEqual(held.passwords, { mine: 'new', theirs: 'from the other computer' });
});

test('a restore that lands while a cycle runs stands, and an account removed meanwhile stays removed', async () => {
  const c = await computer();
  const backup = { ...(await c.a.exportBundle(ACCOUNT)), passwords: { mine: 'from the backup' } };
  await c.sync(THEIRS, [(): Promise<unknown> => c.a.importBundle(ACCOUNT, backup)]);
  assert.deepEqual((await c.a.getSnapshot(ACCOUNT)).passwords, { mine: 'from the backup', theirs: 'from the other computer' });

  const pushes = c.w.writes.length;
  await c.sync({ ...THEIRS, nodes: [entry('theirs', { B: 2 })] }, [(): Promise<unknown> => c.a.removeAccount(ACCOUNT)]);
  assert.deepEqual(c.keys().filter((key) => key.includes(ACCOUNT)), []);
  assert.equal(c.w.writes.length, pushes);
  assert.ok(!c.w.warnings.some((said) => /run the sync again/.test(said)), 'nobody is told to sync an account that is gone');
});
