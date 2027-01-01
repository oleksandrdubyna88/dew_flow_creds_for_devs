import assert from 'node:assert/strict';
import { TestContext, test } from 'node:test';
import { accountRuns } from '../folderRun';
import type { EntityMetadata } from '../types';
import { WindowMemory, alwaysRunOver, windowMemory } from './arrowWorld';
import { FolderWorld, FolderWorldOptions, L, T, folderWorld, named, needing, session, step } from './folderWorld';
import { fakeRoad, sshNode } from './sshRoadWorld';
import { EXIT_REASON, memoryTrust } from './vpnWorld';

/**
 * #470: the terminals of entries that re-attach to tmux come back after a restart of VS Code. The REAL arrow and the REAL restore pass,
 * over a window whose memory and approvals are handed from one start to the next. `Restart` is VS Code's part: the terminals close with
 * the reason Shutdown, and only a terminal that is not transient comes back, as an empty shell with its old name.
 */

/** An entry whose line is not a re-attach. */
const plain = (name: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => session(name, { command: `watch-${name}`, commandArgs: [], ...extra });

const OFFER = /^(Not started by itself|Not opened again)/;

interface Computer {
  readonly windowMemory: WindowMemory;
  readonly store: ReturnType<typeof memoryTrust>;
}

const computer = (): Computer => ({ windowMemory: windowMemory(), store: memoryTrust() });

/** Everything that is ready to happen has happened; the clock is the test's own. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 60; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function clock(t: TestContext): (ms: number) => Promise<void> {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  return async (ms) => {
    await settled();
    t.mock.timers.tick(ms);
    await settled();
  };
}

/** The first start: every entry's arrow is clicked, in order. */
async function opened(pc: Computer, entries: readonly EntityMetadata[], click: readonly string[], o: FolderWorldOptions = {}): Promise<FolderWorld> {
  const w = folderWorld(entries, { ...pc, ...o });
  for (const id of click) {
    await w.arrow(id);
  }
  return w;
}

function shutDown(w: FolderWorld): void {
  Object.values(w.live).filter((terminal) => terminal.exitStatus === undefined).forEach((terminal) => w.exit(terminal, 1, EXIT_REASON.Shutdown));
}

/** The next start of the same window, open vaults; the offer waits for the test's answer. */
async function restarted(pc: Computer, entries: readonly EntityMetadata[], o: FolderWorldOptions = {}): Promise<FolderWorld> {
  const w = folderWorld(entries, { ...pc, holdDialogs: OFFER, ...o });
  await settled();
  return w;
}

const typed = (w: FolderWorld): string[] => w.terminals.flatMap((t) => t.sent);

test('after a restart the tmux terminals are attached again, in order, without a click and without taking the focus', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [session('b'), session('a'), plain('c')];
  const before = await opened(pc, entries, ['b', 'a', 'c']);
  assert.deepEqual(before.terminals.map((x) => x.transient === true), [true, true, false], 'only a re-attach is kept from coming back empty');
  shutDown(before);

  const after = await restarted(pc, entries, { locked: true, revived: [T('c')] });
  assert.deepEqual(typed(after), [], 'nothing while the vaults are locked');
  after.unlock();
  await settled();

  assert.deepEqual(typed(after), [L('b'), L('a')]);
  assert.deepEqual(after.terminals.filter((x) => x.sent.length > 0).map((x) => [x.shown, x.location, x.transient]), [[0, 1, true], [0, 1, true]]);
  after.lock();
  after.unlock();
  await settled();
  assert.deepEqual(typed(after), [L('b'), L('a')], 'once per start');
  shutDown(after);
  assert.deepEqual(typed(await restarted(pc, entries)), [L('b'), L('a')], 'and after the next restart too');
});

test('a tab that was closed stays closed; an odd end may be the shutdown of the computer, and a retry is not forgotten with it', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = ['closed', 'ended', 'odd', 'retried', 'late'].map((name) => session(name));
  const w = await opened(pc, entries, entries.map((entry) => entry.id));
  w.exit(w.live[T('closed')], undefined, EXIT_REASON.User);
  w.exit(w.live[T('ended')], 0, EXIT_REASON.Process);
  w.exit(w.live[T('odd')], 1, EXIT_REASON.Process);
  w.exit(w.live[T('retried')], 1, EXIT_REASON.Process);
  await w.arrow('retried');
  await pass(10_000);
  w.exit(w.live[T('late')], 1, EXIT_REASON.Process);

  assert.deepEqual(typed(await restarted(pc, entries)), [L('retried'), L('late')]);
});

test('a line that changed, one that is not approved here, and an entry in the Trash or a skip folder are not run', async (t) => {
  clock(t);
  const pc = computer();
  const entries = ['changed', 'refused', 'gone', 'trashed', 'skipped'].map((name) => session(name));
  shutDown(await opened(pc, entries, entries.map((entry) => entry.id)));

  const w = folderWorld(
    [session('changed', { commandArgs: [{ value: '-t other' }] }), session('refused')],
    {
      windowMemory: pc.windowMemory,
      trusted: ['changed', 'gone', 'trashed', 'skipped'].map((name) => [name, L(name)] as const),
      trash: true,
      holdDialogs: OFFER,
      more: [
        { id: 'trashed', name: 'trashed', type: 'entity', parentId: 'trash', details: session('trashed') },
        { id: 'sk', name: 'skip', type: 'folder', folderType: 'terminal', parentId: 'f' },
        { id: 'skipped', name: 'skipped', type: 'entity', parentId: 'sk', details: session('skipped') },
      ],
    },
  );
  await settled();

  assert.deepEqual(typed(w), []);
  assert.deepEqual(w.infos, ['Not opened again: claude sessions / changed — its command changed since it was opened; claude sessions / refused — its command is not approved on this computer.']);
  assert.deepEqual(w.held[0].buttons, []);
  assert.deepEqual((await restarted(pc, entries)).infos, [], 'named once, then forgotten');
});

test('another kind of line and an entry that runs over SSH are only offered; Run These closes the old tab and runs them', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const box: { w?: FolderWorld } = {};
  const sshRoad = fakeRoad(undefined, (id) => box.w?.nodes.find((n) => n.id === id), []);
  const o = { more: [sshNode('s1')], sshRoad };
  const entries = [plain('c'), session('far', { sshEntityId: 's1' })];
  box.w = folderWorld(entries, { ...pc, ...o });
  await box.w.arrow('c');
  await box.w.arrow('far');
  shutDown(box.w);

  const w = (box.w = await restarted(pc, entries, { ...o, revived: [T('c')] }));
  await pass(5_000);
  assert.deepEqual(typed(w), []);
  assert.deepEqual(w.held.map((dialog) => [dialog.text, dialog.buttons]), [['Not started by itself: claude sessions / c, claude sessions / far. Entries that run over SSH ask every time.', ['Run These', 'Always Run These']]]);
  w.held[0].answer('Run These');
  await settled();

  assert.equal(named(w, 'c')[0].disposed, 1, 'the empty tab that VS Code brought back');
  assert.deepEqual(named(w, 'c')[1].sent, ['watch-c']);
  assert.equal(named(w, 'far').length, 1);
  assert.match(named(w, 'far')[0].sent[0], /^ssh /);
});

test('Always Run These runs them now and by themselves after the next restart, until the line changes', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [plain('c'), plain('d')];
  shutDown(await opened(pc, entries, ['c', 'd']));

  const asked = await restarted(pc, entries, { revived: [T('c'), T('d')] });
  await pass(5_000);
  asked.held[0].answer('Always Run These');
  await settled();
  assert.deepEqual(typed(asked), ['watch-c', 'watch-d']);
  shutDown(asked);

  const next = await restarted(pc, entries);
  assert.deepEqual([typed(next), next.infos], [['watch-c', 'watch-d'], []]);
  assert.deepEqual(next.terminals.map((x) => [x.transient, x.shown]), [[true, 0], [true, 0]], 'VS Code brings no empty tab back, and the keyboard stays');
  shutDown(next);

  const changed = await restarted(pc, [plain('c', { command: 'other' }), plain('d')]);
  assert.deepEqual([typed(changed), changed.infos], [['watch-d'], ['Not opened again: claude sessions / c — its command changed since it was opened.']]);
});

test('Always Run These pressed while the vaults are locked, or for a line that changed meanwhile, remembers nothing', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [plain('c')];
  shutDown(await opened(pc, entries, ['c']));
  const always = alwaysRunOver(pc.store);

  const w = await restarted(pc, entries, { revived: [T('c')] });
  await pass(5_000);
  w.lock();
  w.held[0].answer('Always Run These');
  await settled();
  assert.equal(always.isTicked(entries[0]), false);
  w.unlock();
  await pass(10);
  Object.assign(w.nodes.find((n) => n.id === 'c') ?? {}, { details: plain('c', { command: 'other' }) });
  w.held[1].answer('Always Run These');
  await settled();
  assert.deepEqual([typed(w), always.isTicked(entries[0]), always.isTicked(plain('c', { command: 'other' }))], [[], false, false]);
});

test('Always Run These shows every name first when the notice could not', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = Array.from({ length: 11 }, (_, i) => plain(`c${i}`));
  shutDown(await opened(pc, entries, entries.map((entry) => entry.id)));

  const w = await restarted(pc, entries, { revived: entries.map((entry) => T(entry.id)), holdDialogs: /^(Not started|Run these 11)/ });
  await pass(5_000);
  w.held[0].answer('Always Run These');
  await settled();
  assert.deepEqual([typed(w), w.held[1].modal, w.held[1].buttons], [[], true, ['Always Run These', 'Run These']]);
  w.held[1].answer('Run These');
  await settled();
  const always = alwaysRunOver(pc.store);
  assert.deepEqual([typed(w).length, entries.some((entry) => always.isTicked(entry))], [11, false]);
});

test('an entry ticked in its form while its terminal was open runs by itself, in place of its empty tab', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [plain('c'), plain('used')];
  shutDown(await opened(pc, entries, ['c', 'used']));
  const always = alwaysRunOver(pc.store);
  await always.tick(entries[0], true);
  await always.tick(entries[1], true);

  const w = folderWorld(entries, { ...pc, holdDialogs: OFFER, revived: [T('c'), T('used')] });
  w.shell.start(w.live[T('used')]);
  await settled();
  await pass(5_000);
  assert.deepEqual([typed(w), w.held.length], [['watch-c', 'watch-used'], 0]);
  assert.deepEqual([named(w, 'c')[0].disposed, named(w, 'used')[0].disposed], [1, 0], 'a tab in use stays');

  await always.tick(entries[0], false);
  assert.deepEqual([always.isTicked(entries[0]), always.isTicked(entries[1])], [false, true]);
});

test('an entry that runs over SSH is offered with no Always, and a ticked box does not change that', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const box: { w?: FolderWorld } = {};
  const o = { more: [sshNode('s1')], sshRoad: fakeRoad(undefined, (id) => box.w?.nodes.find((n) => n.id === id), []) };
  const entries = [session('far', { sshEntityId: 's1' })];
  box.w = folderWorld(entries, { ...pc, ...o });
  await box.w.arrow('far');
  shutDown(box.w);
  await alwaysRunOver(pc.store).tick(entries[0], true);

  const w = (box.w = await restarted(pc, entries, { ...o, revived: [T('far')] }));
  await pass(5_000);
  assert.deepEqual([typed(w), w.held.map((dialog) => dialog.buttons)], [[], [['Run These']]]);
});

test('Run These judges the lines again, and nothing runs when the vaults were locked meanwhile; closing the notice forgets them', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [plain('c'), plain('d')];
  shutDown(await opened(pc, entries, ['c', 'd']));

  const locked = await restarted(pc, entries, { revived: [T('c'), T('d')] });
  await pass(5_000);
  locked.lock();
  locked.held[0].answer('Run These');
  await settled();
  assert.deepEqual([typed(locked), locked.terminals.map((x) => x.disposed), locked.warnings.length], [[], [0, 0], 1]);
  locked.unlock();
  await pass(10);
  assert.equal(locked.held.length, 2, 'they are offered again');

  const changed = await restarted(pc, entries, { revived: [T('c'), T('d')] });
  await pass(5_000);
  const node = changed.nodes.find((n) => n.id === 'c');
  assert.ok(node);
  node.details = plain('c', { command: 'other' });
  changed.held[0].answer('Run These');
  await settled();
  assert.deepEqual([typed(changed), named(changed, 'c')[0].disposed], [['watch-d'], 0]);
  shutDown(changed);

  const dismissed = await restarted(pc, entries, { revived: [T('d')] });
  await pass(5_000);
  dismissed.held[0].answer(undefined);
  await settled();
  const last = await restarted(pc, entries, { revived: [T('d')] });
  await pass(5_000);
  assert.deepEqual(last.infos, []);
});

test('Run These keeps a tab that may be in use: a command was started in it, its shell says nothing, or two tabs have one name', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = ['used', 'silent', 'twice'].map((name) => plain(name));
  shutDown(await opened(pc, entries, entries.map((entry) => entry.id)));

  const w = await restarted(pc, entries, { revived: [...entries.map((entry) => T(entry.id)), T('twice')] });
  w.live[T('silent')].shellIntegration = undefined;
  await pass(5_000);
  w.shell.start(w.live[T('used')]);
  w.held[0].answer('Run These');
  await settled();

  assert.deepEqual(w.terminals.map((x) => x.disposed), w.terminals.map(() => 0));
  assert.deepEqual(typed(w), entries.map((entry) => `watch-${entry.id}`));
});

test('a terminal that is still running after a reload is left alone, also when its process id comes late', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [plain('c')];
  shutDown(await opened(pc, entries, ['c'], { pids: { [T('c')]: Promise.resolve(41) } }));
  await settled();
  let tell: (pid: number) => void = () => undefined;

  const w = await restarted(pc, entries, { revived: [T('c')], pids: { [T('c')]: new Promise((resolve) => (tell = resolve)) } });
  await pass(5_000);
  tell(41);
  await settled();
  assert.deepEqual([w.infos, typed(w)], [[], []]);
  assert.equal((pc.windowMemory.get('credSshManager.openTerminals') as unknown[]).length, 1, 'still remembered');
  w.exit(w.live[T('c')], 0, EXIT_REASON.User);
  const next = await restarted(pc, entries, { revived: [T('c')] });
  await pass(5_000);
  assert.deepEqual(next.infos, [], 'it is followed again: closing it forgets it');
});

test('a tab whose process id is not known in time is left alone, and still offered after the next restart', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [plain('c')];
  shutDown(await opened(pc, entries, ['c']));
  await settled();

  const unknown = await restarted(pc, entries, { revived: [T('c')], pids: { [T('c')]: new Promise(() => undefined) } });
  await pass(5_000);
  await pass(2_000);
  assert.deepEqual([unknown.infos, typed(unknown)], [[], []]);
  shutDown(unknown);
  const next = await restarted(pc, entries, { revived: [T('c')] });
  await pass(5_000);
  assert.deepEqual(next.infos, ['Not started by itself: claude sessions / c.']);
});

test('closing a tab that entries of two accounts share forgets both', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [session('a')];
  shutDown(await opened(pc, entries, ['a']));
  const key = 'credSshManager.openTerminals';
  const [record] = pc.windowMemory.get(key) as object[];
  await pc.windowMemory.update(key, [record, { ...record, account: 'a2' }]);

  const w = await restarted(pc, entries);
  assert.deepEqual(typed(w), [L('a')]);
  w.exit(w.live[T('a')], undefined, EXIT_REASON.User);
  assert.deepEqual(typed(await restarted(pc, entries)), []);
});

test('approved dependencies run first, once; any other chain makes the entry an offer', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [needing('a', 'dep'), needing('b', 'dep'), needing('x', 'new')];
  const outside = [step('dep'), step('new')];
  const before = await opened(pc, entries, ['a', 'b', 'x'], { outside });
  shutDown(before);

  const ran: string[] = [];
  const w = await restarted(pc, entries, { outside: [step('dep'), step('new', 'do-something-else')], onExecute: (line) => ran.push(line), onSend: (_name, line) => ran.push(line) });
  assert.deepEqual(ran, ['do-dep', L('a'), L('b')]);
  assert.ok(w.terminals.every((x) => x.shown === 0), 'the terminal of the dependencies does not take the focus either');
  assert.match(w.held[0].text, /^Not started by itself: claude sessions \/ x\.$/);
});

test('closing an older tab of the entry does not forget the newer one', async (t) => {
  clock(t);
  const pc = computer();
  const w = await opened(pc, [session('a')], ['a']);
  const older = w.live[T('a')];
  w.vscode.window = Object.assign(w.vscode.window as object, { terminals: [] }); // the first one was renamed by hand: the arrow opens a second
  await w.arrow('a');
  w.exit(older, 0, EXIT_REASON.User);
  assert.deepEqual(typed(await restarted(pc, [session('a')])), [L('a')]);
});

test('switched off, terminals are made as before, nothing is remembered and what was is forgotten', async (t) => {
  clock(t);
  const pc = computer();
  shutDown(await opened(pc, [session('a')], ['a']));
  const off = { settings: { restoreTerminals: false } };
  const w = await restarted(pc, [session('a')], off);
  assert.deepEqual(typed(w), []);
  await w.arrow('a');
  assert.equal(named(w, 'a')[0].transient, undefined);
  assert.deepEqual(typed(await restarted(pc, [session('a')])), []);

  const between = await opened(pc, [session('a')], ['a']);
  between.changeSetting('restoreTerminals', false);
  between.changeSetting('restoreTerminals', true);
  shutDown(between);
  assert.deepEqual(typed(await restarted(pc, [session('a')])), [], 'off and on again, with no restart between');
});

test('a lock while the dependencies run types nothing; the next unlock goes on, and a dependency that ran is not run again', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [session('a'), needing('b', 'dep', 'dep2')];
  const outside = [step('dep'), step('dep2')];
  shutDown(await opened(pc, entries, ['a', 'b'], { outside }));

  const ran: string[] = [];
  const box: { w?: FolderWorld } = {};
  const onExecute = (line: string): void => {
    ran.push(line);
    if (ran.length === 1) {
      box.w?.lock();
    }
  };
  const w = (box.w = folderWorld(entries, { ...pc, outside, onExecute, locked: true, holdDialogs: OFFER }));
  w.unlock();
  await settled();
  assert.deepEqual([ran, typed(w), w.warnings, w.infos], [['do-dep'], [], [], []]);
  w.unlock();
  await settled();
  assert.deepEqual([ran, typed(w)], [['do-dep', 'do-dep2'], [L('a'), L('b')]]);
});

test('what changed while the dependencies ran counts: a tab that is used by now stays, and an entry in the Trash by now is not run', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [needing('a', 'dep'), plain('c', { dependsOn: ['dep2'], runDependencies: true })];
  const outside = [step('dep'), step('dep2')];
  shutDown(await opened(pc, entries, ['a', 'c'], { outside }));

  const box: { w?: FolderWorld } = {};
  const meanwhile: Record<string, () => void> = {
    'do-dep': () => void Object.assign(box.w?.nodes.find((node) => node.id === 'a') ?? {}, { parentId: 'trash' }),
    'do-dep2': () => box.w?.shell.start(box.w.live[T('c')]),
  };
  const w = (box.w = folderWorld(entries, { ...pc, outside, trash: true, locked: true, holdDialogs: OFFER, revived: [T('c')], onExecute: (line) => meanwhile[line]?.() }));
  w.unlock();
  await pass(5_000);
  w.held[0].answer('Run These');
  await settled();
  assert.deepEqual(typed(w), ['watch-c']);
  assert.equal(named(w, 'c')[0].disposed, 0);
});

test('a dependency that failed is run again by Run These, not skipped', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [needing('a', 'dep')];
  const outside = [step('dep')];
  shutDown(await opened(pc, entries, ['a'], { outside }));

  const ran: string[] = [];
  const exitCodes: Record<string, number> = { 'do-dep': 1 };
  const w = await restarted(pc, entries, { outside, exitCodes, onExecute: (line) => ran.push(line) });
  assert.deepEqual([ran, typed(w), w.infos], [['do-dep'], [], ['Not started by itself: claude sessions / a.']], 'and nobody is asked by the background pass');
  exitCodes['do-dep'] = 0;
  w.held[0].answer('Run These');
  await settled();
  assert.deepEqual([ran, typed(w)], [['do-dep', 'do-dep'], [L('a')]]);
});

test('a dependency whose end cannot be seen is not started by the background pass; Run These starts it and asks', async (t) => {
  const pass = clock(t);
  const pc = computer();
  const entries = [needing('a', 'dep')];
  const outside = [step('dep')];
  shutDown(await opened(pc, entries, ['a'], { outside }));

  const w = await restarted(pc, entries, { outside, integration: 'absent' });
  await pass(10_000);
  assert.deepEqual([typed(w), w.infos], [[], ['Not started by itself: claude sessions / a.']]);
  w.held[0].answer('Run These');
  await pass(10_000);
  assert.deepEqual(typed(w), ['do-dep', L('a')]);
});

test('the order of opening is kept across accounts', () => {
  const [a1, b, a2, a3] = [['A', '1'], ['B', '1'], ['A', '2'], ['A', '3']].map(([account, entry]) => ({ account, entry }));
  assert.deepEqual(accountRuns([a1, b, a2, a3]), [[a1], [b], [a2, a3]]);
});

test('an entry that got another dependency while the first one ran is not run by itself, it is offered', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [needing('a', 'dep')];
  const outside = [step('dep'), step('new')];
  shutDown(await opened(pc, entries, ['a'], { outside }));

  const box: { w?: FolderWorld } = {};
  const onExecute = (): void => void Object.assign(box.w?.nodes.find((node) => node.id === 'a') ?? {}, { details: needing('a', 'dep', 'new') });
  const w = (box.w = folderWorld(entries, { ...pc, outside, onExecute, locked: true, holdDialogs: OFFER }));
  w.unlock();
  await settled();
  assert.deepEqual(typed(w), []);
  assert.match(w.held[0].text, /^Not started by itself: claude sessions \/ a\.$/);
});

test('a lock during the run of one account also stops the next one, so the order stays', async (t) => {
  clock(t);
  const pc = computer();
  const entries = [needing('a', 'dep', 'dep2'), session('b')];
  const outside = [step('dep'), step('dep2')];
  shutDown(await opened(pc, entries, ['a', 'b'], { outside }));
  const [key, records] = ['credSshManager.openTerminals', pc.windowMemory.get('credSshManager.openTerminals') as { entry: string }[]];
  await pc.windowMemory.update(key, records.map((record) => (record.entry === 'b' ? { ...record, account: 'a2' } : record)));

  const box: { w?: FolderWorld } = {};
  const blink = (line: string): void => {
    if (line === 'do-dep') {
      box.w?.lock();
      box.w?.unlock();
    }
  };
  const w = (box.w = folderWorld(entries, { ...pc, outside, onExecute: blink, locked: true, holdDialogs: OFFER }));
  w.unlock();
  await settled();
  assert.deepEqual(typed(w), [L('a'), L('b')]);
});
