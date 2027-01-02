import * as assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { existsSync, promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { type AgentWindow, agentBoardFs, agentWindowFolder } from '../agentBoard';
import { AgentView } from '../agentView';
import { type BoardFs, HOLDER_FILE } from '../bridgeBoard';
import { writeEndpoint } from '../cliEndpoint';
import type { ServedKey } from '../sshAgentKeys';
import { LOCK_TTL_MS } from '../windowLock';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The board of the SSH agents (#468): what a window writes of itself, and what the others believe. Real views over one real folder; the
 * agent is a list the test changes, the clock and the running processes are the test's. A beat is `publisher.run()` and a poll is
 * `watch.poll()`; only the last test waits for runs that timers start.
 */

const scope = cleanupScope();
after(() => scope.close());

const T0 = 1_800_000_000_000;
const MINUTE = 60_000;

interface Loaded extends ServedKey {
  until?: number;
  paused?: boolean;
}

const served = (entityId: string, more: Partial<Loaded> = {}): Loaded => ({
  accountId: 'a1',
  entityId,
  name: `name of ${entityId}`,
  fingerprint: `SHA256:${crypto.createHash('sha256').update(entityId).digest('base64').replace(/=+$/, '')}`,
  publicLine: `ssh-ed25519 AAAA ${entityId}`,
  ...more,
});

/** The profile's folder, the clock and the processes that run. */
function profile(what: string) {
  return { dir: ownedDir(scope, what), clock: { t: T0 }, running: new Set<number>() };
}
type Profile = ReturnType<typeof profile>;

/** One VS Code window. `keys` is what its agent serves; `over` replaces a part of its filesystem. */
function openWindow(t: { after(fn: () => Promise<void>): void }, p: Profile, pid: number, over: Partial<BoardFs> = {}) {
  p.running.add(pid);
  const keys: Loaded[] = [];
  const log: string[] = [];
  const w = { pid, keys, log, repaints: 0, whenAsked: (): void => undefined };
  const find = (id: string): Loaded | undefined => keys.find((key) => key.entityId === id);
  const view = new AgentView({
    agent: {
      get socketPath() {
        return keys.length === 0 ? undefined : `/run/agent-${pid}.sock`;
      },
      loadedKeys: () => keys,
      windowsFor: (_account, id) => {
        w.whenAsked();
        const until = find(id)?.until;
        return until === undefined || until <= p.clock.t ? {} : { all: { generation: 1, grantedAt: 0, grantedAtMono: 0, until } };
      },
      promptsPaused: (_account, id) => find(id)?.paused === true,
    },
    storageDir: p.dir,
    pid,
    label: () => `project-${pid}`,
    repaint: () => void (w.repaints += 1),
    log: (line) => log.push(line),
    io: { ...agentBoardFs(), now: () => p.clock.t, alive: (one) => p.running.has(one), ...over },
  });
  t.after(() => view.close());
  const folder = agentWindowFolder(p.dir, pid);
  return Object.assign(w, {
    view,
    folder,
    report: path.join(folder, 'report.json'),
    /** Load these keys: the agent comes up, as the manager tells it. The first beat has ended when this answers. */
    load: async (...more: Loaded[]): Promise<void> => {
      keys.push(...more);
      view.addressChanged('up');
      await view.publisher.run();
    },
    /** What this window sees of the others, after a poll. */
    others: async (): Promise<readonly AgentWindow[]> => {
      await view.watch.poll();
      return view.watch.all();
    },
  });
}

const json = async (file: string): Promise<Record<string, unknown>> => JSON.parse(await fsp.readFile(file, 'utf8')) as Record<string, unknown>;
const exists = (file: string): Promise<boolean> => fsp.stat(file).then(() => true, () => false);
const kindsOf = (windows: readonly AgentWindow[]): unknown[] => windows.map((window) => [window.pid, window.kind]);

test('a report holds the listed fields only; the other window shows it while it beats, says nothing of it once it is quiet, and removes the folder of a dead one', async (t) => {
  const p = profile('agent-board-states');
  const [a, b] = [openWindow(t, p, 101), openWindow(t, p, 102)];
  await a.load(served('k1', { until: T0 + 10 * MINUTE + 1, paused: true, forwardedAt: T0 - MINUTE }));

  const { id } = await json(path.join(a.folder, HOLDER_FILE));
  const key = { accountId: 'a1', entityId: 'k1', fingerprint: served('k1').fingerprint, all: T0 + 10 * MINUTE + 1000, paused: true, forwardedAt: T0 - MINUTE };
  assert.deepEqual(await json(a.report), { v: 1, id, window: 'project-101', socket: '/run/agent-101.sock', keys: [key], more: 0 }, 'no name, no public key line; the end is a whole second');
  assert.deepEqual(await b.others(), [{ kind: 'live', pid: 101, here: false, at: T0, window: 'project-101', socket: '/run/agent-101.sock', keys: [key], more: 0 }]);

  p.running.delete(101);
  assert.deepEqual(kindsOf(await b.others()), [[101, 'live']], 'a fresh folder is never removed');
  p.running.add(101);
  p.clock.t += LOCK_TTL_MS;
  assert.deepEqual(await b.others(), [{ kind: 'quiet', pid: 101, at: T0 }], 'its process runs: nothing of the last report is shown');
  p.running.delete(101);
  assert.deepEqual(await b.others(), []);
  assert.equal(await exists(a.folder), false, 'the folder of a dead window is removed');
});

test('an older window is found by its announcement, once; a dead one, this window and a window with a folder are not listed by theirs', async (t) => {
  const p = profile('agent-board-older');
  const [a, b] = [openWindow(t, p, 201), openWindow(t, p, 202)];
  await a.load(served('k1'));
  p.running.add(203).add(205);
  for (const [pid, agentSocket] of [[201, 'a'], [202, 'b'], [203, 'older'], [204, 'dead'], [205, undefined]] as const) {
    writeEndpoint(p.dir, { pid, port: 1, agentSocket, startedAt: '2027-01-01T00:00:00Z' });
  }
  assert.deepEqual(kindsOf(await b.others()), [[201, 'live'], [203, 'unreported']]);
});

test('a report that is broken, too large, foreign, newer or of wrong types is unreadable, never a throw; a link in its place is not followed', async (t) => {
  const p = profile('agent-board-broken');
  const [a, b] = [openWindow(t, p, 301), openWindow(t, p, 302)];
  await a.load(served('k1'));
  const good = await json(a.report);
  const [key] = good.keys as Record<string, unknown>[];
  const many = Array.from({ length: 129 }, (_, i) => ({ ...key, entityId: `k${i}` }));
  const bad: Record<string, string> = {
    'not JSON': '{',
    'over 64 KiB': JSON.stringify({ ...good, pad: 'x'.repeat(64 * 1024) }),
    'another acquisition': JSON.stringify({ ...good, id: 'other' }),
    newer: JSON.stringify({ ...good, v: 2 }),
    '129 keys': JSON.stringify({ ...good, keys: many }),
    'one key twice': JSON.stringify({ ...good, keys: [key, key] }),
    'more: -5': JSON.stringify({ ...good, more: -5 }),
    'a window that is no text': JSON.stringify({ ...good, window: 7 }),
    'a time no clock can show': JSON.stringify({ ...good, keys: [{ ...key, all: 1e300 }] }),
    'a fingerprint that is none': JSON.stringify({ ...good, keys: [{ ...key, fingerprint: 'x' }] }),
    'a key that is none': JSON.stringify({ ...good, keys: [null] }),
  };
  for (const [what, text] of Object.entries(bad)) {
    await fsp.writeFile(a.report, text);
    assert.deepEqual(await b.others(), [{ kind: 'unreadable', pid: 301 }], what);
  }
  await fsp.writeFile(a.report, JSON.stringify(good));
  assert.deepEqual(kindsOf(await b.others()), [[301, 'live']], 'the control: the same report, whole');
  if (process.platform !== 'win32') {
    await fsp.rename(a.report, path.join(p.dir, 'elsewhere.json'));
    await fsp.symlink(path.join(p.dir, 'elsewhere.json'), a.report);
    assert.deepEqual(kindsOf(await b.others()), [[301, 'unreadable']], 'a link in its place is not followed');
  }
});

test('with no notification the next beat repairs everything: a change, a deleted or replaced report, a deleted folder; a report that cannot be written stops the heartbeat until one can', async (t) => {
  const p = profile('agent-board-repair');
  let full = false;
  const a = openWindow(t, p, 401, { writeFile: (file, text) => (full ? Promise.reject(new Error('ENOSPC')) : fsp.writeFile(file, text, 'utf8')) });
  const b = openWindow(t, p, 402);
  await a.load(served('k1'));
  const keysSeen = async (): Promise<unknown> => (await b.others()).map((window) => (window.kind === 'live' ? window.keys.map((key) => key.entityId) : window.kind));

  a.keys.push(served('k2'));
  const before = a.repaints;
  await a.view.publisher.run();
  assert.deepEqual(await keysSeen(), [['k1', 'k2']], 'a change nobody announced');
  assert.equal(a.repaints, before + 1, 'and this window draws its own rows again');

  const breakages: Record<string, () => Promise<void>> = {
    deleted: () => fsp.rm(a.report),
    forged: () => fsp.writeFile(a.report, '{}'),
    'no folder': () => fsp.rm(a.folder, { recursive: true }),
    'lost lock': () => fsp.writeFile(path.join(a.folder, HOLDER_FILE), JSON.stringify({ id: 'other', at: T0 - LOCK_TTL_MS, pid: 401 })),
    ...(process.platform === 'win32' ? {} : { link: async () => (await fsp.rm(a.report), fsp.symlink('/dev/null', a.report)) }),
  };
  for (const [what, spoil] of Object.entries(breakages)) {
    await spoil();
    assert.notDeepEqual(await keysSeen(), [['k1', 'k2']], `the fixture: ${what}`);
    await a.view.publisher.run();
    assert.deepEqual(await keysSeen(), [['k1', 'k2']], what);
  }

  full = true;
  a.keys.pop();
  p.clock.t += LOCK_TTL_MS;
  await a.view.publisher.run();
  await a.view.publisher.run();
  assert.deepEqual(await keysSeen(), ['quiet'], 'the old report does not look live');
  assert.equal(a.log.length, 1, 'one episode is one line');
  full = false;
  await a.view.publisher.run();
  assert.deepEqual(await keysSeen(), [['k1']]);
});

test('130 keys: the report names 128, those that sign without asking first, and counts the rest; one over 64 KiB is shortened and stays readable', async (t) => {
  const p = profile('agent-board-many');
  const [a, b] = [openWindow(t, p, 501), openWindow(t, p, 502)];
  const last = [served('open', { until: T0 + MINUTE }), served('last')];
  await a.load(...Array.from({ length: 128 }, (_, i) => served(`k${i}`, { paused: true })), ...last);
  const [many] = await b.others();
  assert.ok(many.kind === 'live');
  assert.deepEqual([many.keys.length, many.more], [128, 2]);
  assert.equal(many.keys[0].entityId, 'open', 'also among 128 paused ones: "none signs without asking" is never said of a key that is only counted');
  const [own] = a.view.windows();
  assert.ok(own.kind === 'live');
  assert.deepEqual([own.keys.length, own.more], [130, 0], 'its own window lists them all');
  const repaints = a.repaints;
  a.keys[129] = served('last', { forwardedAt: T0 });
  await a.view.publisher.run();
  assert.equal(a.repaints, repaints + 1, 'and is drawn again for a key that the report only counts');

  a.keys.splice(0, a.keys.length, ...Array.from({ length: 100 }, (_, i) => served(`${i}-${'x'.repeat(2000)}`)));
  await a.view.publisher.run();
  const [large] = await b.others();
  assert.ok(large.kind === 'live');
  assert.ok(large.keys.length > 0 && large.keys.length < 100);
  assert.equal(large.keys.length + large.more, 100);
});

test('no agent: no folder and no beat; a collection that reports a change writes once more and stops; a window that closes while it joins leaves no folder', async (t) => {
  const p = profile('agent-board-life');
  let writes = 0;
  const a = openWindow(t, p, 601, {
    writeFile: async (file, text) => {
      writes += 1;
      await fsp.writeFile(file, text, 'utf8');
    },
  });
  a.view.addressChanged(undefined);
  a.view.publisher.request();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual([await exists(a.folder), a.view.windows()], [false, []], 'the agent never started');

  a.whenAsked = () => {
    a.whenAsked = () => undefined; // a signing window ended while the report was collected: the manager says so, once
    a.keys[0] = served('k1', { forwardedAt: T0 });
    a.view.publisher.request();
  };
  await a.load(served('k1'));
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(writes, 2, 'the first report, and one more for what the collection itself changed');

  const closing = a.view.close();
  assert.equal(existsSync(a.folder), false, 'at once: VS Code does not wait for the rest');
  await closing;
  const b = openWindow(t, p, 602);
  const mkdir = fsp.mkdir.bind(fsp);
  let make = (): void => undefined;
  const held = new Promise<void>((resolve) => (make = resolve));
  const making = new Promise<void>((reached) => {
    t.mock.method(fsp, 'mkdir', async (...args: Parameters<typeof fsp.mkdir>) => {
      if (args[0] === b.folder) {
        reached();
        await held;
      }
      return mkdir(...args);
    });
  });
  b.view.addressChanged('up');
  await making;
  const closed = b.view.close(); // the lock is being taken: its folder is not there yet, and appears after the removal at once
  make();
  await closed;
  await b.view.publisher.run();
  assert.equal(await exists(b.folder), false);
});
