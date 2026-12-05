import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { EntityFlagsRefresher, EntityFlagSource, EntityFlagTarget, entityKey } from '../entityFlags';
import { lockSecret } from '../secretEnvelope';
import { stored } from '../storedSecret';
import { entityContextValue } from '../treeRowText';
import { EntityMetadata } from '../types';
import { loadWithVscode } from './vscodeStub';

/**
 * Issue #242 — *Copy Login* on a row that has a login. Two places hold one: the plain `user` of an SSH or VPN
 * record (on the row already) and a credential's login, which lives in the keychain beside its URL and reaches the
 * row the way `:url` does — from the flag walk. These pin the token, the walk, the manifest and the click.
 */

const base: EntityMetadata = { id: 'e1', name: 'e1', isSshEnabled: false };
const ssh = (user: string | undefined): EntityMetadata => ({ ...base, kind: 'ssh', isSshEnabled: true, host: 'h.example.com', user });
const credential = (id: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => ({ id, name: id, isSshEnabled: false, kind: 'credential', ...extra });

// ---------- the row's token ----------

test('a row with a plain login wears :login; an empty, blank or missing one does not', () => {
  assert.match(entityContextValue(ssh('deploy'), false), /:login(:|$)/);
  assert.doesNotMatch(entityContextValue(ssh(undefined), false), /:login/);
  assert.doesNotMatch(entityContextValue(ssh(''), false), /:login/);
  assert.doesNotMatch(entityContextValue(ssh('   '), false), /:login/);
});

test('a VPN entry keeps its login in the same field and wears the same token', () => {
  assert.match(entityContextValue({ ...base, kind: 'vpn', isVpn: true, user: 'me' }, false), /:login(:|$)/);
});

test('a credential wears :login exactly when the walk said so', () => {
  assert.match(entityContextValue(credential('c'), true, false, false, false, false, true), /:pwd:login/);
  assert.doesNotMatch(entityContextValue(credential('c'), true, false, false, false, false, false), /:login/);
  assert.doesNotMatch(entityContextValue(credential('c'), true), /:login/);
});

// ---------- the flag walk ----------

interface Entry {
  details: EntityMetadata;
  fields?: string;
}

function walk(entries: Record<string, Entry>): { target: EntityFlagTarget; walker: EntityFlagsRefresher; reads: string[] } {
  const reads: string[] = [];
  const target: EntityFlagTarget = {
    historyById: new Map(),
    passwordIds: new Set(),
    urlIds: new Set(),
    loginIds: new Set(),
    invalidConfigIds: new Set(),
    waitingIds: new Set<string>(),
    refresh: () => undefined,
  };
  const source: EntityFlagSource = {
    getAccounts: () => [{ accountId: 'acc' }],
    getNodes: () => Object.entries(entries).map(([id, e]) => ({ id, type: 'entity' as const, details: e.details })),
    getHistory: () => Promise.resolve([]),
    getConfigBody: () => Promise.resolve(undefined),
    getFieldsRaw: (_a, id) => {
      reads.push(id);
      return Promise.resolve(stored(entries[id]?.fields));
    },
    getPassword: () => Promise.resolve(undefined),
  };
  return { target, walker: new EntityFlagsRefresher(source, target), reads };
}

async function loginIdsOf(entries: Record<string, Entry>): Promise<{ ids: string[]; reads: string[] }> {
  const w = walk(entries);
  await w.walker.refresh();
  return { ids: [...w.target.loginIds], reads: w.reads };
}

test('a credential with a stored login is flagged; one without is not', async () => {
  const { ids } = await loginIdsOf({
    has: { details: credential('has'), fields: JSON.stringify({ login: 'me@example.com' }) },
    urlOnly: { details: credential('urlOnly'), fields: JSON.stringify({ url: 'https://x.example' }) },
    none: { details: credential('none') },
  });
  assert.deepEqual(ids, [entityKey('acc', 'has')]);
});

test('a PIN-protected credential is flagged unread, and a sealed record is flagged even with its mark lost', async () => {
  const sealed = await lockSecret(JSON.stringify({ login: 'me' }), 'acc', '1234');
  const { ids, reads } = await loginIdsOf({
    marked: { details: credential('marked', { pinProtected: true }) },
    envelope: { details: credential('envelope'), fields: sealed },
  });
  assert.deepEqual(ids.sort(), [entityKey('acc', 'envelope'), entityKey('acc', 'marked')]);
  assert.deepEqual(reads, ['envelope'], 'the marked one is not read at all; the other is read once, for both hints');
});

test('only credentials are read for a login — the other kinds carry theirs on the record', async () => {
  const { ids, reads } = await loginIdsOf({ host: { details: ssh('deploy'), fields: JSON.stringify({ login: 'x' }) } });
  assert.deepEqual(ids, []);
  assert.deepEqual(reads, []);
});

// ---------- the manifest ----------

interface MenuItem {
  readonly command: string;
  readonly when?: string;
  readonly group?: string;
}

const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8')) as {
  contributes: { commands: { command: string; title: string; category?: string }[]; menus: Record<string, MenuItem[]> };
};

test('the manifest contributes Copy Login, and the tree offers it exactly on a :login row, beside Copy Password', () => {
  const command = manifest.contributes.commands.find((c) => c.command === 'credSshManager.copyLogin');
  assert.equal(command?.title, 'Copy Login');
  assert.equal(command?.category, 'CredsForDevs');
  const items = manifest.contributes.menus['view/item/context'].filter((m) => m.command === 'credSshManager.copyLogin');
  assert.equal(items.length, 1, 'exactly one tree-row menu item');
  assert.equal(items[0].when, 'view == credSshManagerView && viewItem =~ /:login/');
  const password = manifest.contributes.menus['view/item/context'].find((m) => m.command === 'credSshManager.copyPassword');
  assert.equal(items[0].group, password?.group, 'in the same group, next to Copy Password');
});

test('Copy Login is hidden from the palette — it acts on the row somebody right-clicked', () => {
  const hidden = manifest.contributes.menus.commandPalette.find((m) => m.command === 'credSshManager.copyLogin');
  assert.equal(hidden?.when, 'false');
});

// ---------- the click ----------

interface World {
  vscode: Record<string, unknown>;
  clip: string[];
  infos: string[];
  warnings: string[];
}

function world(): World {
  const w: World = { vscode: {}, clip: [], infos: [], warnings: [] };
  w.vscode = {
    env: { clipboard: { writeText: (text: string) => { w.clip.push(text); return Promise.resolve(); } } },
    window: {
      showInformationMessage: (text: string) => { w.infos.push(text); return Promise.resolve(undefined); },
      showWarningMessage: (text: string) => { w.warnings.push(text); return Promise.resolve(undefined); },
    },
  };
  return w;
}

type CopyLogin = typeof import('../copyLogin');

/** `admit` answers what the test says; `openedText` UNSEALS a `SEALED:` value, so a path that skipped it would copy the wrapper. */
function load(w: World, admission: unknown = { kind: 'in', released: [], conflicts: [] }): CopyLogin {
  return loadWithVscode<CopyLogin>('../copyLogin', w.vscode, {
    './pinAdmission': {
      admit: () => Promise.resolve(admission),
      openedText: (value: string | undefined) => Promise.resolve(value?.replace(/^SEALED:/, '')),
    },
  });
}

/** The storage a click reads: the keychain's fields, and the STORED node (what a sync may have changed since the row was drawn). */
const keychain = (fields: string | undefined, storedNode?: EntityMetadata): never =>
  ({ getFieldsRaw: () => Promise.resolve(fields), getNode: () => (storedNode === undefined ? undefined : { details: storedNode }) }) as never;

test('an SSH entry copies its plain login without opening the keychain', async () => {
  const w = world();
  const never = { getFieldsRaw: () => Promise.reject(new Error('the keychain must not be read for a plain login')), getNode: () => undefined } as never;
  assert.equal(await load(w).copyEntryLogin(never, 'acc', ssh(' deploy ')), true);
  assert.deepEqual(w.clip, ['deploy']);
  assert.deepEqual(w.infos, ['Login of "e1" copied.']);
});

test('a credential copies the login from its stored record', async () => {
  const w = world();
  const done = await load(w).copyEntryLogin(keychain(JSON.stringify({ login: 'me@example.com', url: 'https://x.example' })), 'acc', credential('site'));
  assert.equal(done, true);
  assert.deepEqual(w.clip, ['me@example.com']);
});

test('a PIN-protected credential asks first, and copies the OPENED login — never the wrapper', async () => {
  const w = world();
  const done = await load(w).copyEntryLogin(keychain(`SEALED:${JSON.stringify({ login: 'me' })}`), 'acc', credential('site', { pinProtected: true }));
  assert.equal(done, true);
  assert.deepEqual(w.clip, ['me']);
});

test('a declined PIN copies nothing and says nothing more; a wrong PIN shows the gate\'s own reason', async () => {
  const declined = world();
  assert.equal(await load(declined, { kind: 'declined' }).copyEntryLogin(keychain(JSON.stringify({ login: 'me' })), 'acc', credential('s', { pinProtected: true })), false);
  assert.deepEqual([declined.clip, declined.infos, declined.warnings], [[], [], []]);

  const refused = world();
  const gate = { kind: 'refused', reason: 'That PIN does not open "s".' };
  assert.equal(await load(refused, gate).copyEntryLogin(keychain(JSON.stringify({ login: 'me' })), 'acc', credential('s', { pinProtected: true })), false);
  assert.deepEqual(refused.clip, []);
  assert.deepEqual(refused.warnings, ['That PIN does not open "s".']);
});

test('an entry that turns out to have no login says so instead of copying nothing', async () => {
  const w = world();
  assert.equal(await load(w).copyEntryLogin(keychain(JSON.stringify({ url: 'https://x.example' })), 'acc', credential('site')), false);
  assert.deepEqual(w.clip, []);
  assert.deepEqual(w.warnings, ['"site" has no login.']);
});

test('a user a sync changed since the row was drawn: the STORED one is copied, not the element\'s', async () => {
  const w = world();
  assert.equal(await load(w).copyEntryLogin(keychain(undefined, ssh('after-sync')), 'acc', ssh('before-sync')), true);
  assert.deepEqual(w.clip, ['after-sync']);
});

test('a login a sync removed is not copied from the stale element; the entry says it has none', async () => {
  const w = world();
  assert.equal(await load(w).copyEntryLogin(keychain(undefined, ssh(undefined)), 'acc', ssh('before-sync')), false);
  assert.deepEqual(w.clip, []);
  assert.deepEqual(w.warnings, ['"e1" has no login.']);
});

// ---------- what the PIN box says ----------

type OpenSite = typeof import('../openSite');

/** The PIN door is the real `entryFieldsDoor`; `admitEntry` is the stand-in that records what it was asked. */
function pinSpy(): { asked: unknown[][]; mocks: Record<string, unknown> } {
  const asked: unknown[][] = [];
  const mocks = {
    './pinPrompt': { admitEntry: (...args: unknown[]) => { asked.push(args); return Promise.resolve({}); } },
    './pinAdmission': { openedText: (value: string | undefined) => Promise.resolve(value) },
  };
  return { asked, mocks };
}

test('Copy Login names what OK will do in the PIN box; Open Site in Browser\'s box is left exactly as it was', async () => {
  const fields = JSON.stringify({ login: 'me', url: 'https://x.example' });
  const copy = pinSpy();
  const w = world();
  await loadWithVscode<CopyLogin>('../copyLogin', w.vscode, copy.mocks).copyEntryLogin(keychain(fields), 'acc', credential('site'));
  assert.equal(copy.asked.length, 1);
  assert.deepEqual(copy.asked[0]?.slice(1), ['acc', 'site', 'site', 'copy its login']);

  const site = pinSpy();
  const opened = { env: { openExternal: () => Promise.resolve(true) }, Uri: { parse: (value: string) => ({ value }) }, window: { showWarningMessage: () => Promise.resolve(undefined) } };
  await loadWithVscode<OpenSite>('../openSite', opened, site.mocks).openEntrySite(keychain(fields), 'acc', credential('site'));
  assert.equal(site.asked.length, 1);
  assert.deepEqual(site.asked[0]?.slice(1, 4), ['acc', 'site', 'site']);
  assert.equal(site.asked[0]?.[4], undefined, 'no purpose: the prompt is byte-identical');
});
