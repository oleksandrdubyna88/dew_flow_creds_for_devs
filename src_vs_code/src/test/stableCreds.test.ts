import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { CREDS_CLI, CredsRid, ridFor } from '../credsInstall';
import { CREDS_RECORD_KEY, CredsPlaces, dropStorageCopy, moveCreds, removeCreds, updateCreds } from '../stableCreds';
import { MARKER_FILE, NeedsConsent } from '../stableInstall';
import { SystemPath } from '../systemPath';
import { hostIn, installerWorld } from './binaryInstallWorld';

/**
 * `creds` moved to the stable folder and onto PATH (#159), on real files with the user PATH stood in for by a list: what is
 * written, what a failure or a killed window leaves, and that nothing another installation or a person put there is taken.
 */

const scope = cleanupScope();
after(() => scope.close());

/** The user PATH as the list of its folders. */
function userPath(entries: string[] = []): { entries: string[]; system: SystemPath } {
  const system: SystemPath = {
    holds: (folder) => Promise.resolve(entries.includes(folder)),
    add: (folder) => Promise.resolve(entries.includes(folder) ? 'present' : (entries.push(folder), 'added')),
    remove: (folder) => Promise.resolve(void (entries.includes(folder) && entries.splice(entries.indexOf(folder), 1))),
    finds: () => Promise.resolve(undefined),
  };
  return { entries, system };
}

interface World {
  readonly places: CredsPlaces;
  readonly values: Map<string, unknown>;
  readonly entries: string[];
  readonly program: string;
  readonly marker: () => Record<string, unknown>;
}

/** A storage install of version 1, and a stable folder that does not exist yet. */
function world(entries: string[] = [], shared?: { folder: string }): World {
  const root = ownedDir(scope, 'stableCreds');
  const storageBinary = path.join(root, 'storage', 'bin', 'creds');
  fs.mkdirSync(path.dirname(storageBinary), { recursive: true });
  fs.writeFileSync(storageBinary, 'NEW');
  const folder = shared?.folder ?? path.join(root, 'stable');
  const values = new Map<string, unknown>([[CREDS_RECORD_KEY, { version: '1.0.0' }]]);
  const list = userPath(entries);
  const state = {
    get: <T>(key: string): T | undefined => values.get(key) as T | undefined,
    update: (key: string, value: unknown): Promise<void> => Promise.resolve(void values.set(key, value)),
  };
  return {
    places: { state, storageBinary, folder, paths: list.system },
    values,
    entries: list.entries,
    program: path.join(folder, 'creds'),
    marker: () => JSON.parse(fs.readFileSync(path.join(folder, MARKER_FILE), 'utf8')) as Record<string, unknown>,
  };
}

const record = (w: World): Record<string, unknown> => w.values.get(CREDS_RECORD_KEY) as Record<string, unknown>;

test('a move owns the entry before writing it, the path follows the record, an update keeps the claim and Remove takes it all', async () => {
  const w = world(['/usr/x']);
  const list = userPath(w.entries);
  let claimedFirst: unknown;
  const add: SystemPath['add'] = (folder) => {
    claimedFirst = w.marker().pathEntryAdded;
    return list.system.add(folder);
  };
  assert.deepEqual(await moveCreds({ ...w.places, paths: { ...list.system, add } }), { added: true });
  assert.equal(claimedFirst, true, 'the marker said the entry is ours before the PATH was written');
  assert.deepEqual([record(w).location, record(w).pathEntryAdded, w.entries], ['stable', true, ['/usr/x', w.places.folder]]);
  const rid = ridFor('linux', 'x64') as CredsRid;
  const host = { ...hostIn(path.dirname(path.dirname(w.places.storageBinary))), state: w.places.state, stable: w.places.folder };
  const { binaryPath, credsForWsl } = installerWorld(CREDS_CLI, rid).subject;
  assert.equal(binaryPath(host, CREDS_CLI, rid).fsPath, w.program);
  assert.deepEqual(await dropStorageCopy(w.places), []);
  assert.equal(fs.existsSync(w.places.storageBinary), false, 'one copy of the program');
  assert.equal(credsForWsl({ ...host, state: { get: () => undefined, update: () => Promise.resolve() } }), '', 'with no creds installed here, another’s is not picked up');

  const next = path.join(path.dirname(w.places.folder), 'next');
  fs.writeFileSync(next, 'NEWER');
  await updateCreds(w.places, next, '2.0.0');
  assert.deepEqual([fs.readFileSync(w.program, 'utf8'), w.marker().version, w.marker().pathEntryAdded], ['NEWER', '2.0.0', true]);

  await removeCreds(w.places);
  assert.deepEqual([fs.existsSync(w.places.folder), w.entries, w.values.get(CREDS_RECORD_KEY)], [false, ['/usr/x'], undefined]);
});

test('a move that fails after the PATH was written puts the replaced program, the PATH and the record back', async () => {
  const w = world(['/usr/x']);
  fs.mkdirSync(w.places.folder, { recursive: true });
  fs.writeFileSync(w.program, 'SOMEONES');
  const asked = await moveCreds(w.places).then(() => '', (error: NeedsConsent) => error.seen);
  assert.notEqual(asked, '', 'a program with no marker is not replaced unasked');
  fs.writeFileSync(w.program, 'SOMEONES NEWER');
  await assert.rejects(moveCreds(w.places, asked), NeedsConsent, 'a yes about one program is no yes about another');
  fs.writeFileSync(w.program, 'SOMEONES');
  assert.deepEqual([fs.readFileSync(w.program, 'utf8'), w.entries], ['SOMEONES', ['/usr/x']]);
  const save = w.places.state.update;
  const update = (key: string, value: unknown): PromiseLike<void> =>
    (value as { location?: string }).location === 'stable' ? Promise.reject(new Error('the disk is full')) : save(key, value);
  // Another writer adds the entry between the look and the write: the failed move must not take it back.
  const add: SystemPath['add'] = (folder) => (w.entries.push(folder), Promise.resolve('present'));
  await assert.rejects(moveCreds({ ...w.places, paths: { ...w.places.paths, add }, state: { ...w.places.state, update } }, asked), /the disk is full/);
  assert.deepEqual(w.entries.splice(1), [w.places.folder], 'an entry somebody else added stays');
  await assert.rejects(moveCreds({ ...w.places, state: { ...w.places.state, update } }, asked), /the disk is full/);
  assert.deepEqual(fs.readdirSync(w.places.folder), ['creds']);
  assert.equal(fs.readFileSync(w.program, 'utf8'), 'SOMEONES');
  assert.deepEqual([w.entries, record(w).location, fs.readFileSync(w.places.storageBinary, 'utf8')], [['/usr/x'], undefined, 'NEW']);
});

test('a window killed right after the PATH was written still owns the entry on the next try', async () => {
  const w = world();
  const killed = new Promise<void>((written) => {
    const add: SystemPath['add'] = (folder) => {
      w.entries.push(folder);
      written();
      return new Promise(() => undefined);
    };
    void moveCreds({ ...w.places, paths: { ...w.places.paths, add } });
  });
  await killed;
  assert.deepEqual(await moveCreds(w.places), { added: false });
  assert.equal(record(w).pathEntryAdded, true);
  await removeCreds(w.places);
  assert.deepEqual(w.entries, [], 'the entry the killed window added is taken away');
});

test('another installation’s program, and a changed one, wait for consent; a former owner’s Remove takes nothing', async () => {
  const first = world();
  await moveCreds(first.places);
  const second = world(first.entries, first.places);
  let asked = '';
  await assert.rejects(moveCreds(second.places), (error: NeedsConsent) => ((asked = error.seen), error.standing === 'claimed'));
  await moveCreds(second.places, asked);
  assert.equal(second.marker().pathEntryAdded, false, 'the entry was there before this installation came');
  let former = '';
  await assert.rejects(removeCreds(first.places), (error: NeedsConsent) => ((former = error.seen), true));
  assert.deepEqual([fs.existsSync(first.program), first.entries.length, record(first).location], [true, 1, 'stable']);
  fs.writeFileSync(second.program, 'CHANGED SINCE');
  await assert.rejects(removeCreds(second.places), NeedsConsent);
  assert.equal(fs.readFileSync(second.program, 'utf8'), 'CHANGED SINCE');
  // As if the other installation had added the entry itself: its claim is not the former owner's to use.
  fs.writeFileSync(path.join(second.places.folder, MARKER_FILE), JSON.stringify({ ...second.marker(), pathEntryAdded: true }));
  // The former owner says yes after the program changed: asked again; then the program goes, the other's claim on PATH does not.
  await assert.rejects(removeCreds(first.places, former), (error: NeedsConsent) => ((former = error.seen), true));
  await removeCreds(first.places, former);
  assert.deepEqual([fs.existsSync(first.program), first.entries], [false, [first.places.folder]]);
});

test('Remove leaves a PATH entry that was there before the move', async () => {
  const w = world();
  w.entries.push(w.places.folder);
  await moveCreds(w.places);
  await removeCreds(w.places);
  assert.deepEqual([w.entries, fs.existsSync(w.program)], [[w.places.folder], false]);
});

test('the storage copy stays while a recorded WSL distribution still names it', async () => {
  const w = world();
  await moveCreds(w.places);
  const named = (windowsBinary: string): void => {
    w.values.set('credsInstall.wslDistros', { Ubuntu: { linuxBinary: '/home/u/.local/bin/creds', pointers: [], windowsBinary } });
  };
  named('/mnt/c/Users/u/AppData/Roaming/Code/User/globalStorage/remsoftdev.creds-for-devs/bin/creds');
  assert.deepEqual(await dropStorageCopy(w.places), ['Ubuntu']);
  assert.equal(fs.existsSync(w.places.storageBinary), true);
  named(`/mnt/c${w.program}`);
  assert.deepEqual(await dropStorageCopy(w.places), []);
  assert.equal(fs.existsSync(w.places.storageBinary), false);
});
