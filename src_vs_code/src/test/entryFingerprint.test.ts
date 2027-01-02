import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, test } from 'node:test';
import { KeyWrap } from '../keyWrap';
import { entryKeyByPin, entryPrfInput, wrapEntryKey } from '../entryKey';
import { withKeyWraps } from '../secretEnvelope';
import { carried, stored } from '../storedSecret';
import { nameProblem, plainName } from '../entryTouches';
import type { TreeNode } from '../types';
import { CURRENT_RP_ID } from '../webauthnRp';
import { ACCOUNT, Sinks, clickVscode, sinks } from './pinWorld';
import { fetchPage, listenForTheEnd, postResult } from './pageRequests';
import { loadWithVscode } from './vscodeStub';
import { Disk, ENTRY, PIN, Saved, Window, add, authenticator, credential, disk, everWritten, heldIn, openByPin, protectedEntry, savingWriter, textsIn, windowOver } from './entryKeyWorld';

/**
 * What a person does with the fingerprint of a PIN-protected entry (#290, epic E2): the list that asks how, the
 * commands that add and remove, a whole folder, and *Remove PIN Protection…* by a touch.
 *
 * <p>Everything runs through the real commands, the real door and the real loopback page. The browser is a stand-in that
 * fetches the page and answers as an authenticator does; the page itself was tried in Chromium by hand.</p>
 */

const BLUE = { ...authenticator('blue'), label: 'Blue key', rpId: CURRENT_RP_ID };
const HELLO = { ...authenticator('my-hello'), label: 'Windows Hello', rpId: CURRENT_RP_ID, attachment: 'platform' as const };

interface Asked {
  readonly op: 'register' | 'authenticate';
  readonly attachment: string;
  readonly userHandle: string;
  readonly credentialIds: string[];
  readonly exclude: string[];
  readonly nonce: string;
}

/** The authenticators within reach, and every page the browser was sent to. */
class Browser {
  readonly pages: Asked[] = [];
  /** Why VS Code ended a page before its answer. */
  readonly heard: Promise<string>[] = [];
  /** Runs while the page is open. */
  during: () => void = () => undefined;
  constructor(readonly holds: { id: string; attachment: string }[] = []) {}

  async visit(url: string): Promise<void> {
    const html = (await fetchPage(url)).body;
    const asked = JSON.parse(/const CONFIG = (\{.*?\});/s.exec(html)?.[1] ?? '{}') as Asked;
    this.pages.push(asked);
    const { heard } = await listenForTheEnd(url, asked.nonce);
    this.heard.push(heard);
    this.during();
    await postResult(url, asked.nonce, this.answer(asked)).catch(() => undefined); // nobody is there after a lock
  }

  private answer(asked: Asked): object {
    const mine = this.holds.filter((one) => one.attachment === asked.attachment);
    if (asked.op === 'authenticate') {
      return released(mine.find((one) => asked.credentialIds.includes(one.id))?.id);
    }
    if (mine.some((one) => asked.exclude.includes(one.id))) {
      return { error: 'The authenticator was previously registered', errorName: 'InvalidStateError' };
    }
    const id = `new-key${this.pages.length}`;
    this.holds.push({ id, attachment: asked.attachment });
    return released(id);
  }
}

function released(id: string | undefined): object {
  return id === undefined
    ? { error: 'The operation either timed out or was not allowed.', errorName: 'NotAllowedError' }
    : { credentialId: id, prf: crypto.createHash('sha256').update(id).digest('base64') };
}

/** One list as it was shown. */
interface Shown {
  readonly title: string;
  readonly rows: string[];
  /** The rows with the lock of an entry's PIN (#639). */
  readonly withLock: string[];
  readonly said?: string;
}

interface Person {
  readonly w: Window;
  readonly s: Sinks;
  readonly lists: Shown[];
  /** Typed into the boxes, in order. */
  readonly types: (string | undefined)[];
  /** The start of the row pressed in each list, in order; a list with nothing queued is dismissed. */
  readonly picks: string[];
  /** Runs while a list is open, and at each report of a progress message; `cancelled`: the person pressed Cancel on it. */
  readonly during: { list: () => void; progress: () => void; cancelled: boolean };
}

const PLATFORM = process.platform;
afterEach(() => Object.defineProperty(process, 'platform', { value: PLATFORM, configurable: true }));

/** A person at a window over this disk. `own`: the Hello credentials this computer remembers as its own. */
function personAt(on: Disk, browser = new Browser(), platform = 'win32', own: readonly string[] = []): Person {
  const s = sinks();
  const types: (string | undefined)[] = [];
  const picks: string[] = [];
  const lists: Shown[] = [];
  const during = { list: (): void => undefined, progress: (): void => undefined, cancelled: false };
  const vscode = clickVscode(types, s);
  Object.assign(vscode.window as object, {
    showQuickPick: (rows: { label: string; iconPath?: unknown }[], options: { title: string; placeHolder?: string }) => {
      lists.push({ title: options.title, rows: rows.map(({ label }) => label), withLock: rows.filter(({ iconPath }) => iconPath !== undefined).map(({ label }) => label), said: options.placeHolder });
      during.list();
      const wanted = picks.shift();
      return Promise.resolve(wanted === undefined ? undefined : (rows.find(({ label }) => label.startsWith(wanted)) ?? assert.fail(`no row ${wanted} in ${JSON.stringify(rows)}`)));
    },
    withProgress: (_o: unknown, task: (p: unknown, t: unknown) => unknown) => task({ report: () => during.progress() }, { get isCancellationRequested() { return during.cancelled; }, onCancellationRequested: () => undefined }),
  });
  Object.assign(vscode, { Uri: { parse: (url: string) => url, joinPath: (...parts: string[]) => parts.join('/') }, extensions: { getExtension: () => ({ extensionUri: '' }) } });
  Object.assign(vscode.env as object, {
    openExternal: (url: string) => {
      void browser.visit(url);
      return Promise.resolve(true);
    },
  });
  const w = windowOver(on, s, vscode);
  const memory = new Map<string, unknown>([[`credSshManager.helloCredentials.${ACCOUNT}`, own]]);
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  w.hello.useHelloCredentials({ get: (key: string) => memory.get(key), update: (key: string, value: unknown) => Promise.resolve(void memory.set(key, value)) } as never);
  return { w, s, lists, types, picks, during };
}

const nodeOf = ({ w }: Person, id = ENTRY): TreeNode => w.storage.getNode(ACCOUNT, id) ?? assert.fail(`no ${id}`);
const depsOf = ({ w }: Person) => ({ storage: w.storage, accountId: ACCOUNT, refresh: () => undefined });
const open = ({ w }: Person, id = ENTRY) => w.admission.admit(w.storage, ACCOUNT, id, w.prompts.entryPinGate(w.storage, ACCOUNT, id, 'prod-db'));

async function idsIn(on: Disk): Promise<string[]> {
  const { password } = await heldIn(on.now());
  return ((JSON.parse(password ?? '{}') as { lock?: { keyWraps?: { id: string }[] } }).lock?.keyWraps ?? []).map(({ id }) => id);
}

/** The entry with these authenticators, and with a second entry beside it when `twin` is asked for: same PIN, same authenticators. */
async function entryWith(keys: readonly (typeof BLUE | typeof HELLO)[], twin = false): Promise<Saved> {
  const on = disk(await protectedEntry());
  const w = windowOver(on);
  for (const key of keys) {
    await add(w, key);
  }
  if (twin) {
    await w.storage.addNode(ACCOUNT, { id: 'e2', name: 'twin', type: 'entity', parentId: null, details: { ...credential('e2'), name: 'twin', pinProtected: true } });
    await w.storage.setPassword(ACCOUNT, 'e2', await w.storage.getPassword(ACCOUNT, ENTRY));
  }
  return on.now();
}

// ---- the door ----

test('an entry with a fingerprint asks how; a touch opens that one entry and no other, a touch that fails brings the list back, and the PIN is one row away', async () => {
  const browser = new Browser();
  const p = personAt(disk(await entryWith([HELLO, BLUE], true)), browser, 'win32', ['my-hello']);
  p.picks.push('This computer');
  assert.equal((await open(p)).kind, 'declined', 'nothing within reach holds the credential, and the second list was dismissed');
  const rows = ['This computer (Windows Hello)', 'Security key "Blue key"', 'Enter the PIN'];
  assert.deepEqual(p.lists.map((list) => list.rows), [rows, rows]);
  assert.deepEqual(p.lists[0].withLock, ['Enter the PIN']);
  assert.match(p.lists[1].said ?? '', /cancelled, ran out of time/);
  assert.equal(p.w.attempts.cooldownMs(ACCOUNT, ENTRY, Date.now()), 0);

  browser.holds.push({ id: 'my-hello', attachment: 'platform' });
  p.picks.push('This computer');
  assert.equal((await open(p)).kind, 'in');
  assert.deepEqual([typeof p.w.session.grantedOpener(ACCOUNT, ENTRY), p.w.session.grantedOpener(ACCOUNT, 'e2')], ['object', undefined], 'one touch opened more than was asked for');
  assert.deepEqual(browser.pages.map((page) => page.credentialIds), [['my-hello'], ['my-hello']], 'another credential was asked for');

  p.picks.push('Enter the PIN');
  p.types.push(PIN);
  assert.equal((await open(p, 'e2')).kind, 'in');
  assert.equal(p.s.boxes, 1);
});

test('only what can work on this computer is offered, and with nothing to offer the PIN box comes at once', async () => {
  const both = await entryWith([HELLO, BLUE]);
  const hello = await entryWith([HELLO]);
  const blueAndPin = ['Security key "Blue key"', 'Enter the PIN'];
  const cases: [string, Saved, string, string[], string[] | undefined][] = [
    ['not Windows', both, 'linux', ['my-hello'], blueAndPin],
    ['the Hello of another computer', both, 'win32', ['not-mine'], blueAndPin],
    ['only the Hello of another computer', hello, 'win32', [], undefined],
    ['no authenticator', await protectedEntry(), 'win32', ['my-hello'], undefined],
  ];
  for (const [name, saved, platform, own, rows] of cases) {
    const p = personAt(disk(saved), new Browser(), platform, own);
    await open(p);
    assert.deepEqual(p.lists.map((list) => list.rows), rows === undefined ? [] : [rows], name);
    assert.equal(p.s.boxes, rows === undefined ? 1 : 0, name);
  }
});

test('while the entry waits after wrong PINs the list has no PIN row; an entry saved in part without the fingerprint asks for the PIN and says why', async () => {
  const waiting = personAt(disk(await entryWith([BLUE])));
  for (let i = 0; i < waiting.w.attempts.FREE_TRIES; i += 1) {
    waiting.w.attempts.noteWrong(ACCOUNT, ENTRY, Date.now());
  }
  await open(waiting);
  assert.deepEqual(waiting.lists[0].rows, ['Security key "Blue key"']);
  assert.match(waiting.lists[0].title, /^Too many wrong PINs for "prod-db" — PIN again in \d+ s$/);

  const part = disk(await entryWith([BLUE]));
  const w = windowOver(part);
  await w.storage.setNotes(ACCOUNT, ENTRY, withKeyWraps((await w.storage.getNotes(ACCOUNT, ENTRY)) ?? assert.fail(), undefined));
  const p = personAt(part);
  await open(p);
  assert.deepEqual([p.lists.length, p.s.boxes], [0, 1]);
  assert.match(p.s.boxPrompts[0], /saved without the fingerprint/);
});

// ---- add ----

test('adding asks for the PIN also when the entry is open; a wrong PIN, a lock during the touch, or no answer changes nothing', async () => {
  const on = disk(await protectedEntry());
  const browser = new Browser();
  const p = personAt(on, browser);
  await openByPin(p.w);
  p.types.push('not-the-pin');
  await p.w.authenticators.addToEntry(nodeOf(p), depsOf(p));
  assert.deepEqual([p.s.boxes, browser.pages.length, p.lists.length], [1, 0, 0], 'a wrong PIN went on to the list');

  browser.during = () => p.w.session.forgetAllPins();
  p.types.push(PIN);
  p.picks.push('This computer');
  await p.w.authenticators.addToEntry(nodeOf(p), depsOf(p));
  assert.equal(browser.pages.length, 1);
  assert.match(await browser.heard[0], /^The vaults were locked/, 'the page still asked for a touch after the lock');
  assert.deepEqual(await idsIn(on), [], 'a vault locked during the touch got a fingerprint');
});

test('a second entry gets the authenticator that is in use already; a new one is registered under the entries\' own handle, with every known one excluded', async () => {
  const on = disk(await entryWith([HELLO, BLUE], true));
  const w = windowOver(on);
  await w.storage.addNode(ACCOUNT, { id: 'e3', name: 'third', type: 'entity', parentId: null, details: { ...credential('e3'), name: 'third' } });
  await w.storage.setPassword(ACCOUNT, 'e3', stored('third pw'));
  await w.pin.protectEntity(w.storage, ACCOUNT, 'e3', PIN);
  await w.storage.updateDetailsFields(ACCOUNT, 'e3', { pinProtected: true });
  for (const id of [ENTRY, 'e2']) {
    await w.storage.updateDetailsFields(ACCOUNT, id, { pinProtected: undefined }); // the mark can be lost; the sealed values still carry their keys
  }
  const browser = new Browser([{ id: 'blue', attachment: 'cross-platform' }, { id: 'my-hello', attachment: 'platform' }]);
  const p = personAt(on, browser); // this computer has forgotten which Hello credential is its own
  const addTo = async (...picks: string[]): Promise<void> => {
    p.types.push(PIN);
    p.picks.push(...picks);
    await p.w.authenticators.addToEntry(nodeOf(p, 'e3'), depsOf(p));
  };

  await addTo('Security key "Blue key"');
  assert.deepEqual(browser.pages.map(({ op, credentialIds }) => [op, credentialIds]), [['authenticate', ['blue']]]);
  assert.match(p.s.infos.join(), /"third" now opens with its PIN or with security key "Blue key"\./);

  await addTo('This computer');
  assert.deepEqual(browser.pages.slice(1).map(({ op, exclude }) => [op, [...exclude].sort()]), [['register', ['blue', 'my-hello']], ['authenticate', []]]);
  assert.deepEqual(p.w.hello.helloCredentialsHere(ACCOUNT), ['my-hello'], 'the credential Windows has already was not learned');
  assert.match(p.s.infos.join(), /with its PIN or with this computer \(Windows Hello\)\./);
  const [page] = browser.pages.slice(1);
  assert.deepEqual([page.attachment, page.userHandle], ['platform', crypto.createHash('sha256').update(`creds-for-devs/entry-user:${ACCOUNT}`).digest('base64url')]);

  p.types.push(PIN, 'Blue again');
  p.picks.push('Another security key');
  await p.w.authenticators.addToEntry(nodeOf(p, 'e3'), depsOf(p));
  assert.match(p.lists.at(-1)?.said ?? '', /in use for your entries already/);
  assert.equal(browser.holds.length, 2, 'a credential was replaced');
});

test('a vault locked while a list is open starts no browser step, at the door and in the Add command', async () => {
  const browser = new Browser([{ id: 'blue', attachment: 'cross-platform' }]);
  const p = personAt(disk(await entryWith([BLUE])), browser);
  p.during.list = () => p.w.session.forgetAllPins();
  p.picks.push('Security key', 'Security key');
  await open(p);
  p.types.push(PIN);
  await p.w.authenticators.addToEntry(nodeOf(p), depsOf(p));
  assert.deepEqual([p.lists.length, browser.pages.length], [2, 0]);
  assert.match(p.s.warnings.join(), /locked/);
});

test('a vault locked while a command still looks at the entry asks for nothing', async () => {
  const unprotect = (p: Person): Promise<void> => p.w.commands.unprotectEntry(nodeOf(p), depsOf(p));
  const commands: Record<string, (p: Person) => Promise<unknown>> = {
    'the door': (p) => open(p),
    'remove the keys': (p) => p.w.authenticators.removeFromEntry(nodeOf(p), depsOf(p)),
    'remove the protection': unprotect,
    'remove the protection, at its second look': unprotect,
    'add to the folder': (p) => p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p)),
  };
  for (const [name, command] of Object.entries(commands)) {
    const on = disk(await folderOf());
    await add(windowOver(on), BLUE);
    const p = personAt(on);
    const read = p.w.storage.getPassword.bind(p.w.storage);
    let quiet = name.endsWith('second look') ? 1 : 0;
    p.w.storage.getPassword = async (...given) => {
      const value = await read(...given);
      (quiet > 0 ? (): void => undefined : p.w.session.forgetAllPins)();
      quiet -= 1;
      return value;
    };
    const outcome = await command(p);
    assert.deepEqual([p.s.boxes, p.lists.length, p.s.modals.length], [0, 0, 0], name);
    assert.match(JSON.stringify([outcome, p.s.warnings]), /locked/, name);
  }
});

test('a vault locked while a question of any command is open ends it, is said once, and changes nothing', async () => {
  type Lock = () => void;
  const answering = (p: Person, lock: Lock, answers: readonly (string | undefined)[]): void => {
    const left = [...answers];
    p.types.shift = () => {
      (left.length === 1 ? lock : (): void => undefined)(); // while the last box is open
      return left.shift();
    };
  };
  const listOpen = (pick: string) => (p: Person, lock: Lock) => void ((p.during.list = lock), p.picks.push(pick));
  const question = (p: Person, lock: Lock, answer: string | undefined): void => void p.s.modalAnswers.push(() => (lock(), Promise.resolve(answer)));
  const commands: Record<string, (p: Person) => Promise<unknown>> = {
    door: async (p) => p.s.warnings.push(JSON.stringify(await open(p))),
    unprotect: (p) => p.w.commands.unprotectEntry(nodeOf(p), depsOf(p)),
    add: (p) => p.w.authenticators.addToEntry(nodeOf(p), depsOf(p)),
    remove: (p) => p.w.authenticators.removeFromEntry(nodeOf(p), depsOf(p)),
  };
  const moments: [keyof typeof commands, string, (p: Person, lock: Lock, browser: Browser) => void][] = [
    ['door', 'the list, a key chosen', listOpen('Security key')],
    ['door', 'the PIN box, a wrong PIN typed', (p, lock) => (p.picks.push('Enter the PIN'), answering(p, lock, ['wrong']))],
    ['unprotect', 'the list, a key chosen', listOpen('Security key')],
    ['unprotect', 'the list, the PIN chosen', listOpen('Enter the PIN')],
    ['unprotect', 'the question about previous versions', (p, lock) => (p.picks.push('Security key'), question(p, lock, 'Leave Them Sealed'))],
    ['unprotect', 'the browser step', (p, lock, browser) => void (p.picks.push('Security key'), p.s.modalAnswers.push('Leave Them Sealed'), (browser.during = lock))],
    ['unprotect', 'the PIN box', (p, lock) => (p.picks.push('Enter the PIN'), answering(p, lock, [PIN]))],
    ['remove', 'the PIN box, dismissed', (p, lock) => answering(p, lock, [undefined])],
    ['remove', 'the last question, dismissed', (p, lock) => (p.types.push(PIN), question(p, lock, undefined))],
    ['add', 'the name of a new key, dismissed', (p, lock) => (p.picks.push('Another security key'), answering(p, lock, [PIN, undefined]))],
    ['add', 'the question after a failed touch', (p, lock, browser) => void (p.types.push(PIN), p.picks.push('Security key'), (browser.holds.length = 0), question(p, lock, undefined))],
  ];
  const saved = await entryWith([BLUE]);
  for (const [command, moment, happens] of moments) {
    const on = disk(saved);
    const browser = new Browser([{ id: 'blue', attachment: 'cross-platform' }]);
    const p = personAt(on, browser);
    happens(p, () => p.w.session.forgetAllPins(), browser);
    await commands[command](p);
    const said = JSON.stringify(p.s.warnings);
    assert.equal(said.split('vaults were locked').length - 1, 1, `${command}, ${moment}: ${said}`);
    assert.deepEqual([on.copies.length, wrongOn(p, ENTRY)], [0, 0], `${command}, ${moment}: something was stored, or counted`);
  }
});

test('a name out of a stored header draws no icon, and a new key gets a name that can be told from the others', () => {
  assert.deepEqual(['$(check) Key', '$$(check) Key', '$$$$(check)'].map(plainName), ['(check) Key', '(check) Key', '(check)']);
  const known = ['Blue key'];
  assert.deepEqual([nameProblem(' ', known), nameProblem('Green key', known)], ['Type a name.', undefined]);
  assert.match(nameProblem('blue key ', known) ?? '', /already/);
  assert.match(nameProblem('x'.repeat(61), known) ?? '', /60/);
});

test('what an authenticator is asked with stays the same in every version: another input releases another secret, and every added key would stop working', () => {
  assert.equal(entryPrfInput('some-account').toString('hex'), '716fdf3560a0cd70a7350e01e2145b24982c536ac00002ce660f0e3e9da3b50c');
});

test('a known key that does not answer is never registered again by itself, and then not under the name of the one it has', async () => {
  const on = disk(await entryWith([BLUE]));
  const browser = new Browser();
  const p = personAt(on, browser);
  p.types.push(PIN, 'Green key');
  p.picks.push('Security key');
  p.s.modalAnswers.push('Try Again', 'Register Again');
  await p.w.authenticators.addToEntry(nodeOf(p), depsOf(p));
  assert.deepEqual(browser.pages.map(({ op }) => op), ['authenticate', 'authenticate', 'register']);
  assert.deepEqual(await idsIn(on), ['blue', 'new-key3']);
  p.w.session.forgetAllPins();
  await open(p); // dismissed: what the list shows is the point
  assert.deepEqual(p.lists.at(-1)?.rows, ['Security key "Blue key"', 'Security key "Green key"', 'Enter the PIN']);

  p.s.warnings.length = 0;
  p.types.push(PIN);
  p.picks.push('Security key'); // and the question whether to try again is dismissed
  await p.w.authenticators.addToEntry(nodeOf(p), depsOf(p));
  assert.equal(p.s.warnings.length, 1, 'what the question said was said again');
  assert.match(p.lists.at(-1)?.said ?? '', /cancelled, ran out of time/);
});

test('an entry with as many authenticators as are read refuses one more; ids that are none are never offered, the PIN box says why, and Remove takes them away', async () => {
  const on = disk(await entryWith([BLUE]));
  const w = windowOver(on);
  const password = (await w.storage.getPassword(ACCOUNT, ENTRY)) ?? assert.fail();
  const { wrap } = (JSON.parse(carried(password) ?? '') as { lock: { wrap: KeyWrap } }).lock;
  const key = await entryKeyByPin({ wrap }, ACCOUNT, PIN);
  const holding = async (ids: string[]): Promise<void> => {
    const items = ids.map((id) => wrapEntryKey(key, wrap, { accountId: ACCOUNT, entityId: ENTRY }, { ...BLUE, credentialId: id }, BLUE.prfSecret, 1));
    for (const [slot, value] of [['setPassword', password], ['setNotes', await w.storage.getNotes(ACCOUNT, ENTRY)]] as const) {
      await w.storage[slot](ACCOUNT, ENTRY, withKeyWraps(value ?? assert.fail(), items));
    }
  };
  const full = Array.from({ length: 32 }, (_one, i) => `key-${1000 + i}`);
  await holding(full);
  await assert.rejects(add(w, BLUE), /as many fingerprints and security keys as an entry can have \(32\)/);
  assert.deepEqual(await idsIn(on), full);

  const none = ['"><script>', 'x'.repeat(1365), 'A', 'AB']; // the last two are characters of base64url and no bytes in it
  await holding(none);
  const p = personAt(on);
  await open(p);
  assert.match(p.s.boxPrompts[0], /^This version cannot use the fingerprint or key/, 'the person was not told why only the PIN is asked');
  p.types.push(PIN);
  p.s.modalAnswers.push('Remove');
  await p.w.authenticators.removeFromEntry(nodeOf(p), depsOf(p));
  assert.deepEqual(await idsIn(on), [], 'what this version cannot use cannot be removed either');
});

// ---- remove ----

function whenOf(wanted: string): string {
  const { menus } = (JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { contributes: { menus: Record<string, { command: string; when: string }[]> } }).contributes;
  return menus['view/item/context'].find(({ command }) => command === wanted)?.when ?? assert.fail(`${wanted} is in no menu`);
}

test('the menu offers the removal on an entry that carries an authenticator, and on no other', async () => {
  const flags = loadWithVscode<typeof import('../entityFlags')>('../entityFlags', {});
  const { entityContextValue } = loadWithVscode<typeof import('../treeRowText')>('../treeRowText', {});
  const when = whenOf('credSshManager.removeAuthenticators');
  const patterns = [...when.matchAll(/viewItem =~ \/(.*?)\/(?= |$)/g)].map((found) => new RegExp(found[1]));
  assert.equal(patterns.length, 2);
  for (const [saved, offered] of [[await entryWith([BLUE]), true], [await protectedEntry(), false]] as const) {
    const { storage } = windowOver(disk(saved));
    const sets = { passwordIds: new Set<string>(), invalidConfigIds: new Set<string>(), urlIds: new Set<string>(), loginIds: new Set<string>(), waitingIds: new Set<string>(), authenticatorIds: new Set<string>() };
    await new flags.EntityFlagsRefresher(flags.entityFlagSource(storage), { historyById: new Map(), ...sets, refresh: () => undefined }, undefined, flags.authenticatorHint(storage)).refresh();
    const has = sets.authenticatorIds.has(flags.entityKey(ACCOUNT, ENTRY));
    const row = entityContextValue(storage.getNode(ACCOUNT, ENTRY)?.details, true, false, false, false, false, false, false, has);
    assert.equal(patterns.every((pattern) => pattern.test(row)), offered, row);
  }
});

test('after a removal the old key opens nothing in a new window and the PIN still does; a wrong PIN or a No keeps the key', async () => {
  const on = disk(await entryWith([HELLO, BLUE]));
  const p = personAt(on, new Browser(), 'win32', ['my-hello']);
  const remove = async (pin: string, answer?: string): Promise<void> => {
    p.types.push(pin);
    p.s.modalAnswers.splice(0, 9, answer);
    await p.w.authenticators.removeFromEntry(nodeOf(p), depsOf(p));
  };
  await openByPin(p.w); // the entry is open: its PIN is asked all the same
  await remove('not-the-pin', 'Remove');
  assert.deepEqual([p.s.boxes, p.s.modalDetails.length], [1, 0], 'an open entry was not asked for its PIN, or a wrong one led to the question');
  await remove(PIN, undefined);
  assert.deepEqual(await idsIn(on), ['my-hello', 'blue'], 'a wrong PIN or a No took them away');
  assert.match(p.s.modalDetails[0], /^This computer \(Windows Hello\) and "Blue key" will no longer open it\. The PIN stays\. Old backups still open with them\./);

  const [old] = [await heldIn(on.now())];
  await remove(PIN, 'Remove');
  assert.deepEqual(await idsIn(on), []);

  const later = personAt(on, new Browser([{ id: 'blue', attachment: 'cross-platform' }]), 'win32', ['my-hello']);
  later.types.push(PIN);
  assert.equal((await open(later)).kind, 'in');
  assert.deepEqual([later.lists.length, later.s.boxes], [0, 1]);
  // Its item put back by hand opens nothing: the values are under a new key.
  const items = (JSON.parse(old.password ?? '') as { lock: { keyWraps: never } }).lock.keyWraps;
  for (const [get, set] of [['getPassword', 'setPassword'], ['getNotes', 'setNotes']] as const) {
    await later.w.storage[set](ACCOUNT, ENTRY, withKeyWraps((await later.w.storage[get](ACCOUNT, ENTRY)) ?? assert.fail(), items));
  }
  assert.equal(await later.w.openers.releasedKey(later.w.storage, ACCOUNT, ENTRY, 'blue', BLUE.prfSecret), undefined);
});

test('the protection comes off with a touch; a kept version from before the key is named first, with the PIN as the way to open it too', async () => {
  const start = await entryWith([BLUE]); // its kept version is from before the key
  const run = async (picks: string[], answers: string[], types: string[], during?: (p: Person) => void): Promise<{ p: Person; browser: Browser; on: Disk }> => {
    const on = disk(start);
    const browser = new Browser([{ id: 'blue', attachment: 'cross-platform' }]);
    const p = personAt(on, browser);
    browser.during = () => during?.(p);
    p.picks.push(...picks);
    p.s.modalAnswers.push(...answers);
    p.types.push(...types);
    await p.w.commands.unprotectEntry(nodeOf(p), depsOf(p));
    return { p, browser, on };
  };
  const plain = async (on: Disk): Promise<boolean[]> => {
    const { password, kept } = await heldIn(on.now());
    return [password === 'hunter2', carried(kept[0].secrets.password) === 'older pw'];
  };

  const byTouch = await run(['Security key'], ['Leave Them Sealed'], []);
  assert.deepEqual([await plain(byTouch.on), byTouch.p.s.boxes], [[true, false], 0]);
  assert.match(byTouch.p.s.modals[0], /hold 1 value that the fingerprint or security key does not open\. Only the PIN it was saved under does\./);
  assert.match(byTouch.p.s.infos.join(), /sealed under the PIN it was saved with/);

  const byPin = await run(['Security key'], ['Type the PIN Too'], [PIN]);
  assert.deepEqual([await plain(byPin.on), byPin.browser.pages.length], [[true, true], 0], 'the PIN opens all of it, without a touch');

  const locked = await run(['Security key'], ['Leave Them Sealed'], [], ({ w }) => w.session.forgetAllPins());
  assert.deepEqual([await plain(locked.on), await idsIn(locked.on)], [[false, false], ['blue']], 'a vault locked during the touch lost its protection');
});

// ---- a folder ----

/** A folder with `prod-db` and `twin` under one PIN, `odd` under another, and one entry without a PIN. */
let folder: Promise<Saved> | undefined;
function folderOf(): Promise<Saved> {
  folder ??= (async () => {
    const on = disk(await entryWith([], true));
    const { storage, pin } = windowOver(on);
    await storage.addNode(ACCOUNT, { id: 'f', name: 'Servers', type: 'folder', parentId: null });
    for (const id of [ENTRY, 'e2']) {
      await storage.updateNodeFields(ACCOUNT, id, { parentId: 'f' });
    }
    for (const id of ['odd', 'free']) {
      await storage.addNode(ACCOUNT, { id, name: id, type: 'entity', parentId: 'f', details: { ...credential(id), name: id } });
      await storage.setPassword(ACCOUNT, id, stored(`${id} pw`));
    }
    await pin.protectEntity(storage, ACCOUNT, 'odd', 'the odd pin');
    await storage.updateDetailsFields(ACCOUNT, 'odd', { pinProtected: true });
    return on.now();
  })();
  return folder;
}

async function enrolledIn({ w }: Person): Promise<string[]> {
  const has = await Promise.all([ENTRY, 'e2', 'odd', 'free'].map(async (id) => ((await w.openers.carriesAuthenticator(w.storage, ACCOUNT, id)) ? [id] : [])));
  return has.flat();
}

const wrongOn = ({ w }: Person, id: string): number => {
  // How many wrong attempts stand on the entry: the free ones that are left until it has to wait.
  let more = 0;
  while (w.attempts.cooldownMs(ACCOUNT, id, Date.now()) === 0) {
    w.attempts.noteWrong(ACCOUNT, id, Date.now());
    more += 1;
  }
  return w.attempts.FREE_TRIES - more;
};

test('one touch adds the authenticator to every entry of a folder whose PIN was typed; a PIN that opens some charges nobody, and a wrong one only the rest', async () => {
  const browser = new Browser();
  const p = personAt(disk(await folderOf()), browser);
  p.types.push(PIN, 'nobody has it', undefined);
  p.picks.push('This computer');
  await p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p));
  assert.deepEqual([await enrolledIn(p), browser.pages.length], [[ENTRY, 'e2'], 1]);
  assert.match(p.s.boxPrompts[1], /^The PIN you typed opens 2 of the 3 protected entries here\. Type the PIN of "odd", or press Escape/);
  assert.match(p.s.infos.join(), /^Added to 2 entries in "Servers"\. "odd" was skipped: its PIN was not typed\.$/);
  assert.equal(p.w.session.grantedOpener(ACCOUNT, 'e2'), undefined, 'adding opened an entry nobody asked to open');
  assert.deepEqual([wrongOn(p, 'odd'), wrongOn(p, 'e2')], [1, 0]);
});

test('a vault locked while a folder asks for its PINs ends the command: no list, no browser, no guess counted', async () => {
  for (const second of [undefined, 'nobody has it']) {
    const browser = new Browser();
    const p = personAt(disk(await folderOf()), browser);
    p.types.push(PIN, second);
    const shift = p.types.shift.bind(p.types);
    p.types.shift = () => {
      if (p.types.length === 1) {
        p.w.session.forgetAllPins(); // locked while the second box is open
      }
      return shift();
    };
    await p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p));
    assert.deepEqual([p.s.boxes, p.lists.length, browser.pages.length], [2, 0, 0], String(second));
    assert.match(p.s.warnings.join(), /locked/);
    assert.equal(wrongOn(p, 'odd'), 0);
  }
});

test('a vault locked while a folder\'s PIN is being checked counts no wrong PIN', async () => {
  const p = personAt(disk(await folderOf()));
  p.types.push('nobody has it');
  let reports = 0;
  p.during.progress = () => {
    reports += 1;
    (reports === 2 ? p.w.session.forgetAllPins : (): void => undefined)();
  };
  await p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p));
  assert.equal(reports, 2);
  assert.match(p.s.warnings.join(), /locked/);
  assert.deepEqual([ENTRY, 'e2', 'odd'].map((id) => wrongOn(p, id)), [0, 0, 0]);
});

test('a folder\'s PIN check that the person cancels counts a wrong PIN on the entries it had tried, or a cancel would make guesses free', async () => {
  const browser = new Browser();
  const p = personAt(disk(await folderOf()), browser);
  p.types.push('nobody has it');
  let reports = 0;
  p.during.progress = () => {
    reports += 1;
    p.during.cancelled = reports === 2; // pressed while the second entry is about to be tried
  };
  await p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p));
  const wrong = [ENTRY, 'e2', 'odd'].map((id) => wrongOn(p, id));
  assert.deepEqual(wrong, [1, 0, 0], 'the first was tried, the others were not');
  assert.deepEqual([p.lists.length, browser.pages.length], [0, 0]);
});

test('a lock in the middle of a folder run stops it with the count, and running it again does the rest', async () => {
  const on = disk(await folderOf());
  const browser = new Browser();
  const p = personAt(on, browser);
  const run = async (): Promise<void> => {
    p.types.push(PIN, 'the odd pin');
    p.picks.push('This computer');
    await p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p));
  };
  const store = p.w.storage.setPassword.bind(p.w.storage);
  p.w.storage.setPassword = async (...args) => {
    await store(...args);
    p.w.session.forgetAllPins(); // the vault locks while the first entry is written
  };
  await run();
  assert.match(p.s.infos.join(), /^Stopped: the vault was locked\. Added to 1 of 3 entries in "Servers"\. Run the command again for the rest\.$/);

  p.w.storage.setPassword = store;
  await run();
  assert.match(p.s.infos[1], /^Added to 2 entries in "Servers"\. 1 entry had it already\.$/);
  assert.deepEqual(await enrolledIn(p), [ENTRY, 'e2', 'odd']);
});

test('an entry that holds another entry\'s values does not have the authenticator already: the folder run gives it its own', async () => {
  const on = disk(await folderOf());
  const browser = new Browser();
  const p = personAt(on, browser);
  const run = async (): Promise<void> => {
    p.types.push(PIN, undefined);
    p.picks.push('This computer');
    await p.w.authenticators.AUTHENTICATOR_COMMANDS['credSshManager.addAuthenticatorToFolder'](nodeOf(p, 'f'), depsOf(p));
  };
  await run();
  for (const slot of ['Notes', 'Password'] as const) {
    await p.w.storage[`set${slot}`](ACCOUNT, 'e2', await p.w.storage[`get${slot}`](ACCOUNT, ENTRY));
  }
  await run();
  assert.match(p.s.infos[1], /^Added to 1 entry in "Servers"\. 1 entry had it already\./);
});

// ---- the PIN ----

test('the PIN typed for these commands is written nowhere, and what the browser released is zeroed', async () => {
  const on = disk(await protectedEntry());
  const p = personAt(on);
  p.types.push(PIN);
  p.picks.push('This computer');
  await p.w.authenticators.addToEntry(nodeOf(p), depsOf(p));
  p.picks.push('This computer');
  assert.equal((await open(p)).kind, 'in');
  await (await savingWriter(p.w)).setNotes(ACCOUNT, ENTRY, 'edited');
  assert.equal((await textsIn(on.now())).notes, 'edited');
  const everything = [everWritten(on), JSON.stringify([p.s, p.lists])].join('\n');
  for (const form of [PIN, Buffer.from(PIN).toString('base64').replace(/=+$/, ''), Buffer.from(PIN).toString('hex')]) {
    assert.ok(!everything.includes(form), 'the PIN was written somewhere');
  }

  const { withReleased } = loadWithVscode<typeof import('../entryCeremony')>('../entryCeremony', {});
  const secret = Buffer.alloc(32, 7);
  await assert.rejects(withReleased({ credentialId: 'x', secret }, () => Promise.reject(new Error('stopped'))), /stopped/);
  assert.ok(secret.every((byte) => byte === 0));
});
