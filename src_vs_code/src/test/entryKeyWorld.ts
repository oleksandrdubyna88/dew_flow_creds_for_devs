import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import type { SettledPin } from '../pinOnCreate';
import type { Revision } from '../revisionHistory';
import type { StorageManager } from '../storageManager';
import { carried, stored } from '../storedSecret';
import type { EntityFormOptions, EntityFormValues } from '../entityFormShape';
import { EntityMetadata } from '../types';
import { ACCOUNT, Sinks, clickVscode, seedEntry, sinks } from './pinWorld';
import { openedBy1352 } from './released1352';
import { loadEachWithVscode } from './vscodeStub';

/**
 * A protected entry, its authenticators and the windows over it, with the real crypto and the real `StorageManager` (#290).
 *
 * <p>A {@link Disk} keeps a copy of everything after EVERY single write, to the keychain and to the memento. Stopping a
 * process after write number n leaves exactly copy number n, so "interrupted anywhere" is a walk over the copies.</p>
 */

export const ENTRY = 'e1';
export const AT = { accountId: ACCOUNT, entityId: ENTRY, entryName: 'prod-db' };
/** Long and odd on purpose: the PIN test looks for it in everything that was ever written. */
export const PIN = 'pin-7351-swordfish';

/** What is on the computer at one moment. */
export interface Saved {
  readonly secrets: ReadonlyMap<string, string>;
  readonly state: ReadonlyMap<string, unknown>;
}

export interface Disk {
  readonly memento: object;
  readonly keychain: object;
  /** The copy after each write, oldest first. */
  readonly copies: Saved[];
  now(): Saved;
}

export function disk(from: Saved = { secrets: new Map(), state: new Map() }): Disk {
  const secrets = new Map(from.secrets);
  const state = new Map(from.state);
  const copies: Saved[] = [];
  const now = (): Saved => ({ secrets: new Map(secrets), state: new Map(state) });
  const wrote = (): Promise<void> => {
    copies.push(now());
    return Promise.resolve();
  };
  return {
    copies,
    now,
    memento: {
      get: (key: string, fallback?: unknown): unknown => (state.has(key) ? state.get(key) : fallback),
      update: (key: string, value: unknown): Promise<void> => {
        state.set(key, value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
        return wrote();
      },
    },
    keychain: {
      keys: () => [...secrets.keys()],
      get: (key: string) => Promise.resolve(secrets.get(key)),
      store: (key: string, value: string) => {
        secrets.set(key, value);
        return wrote();
      },
      delete: (key: string) => {
        secrets.delete(key);
        return wrote();
      },
      onDidChange: () => ({ dispose: (): void => undefined }),
    },
  };
}

const MODULES = ['storageManager', 'entryOpeners', 'pinAdmission', 'pinSession', 'pinAttempts', 'entityPin', 'restoreVersion', 'sealingAtWrite', 'entryWriter', 'historyPin', 'historyHeal', 'pinGate', 'entryHeader', 'pinPrompt', 'helloCredentials', 'authenticatorCommands', 'pinCommands', 'entityEditCommands', 'envCollectionRef'] as const;

/** One VS Code window: its own module graph, so its own memory of what it opened, over a disk it may share. */
export interface Window {
  readonly storage: StorageManager;
  readonly openers: typeof import('../entryOpeners');
  readonly admission: typeof import('../pinAdmission');
  readonly session: typeof import('../pinSession');
  readonly attempts: typeof import('../pinAttempts');
  readonly pin: typeof import('../entityPin');
  readonly restore: typeof import('../restoreVersion');
  readonly sealing: typeof import('../sealingAtWrite');
  readonly writer: typeof import('../entryWriter');
  readonly history: typeof import('../historyPin');
  readonly heal: typeof import('../historyHeal');
  readonly gates: typeof import('../pinGate');
  readonly header: typeof import('../entryHeader');
  readonly prompts: typeof import('../pinPrompt');
  readonly hello: typeof import('../helloCredentials');
  readonly authenticators: typeof import('../authenticatorCommands');
  readonly commands: typeof import('../pinCommands');
  readonly edit: typeof import('../entityEditCommands');
  /** What the person does in the Edit form: it is given what the form shows, and answers what is saved. */
  readonly form: { answer: (shown: EntityFormOptions) => EntityFormValues | undefined };
  /** Everything this window said to the person. */
  readonly said: () => string;
  /** The status bar's work: the background sealing of kept versions. */
  readonly background: readonly { readonly work: Thenable<unknown> | undefined }[];
}

/** `s` and `person`: what the window says, and the parts of `vscode` a person answers — for the tests that click. */
export function windowOver(on: Disk, s: Sinks = sinks(), person: Record<string, unknown> = clickVscode([], s)): Window {
  const form: Window['form'] = { answer: () => undefined };
  const mocks = { './entityFormPanel': { showEntityForm: (shown: EntityFormOptions) => Promise.resolve(form.answer(shown)) } };
  const [manager, openers, admission, session, attempts, pin, restore, sealing, writer, history, heal, gates, header, prompts, hello, authenticators, commands, edit, env] = loadEachWithVscode(MODULES.map((name) => `../${name}`), person, mocks);
  (env as typeof import('../envCollectionRef')).setEnvCollection({ replace: () => undefined, delete: () => undefined } as never);
  const { StorageManager: Manager } = manager as typeof import('../storageManager');
  const storage = new Manager(on.memento as never, on.keychain as never);
  return { storage, openers, admission, session, attempts, pin, restore, sealing, writer, history, heal, gates, header, prompts, hello, authenticators, commands, edit, form, background: s.statusBar, said: () => JSON.stringify([s.infos, s.warnings, s.errors, s.statusBar.map(({ text }) => text)]) } as Window;
}

/** An authenticator: it releases one secret per input, as WebAuthn PRF does. */
export interface Key {
  readonly credentialId: string;
  readonly label: string;
  readonly rpId: string;
  readonly prfSecret: Buffer;
}

export function authenticator(name: string): Key {
  return { credentialId: name, label: `label of ${name}`, rpId: 'localhost', prfSecret: crypto.createHash('sha256').update(name).digest() };
}

export const credential = (id = ENTRY): EntityMetadata => ({ id, name: 'prod-db', isSshEnabled: false, kind: 'credential' }) as EntityMetadata;

/** Two live values and one kept version, under {@link PIN} — the state *Protect with a PIN…* leaves. Made once: scrypt is slow. */
let made: Promise<Saved> | undefined;
export function protectedEntry(): Promise<Saved> {
  made ??= (async () => {
    const on = disk();
    const w = windowOver(on);
    await seedEntry(w.storage, credential(), { notes: 'a note', password: 'hunter2' });
    await w.storage.recordRevision(ACCOUNT, ENTRY, { at: 1, name: 'prod-db', details: credential(), secrets: { password: stored('older pw') } } as Revision);
    await w.pin.protectEntity(w.storage, ACCOUNT, ENTRY, PIN);
    await w.history.protectHistory(w.storage, ACCOUNT, ENTRY, PIN);
    await w.storage.updateDetailsFields(ACCOUNT, ENTRY, { pinProtected: true });
    return on.now();
  })();
  return made;
}

/** The same with one authenticator, `notebook`. */
let enrolled: Promise<Saved> | undefined;
export function enrolledEntry(): Promise<Saved> {
  enrolled ??= (async () => {
    const on = disk(await protectedEntry());
    await add(windowOver(on), authenticator('notebook'));
    return on.now();
  })();
  return enrolled;
}

export async function typed(w: Window, pin = PIN): Promise<import('../entryOpeners').TypedPin> {
  const checked = await w.openers.checkTypedPin(w.storage, AT, pin, w.session.pinEpoch());
  assert.equal(checked.kind, 'checked', checked.kind === 'checked' ? '' : checked.reason);
  return checked.kind === 'checked' ? checked.typed : assert.fail('not reached');
}

export async function add(w: Window, key: Key): Promise<readonly string[]> {
  const done = await w.openers.addAuthenticator(w.storage, await typed(w), key);
  return done.kind === 'done' ? done.dropped : assert.fail(done.reason);
}

export async function removeAll(w: Window): Promise<void> {
  const done = await w.openers.removeAuthenticators(w.storage, await typed(w));
  assert.equal(done.kind, 'done');
}

/** The door, opened with an authenticator — as `entryWays` hands it over. A PIN box here fails the test. */
export function touch(w: Window, key: Key, entityId = ENTRY, during: () => void = () => undefined): import('../pinGate').PinGate {
  return {
    accountId: ACCOUNT,
    entityId,
    entryName: 'prod-db',
    ask: () => assert.fail('the PIN was asked'),
    ways: () =>
      Promise.resolve({
        choose: async () => {
          const released = await w.openers.releasedKey(w.storage, ACCOUNT, entityId, key.credentialId, key.prfSecret);
          during();
          return released ?? w.gates.NOT_ITS_KEY;
        },
      }),
  };
}

export const openByTouch = (w: Window, key: Key): Promise<import('../pinAdmission').Admission> => w.admission.admit(w.storage, ACCOUNT, ENTRY, touch(w, key));
export const openByPin = (w: Window, pin = PIN): Promise<import('../pinAdmission').Admission> =>
  w.admission.admit(w.storage, ACCOUNT, ENTRY, { ...AT, ask: () => Promise.resolve(pin) });

const OPENED = { locked: true, marked: true, held: true };
const WORDS = { waited: 'this form', nothing: 'Nothing was saved.', again: 'Again.', purpose: 'save it' };

/** The writer a save takes now: sealed under what this window opened the entry with, and never by asking. */
export async function savingWriter(w: Window): Promise<import('../entryWriter').EntryWriter> {
  const gate = w.gates.silentPinGate(ACCOUNT, ENTRY, 'prod-db');
  const sealing = await w.sealing.sealingAtWrite(w.storage, gate, OPENED, WORDS, (reason) => assert.fail(reason), { adds: true, choose: () => assert.fail('a first PIN was asked') });
  assert.equal(sealing.kind, 'sealed', 'the save has nothing to seal with');
  return sealing.kind === 'sealed' ? w.writer.writerFor(w.storage, ACCOUNT, ENTRY, sealing, {} as never) : assert.fail('not reached');
}

/** A save by an installed 1.35.2 on another computer or window: its own key, wrapped by the PIN alone. */
export async function savedByOldVersion(w: Window, slot: 'setNotes' | 'setPassword', value: string): Promise<void> {
  await w.writer.writerForNew(w.storage, ACCOUNT, 'scratch', { kind: 'pin', pin: PIN } satisfies SettledPin).setNotes(ACCOUNT, 'scratch', value);
  const sealed = await w.storage.getNotes(ACCOUNT, 'scratch');
  await w.storage.setNotes(ACCOUNT, 'scratch', undefined);
  await w.storage[slot](ACCOUNT, ENTRY, sealed ?? assert.fail('nothing was sealed'));
}

// ---- what a person has at some moment ----

const read = new Map<string, Promise<string>>();
/** Opened the way the released 1.35.2 does it, with the PIN alone; a value in the clear is itself. Throws when it does not open. */
export function withPin(raw: string, pin = PIN): Promise<string> {
  const key = `${pin}\u0000${raw}`;
  const known = read.get(key) ?? (/^\{"v":1,("woven":true,)?"lock"/.test(raw) ? openedBy1352(raw, ACCOUNT, pin) : Promise.resolve(raw));
  read.set(key, known);
  return known;
}

export interface Held {
  readonly notes: string | undefined;
  readonly password: string | undefined;
  readonly kept: readonly Revision[];
}

/** The entry's stored strings in one copy of the disk, read by the storage itself. */
export async function heldIn(saved: Saved): Promise<Held> {
  const { storage } = windowOver(disk(saved));
  return { notes: carried(await storage.getNotes(ACCOUNT, ENTRY)), password: carried(await storage.getPassword(ACCOUNT, ENTRY)), kept: await storage.getHistory(ACCOUNT, ENTRY) };
}

/** Every value of the entry as text, by its PIN alone: live notes, live password, then the kept values, newest first. */
export async function textsIn(saved: Saved): Promise<{ notes?: string; password?: string; kept: string[] }> {
  const held = await heldIn(saved);
  const open = (raw: string | undefined): Promise<string | undefined> => (raw === undefined ? Promise.resolve(undefined) : withPin(raw));
  const kept = held.kept.flatMap((revision) => Object.values(revision.secrets).map((raw) => carried(raw))).filter((raw) => raw !== undefined);
  return { notes: await open(held.notes), password: await open(held.password), kept: (await Promise.all(kept.map((raw) => withPin(raw)))) };
}

/** Everything ever written to this disk, as one text. */
export function everWritten(on: Disk): string {
  return on.copies.map((copy) => JSON.stringify([[...copy.secrets], [...copy.state]])).join('\n');
}

/** A kept version with these values, as the door hands an opened one to a restore. */
export function asVersion(secrets: Record<string, string | undefined>): Revision {
  return { at: 2, name: 'prod-db', details: credential(), secrets: Object.fromEntries(Object.entries(secrets).map(([field, value]) => [field, stored(value ?? assert.fail('a version needs its value'))])) };
}

/** The same vault on another computer: its own disk and its own device id, so the two change it independently. */
export function onAnotherComputer(saved: Saved): Saved {
  return { secrets: saved.secrets, state: new Map([...saved.state, ['credSshManager.deviceId', 'another-computer']]) };
}
