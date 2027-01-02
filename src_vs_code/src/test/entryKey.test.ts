import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntryKey, EntryKeyForgotten, type Opener } from '../entryKey';
import type { EntryWriter } from '../entryWriter';
import { lockSecret, lockWithEntryKey, readSecret, unlockWithEntryKey, withKeyWraps } from '../secretEnvelope';
import { carried, stored } from '../storedSecret';
import { mergeProfiles } from '../syncMerge';
import { ProtectionConflict, conflictNotice, keepProtectionLosers } from '../syncProtection';
import { ACCOUNT } from './pinWorld';
import {
  AT, Disk, ENTRY, Held, PIN, Saved, Window, add, asVersion, authenticator, credential, disk, enrolledEntry, everWritten, heldIn, onAnotherComputer, openByPin, openByTouch, protectedEntry,
  removeAll, savedByOldVersion, savingWriter, textsIn, touch, typed, windowOver, withPin,
} from './entryKeyWorld';

/**
 * A fingerprint or a security key as one more way to open a PIN-protected entry (#290, epic E1): the format, the
 * commands that change it, the door, and everything that writes into such an entry.
 */

const LAPTOP = authenticator('notebook');
const STICK = authenticator('usbstick');

/** What a step before must have left there. */
function must<T>(value: T | undefined): T {
  return value ?? assert.fail('there is nothing where the test needs something');
}

const lockOf = (raw: string | undefined): { wrap: object; keyWraps?: { id: string }[] } => (JSON.parse(raw ?? '{}') as { lock: never }).lock;
const wrapOf = (raw: string | undefined): string => JSON.stringify(lockOf(raw).wrap);
const idsOf = (raw: string | undefined): string[] => (lockOf(raw).keyWraps ?? []).map((item) => item.id);

const decisionsIn = (saved: Saved): number => windowOver(disk(saved)).storage.getNode(ACCOUNT, ENTRY)?.pinEpoch ?? 0;

/** Both live values carry one header, with exactly these authenticators. */
function assertOneHeader(held: Held, ids: readonly string[]): void {
  assert.deepEqual([idsOf(held.notes), idsOf(held.password)], [ids, ids]);
  assert.equal(wrapOf(held.notes), wrapOf(held.password), 'the live values are under two keys');
}

/** Whatever write a run is stopped after, every value the entry holds opens with the PIN alone, in 1.35.2, to a text it should have. */
async function assertOpensAfterEveryWrite(on: Disk, allowed: { notes: string[]; password: string[]; kept: string[] }): Promise<void> {
  assert.ok(on.copies.length >= 3, 'the run wrote less than it should have');
  for (const [at, copy] of on.copies.entries()) {
    const texts = await textsIn(copy).catch((error: unknown) => assert.fail(`stopped after write ${at + 1}, a value opens with nothing: ${String(error)}`));
    assert.ok(allowed.notes.includes(texts.notes ?? '(none)'), `after write ${at + 1} the notes are ${texts.notes}`);
    assert.ok(allowed.password.includes(texts.password ?? '(none)'), `after write ${at + 1} the password is ${texts.password}`);
    assert.deepEqual(texts.kept.filter((text) => !allowed.kept.includes(text)), [], `after write ${at + 1} a kept version holds something else`);
  }
}

const SAME = { notes: ['a note'], password: ['hunter2'], kept: ['older pw'] };

/** The first moment at which the two live values differ in their header — a run that was stopped half-way. */
async function halfWay(on: Disk): Promise<Saved> {
  for (const copy of on.copies) {
    const held = await heldIn(copy);
    if (JSON.stringify(lockOf(held.notes).keyWraps) !== JSON.stringify(lockOf(held.password).keyWraps)) {
      return copy;
    }
  }
  return assert.fail('no write leaves the entry half-way');
}

// ---- add and remove, interrupted anywhere ----

test('adding an authenticator, stopped after any write, leaves every value open to the PIN alone in 1.35.2; run again it finishes', async () => {
  const on = disk(await protectedEntry());
  await add(windowOver(on), LAPTOP);
  await assertOpensAfterEveryWrite(on, SAME);
  assertOneHeader(await heldIn(on.now()), ['notebook']);

  const stopped = disk(await halfWay(on));
  const w = windowOver(stopped);
  assert.deepEqual(await w.openers.offered(w.storage, ACCOUNT, ENTRY), { kind: 'pin', why: w.openers.PART_WITHOUT }, 'a half-added authenticator was offered');
  await add(w, LAPTOP);
  assertOneHeader(await heldIn(stopped.now()), ['notebook']);
  assert.deepEqual(await textsIn(stopped.now()), { notes: 'a note', password: 'hunter2', kept: ['older pw'] });
});

test('a second authenticator joins the same key, stopped after any write or not, and an item of a later version stays', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  const unknown = { kind: 'something-later', id: 'later', data: 7 };
  const before = await heldIn(on.now());
  for (const slot of ['getNotes', 'getPassword'] as const) {
    const raw = await w.storage[slot](ACCOUNT, ENTRY);
    await w.storage[slot === 'getNotes' ? 'setNotes' : 'setPassword'](ACCOUNT, ENTRY, withKeyWraps(must(raw), [...(lockOf(carried(raw)).keyWraps ?? []), unknown]));
  }
  assert.equal((await w.openers.offered(w.storage, ACCOUNT, ENTRY)).kind, 'authenticators', 'an item of a later version made the entry unusable');

  await add(w, STICK);

  await assertOpensAfterEveryWrite(on, SAME);
  const held = await heldIn(on.now());
  assertOneHeader(held, ['notebook', 'later', 'usbstick']);
  assert.equal(wrapOf(held.password), wrapOf(before.password), 'a second authenticator made a new key, so the first one was lost');
  assert.equal((await openByTouch(windowOver(on), LAPTOP)).kind, 'in');
  assert.equal((await openByTouch(windowOver(on), STICK)).kind, 'in');
});

test('removing the authenticators, stopped after any write, leaves every value open to the PIN alone; at the end nothing carries one and the old key opens nothing', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  const oldKey = must(await w.openers.releasedKey(w.storage, ACCOUNT, ENTRY, 'notebook', LAPTOP.prfSecret));
  const decisions = decisionsIn(on.now());

  await removeAll(w);

  await assertOpensAfterEveryWrite(on, SAME);
  const held = await heldIn(on.now());
  assertOneHeader(held, []);
  assert.ok(![held.notes, held.password].some((raw) => wrapOf(raw) === JSON.stringify(oldKey.header.wrap)), 'a live value is still under the old key');
  assert.ok(![...on.now().secrets.values()].some((value) => value.includes('keyWraps')), 'an authenticator is left in the keychain');
  assert.equal(decisionsIn(on.now()), decisions + 1);
  for (const copy of on.copies.filter((one) => decisionsIn(one) === decisions)) {
    assert.equal(wrapOf((await heldIn(copy)).password), JSON.stringify(oldKey.header.wrap), 'a value left the old key before the removal was counted');
  }
  const stopped = disk(await halfWay(on));
  assert.equal((await windowOver(stopped).openers.offered(windowOver(stopped).storage, ACCOUNT, ENTRY)).kind, 'pin', 'an authenticator is offered after a half-done removal');
  await removeAll(windowOver(stopped));
  assertOneHeader(await heldIn(stopped.now()), []);
});

test('removing the protection and restoring a version, by the touched key and stopped after any write, leave every value readable', async () => {
  const unprotected = disk(await enrolledEntry());
  const a = windowOver(unprotected);
  const key = must(await a.openers.releasedKey(a.storage, ACCOUNT, ENTRY, 'notebook', LAPTOP.prfSecret));
  const result = await a.pin.unprotectEntity(a.storage, ACCOUNT, ENTRY, key);
  await assertOpensAfterEveryWrite({ ...unprotected, copies: [...unprotected.copies, unprotected.now(), unprotected.now()] }, SAME);
  assert.equal(result.foreignKept, 1, 'the version from before the authenticator opens only with the PIN, and that is said');
  assert.equal((await heldIn(unprotected.now())).password, 'hunter2');
  assert.equal(a.storage.getNode(ACCOUNT, ENTRY)?.details?.pinProtected, undefined, 'the entry still claims a PIN');

  const restored = disk(await enrolledEntry());
  const b = windowOver(restored);
  await openByTouch(b, LAPTOP);
  restored.copies.length = 0;
  await b.restore.restoreVersion(b.storage, ACCOUNT, ENTRY, asVersion({ password: 'older pw', notes: 'older note' }), must(b.session.grantedOpener(ACCOUNT, ENTRY)));
  await assertOpensAfterEveryWrite(restored, { notes: ['a note', 'older note'], password: ['hunter2', 'older pw'], kept: ['a note', 'hunter2', 'older pw'] });
  assertOneHeader(await heldIn(restored.now()), ['notebook']);
});

// ---- older versions and kept versions ----

test('a value an older version saved into the entry: the authenticator is not offered, and the PIN opens all of it and is what is remembered', async () => {
  const on = disk(await enrolledEntry());
  await savedByOldVersion(windowOver(on), 'setNotes', 'from 1.35.2');
  const w = windowOver(on);
  assert.deepEqual(await w.openers.offered(w.storage, ACCOUNT, ENTRY), { kind: 'pin', why: w.openers.PART_WITHOUT });

  assert.equal((await openByPin(w)).kind, 'in');

  assert.equal(w.session.grantedOpener(ACCOUNT, ENTRY), PIN);
  const silent = w.gates.silentPinGate(ACCOUNT, ENTRY, 'prod-db');
  assert.equal(await w.admission.openedText(await w.storage.getNotes(ACCOUNT, ENTRY), silent), 'from 1.35.2');
  assert.equal(await w.admission.openedText(await w.storage.getPassword(ACCOUNT, ENTRY), silent), 'hunter2');
  assert.deepEqual(await add(w, STICK), ['label of notebook'], 'the authenticator that has to be added again was not named');
});

test('kept versions from before a new key open with the PIN they were sealed under and never by touch, carry no authenticator, and do not decide what is offered', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  const live = must(await w.storage.getPassword(ACCOUNT, ENTRY));
  // Under the entry's key of today, and under the PIN the entry had long ago.
  await w.writer.writerForNew(w.storage, ACCOUNT, 'scratch', { kind: 'pin', pin: 'the-old-pin' }).setNotes(ACCOUNT, 'scratch', 'under the old PIN');
  const older = must(await w.storage.getNotes(ACCOUNT, 'scratch'));
  await w.storage.recordRevision(ACCOUNT, ENTRY, asVersion({ password: carried(live), notes: carried(older) }));
  assert.deepEqual(idsOf(carried((await heldIn(on.now())).kept[0].secrets.password)), [], 'a kept version carries an authenticator');
  assert.equal((await w.openers.offered(w.storage, ACCOUNT, ENTRY)).kind, 'authenticators', 'a kept version decided what opens the entry');

  await removeAll(w);
  await add(w, LAPTOP); // a new key
  await openByTouch(w, LAPTOP);

  const [version] = (await heldIn(on.now())).kept;
  const asked: string[] = [];
  const opened = await w.history.openRevision(version, { ...AT, ask: () => assert.fail() }, (prompt) => (asked.push(prompt), Promise.resolve(PIN)), 'look at it');
  assert.equal(opened.kind, 'refused', 'two PINs in one version: neither opens all of it');
  assert.equal(asked.length, 1, 'the touched key opened a version from before it');
  const byPin = await w.history.openRevision(asVersion({ password: carried(version.secrets.password) }), { ...AT, ask: () => assert.fail() }, () => Promise.resolve(PIN), 'look at it');
  assert.equal(byPin.kind === 'open' ? byPin.revision.secrets.password : byPin.reason, 'hunter2');
  assert.equal(await withPin(must(carried(version.secrets.notes)), 'the-old-pin'), 'under the old PIN');
  assert.equal((await w.openers.offered(w.storage, ACCOUNT, ENTRY)).kind, 'authenticators');
});

// ---- what is written after a touch ----

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, 'it never happened');
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('after a touch every write goes in under the entry\'s key with the authenticators it has at that moment', async () => {
  const on = disk(await enrolledEntry());
  const a = windowOver(on);
  await openByTouch(a, LAPTOP);
  const writer = await savingWriter(a);
  await add(windowOver(on), STICK); // another window, after this one opened the entry and before it saves
  on.copies.length = 0;

  await writer.setNotes(ACCOUNT, ENTRY, 'a new note');
  await writer.setTotp(ACCOUNT, ENTRY, 'otpauth://totp/x?secret=ABC'); // an empty slot
  await a.storage.replaceHistory(ACCOUNT, ENTRY, () => [asVersion({ password: 'in the clear' })]);
  a.heal.healKeptVersions(a.storage, ACCOUNT, ENTRY, 'prod-db');
  await until(() => a.background.length > 0); // it says so in the status bar, with the work to wait for
  await Promise.all(a.background.map(({ work }) => work));

  const held = await heldIn(on.now());
  assertOneHeader(held, ['notebook', 'usbstick']);
  assert.equal(await withPin(must(held.notes)), 'a new note');
  const totp = must(carried(await a.storage.getTotp(ACCOUNT, ENTRY)));
  assert.equal(await withPin(totp), 'otpauth://totp/x?secret=ABC');
  assert.deepEqual(idsOf(totp), ['notebook', 'usbstick']);
  await Promise.all([a.storage.setNotes(ACCOUNT, ENTRY, undefined), a.storage.deleteTotp(ACCOUNT, ENTRY), a.storage.deletePassword(ACCOUNT, ENTRY)]);
  await writer.setNotes(ACCOUNT, ENTRY, 'into the emptied entry');
  assert.deepEqual(idsOf((await heldIn(on.now())).notes), ['notebook', 'usbstick'], 'the authenticator added last was forgotten');
  const kept = must(carried(held.kept[0].secrets.password));
  assert.equal(await withPin(kept), 'in the clear', 'the kept version was not sealed');
  assert.deepEqual(idsOf(kept), []);
  assert.ok(!everWritten({ ...on, copies: on.copies.slice(0, 2) }).includes('a new note'), 'a value was written in the clear');
});

test('a window that missed a removal, or the end of the protection, writes nothing under the old key — also when no sealed value is left to compare with', async () => {
  const emptied = async (w: Window): Promise<void> => {
    await removeAll(w);
    await w.storage.setNotes(ACCOUNT, ENTRY, undefined);
    await w.storage.deletePassword(ACCOUNT, ENTRY);
  };
  const unprotected = (w: Window): Promise<unknown> => w.pin.unprotectEntity(w.storage, ACCOUNT, ENTRY, PIN);
  // An entry an older version saved into gets a new key with the next authenticator, be it the one it had.
  const rekeyedAndEmptied = async (w: Window): Promise<void> => {
    await savedByOldVersion(w, 'setNotes', 'from an older version');
    await add(w, LAPTOP);
    await w.storage.setNotes(ACCOUNT, ENTRY, undefined);
    await w.storage.deletePassword(ACCOUNT, ENTRY);
  };
  const uses = {
    save: (_a: Window, _key: Opener, writer: EntryWriter) => writer.setNotes(ACCOUNT, ENTRY, 'late'),
    clear: (_a: Window, _key: Opener, writer: EntryWriter) => writer.setSecondRaw(ACCOUNT, ENTRY, undefined),
    attach: (_a: Window, _key: Opener, writer: EntryWriter) => writer.setAttachment(ACCOUNT, ENTRY, 'AAAA'),
    restore: (a: Window, key: Opener) => a.restore.restoreVersion(a.storage, ACCOUNT, ENTRY, asVersion({ notes: 'late' }), key),
    unprotect: (a: Window, key: Opener) => a.pin.unprotectEntity(a.storage, ACCOUNT, ENTRY, key),
  };
  for (const [there, use] of [[removeAll, 'save'], [emptied, 'save'], [unprotected, 'save'], [rekeyedAndEmptied, 'save'], [removeAll, 'clear'], [removeAll, 'attach'], [removeAll, 'restore'], [removeAll, 'unprotect'], [emptied, 'unprotect']] as const) {
    const on = disk(await enrolledEntry());
    const a = windowOver(on);
    await openByTouch(a, LAPTOP);
    const writer = await savingWriter(a);
    const key = must(a.session.grantedOpener(ACCOUNT, ENTRY));
    await there(windowOver(on));
    const before = JSON.stringify([...on.now().secrets, ...on.now().state]);

    await assert.rejects(
      uses[use](a, key, writer),
      /was changed — in another window or by a sync/,
      `${there.name}, then ${use}`,
    );

    assert.equal(JSON.stringify([...on.now().secrets, ...on.now().state]), before, `${there.name}, then ${use}: something was stored`);
    assert.equal(a.session.grantedOpener(ACCOUNT, ENTRY), undefined, 'the old key is still remembered');
  }
});

test('a save and a restore prepared under the PIN are refused, and switch nothing off, when another window adds an authenticator first', async () => {
  for (const restores of [false, true]) {
    const on = disk(await protectedEntry());
    const a = windowOver(on);
    await openByPin(a);
    const writer = await savingWriter(a);
    await add(windowOver(on), LAPTOP);
    const before = JSON.stringify([...on.now().secrets]);

    await assert.rejects(
      restores ? a.restore.restoreVersion(a.storage, ACCOUNT, ENTRY, asVersion({ notes: 'late' }), PIN) : writer.setNotes(ACCOUNT, ENTRY, 'late'),
      /was changed — in another window or by a sync/,
    );

    assert.equal(JSON.stringify([...on.now().secrets]), before);
    assert.equal(a.session.grantedOpener(ACCOUNT, ENTRY), undefined, 'the next try would not ask');
  }
});

test('what the person opened the entry with meanwhile is not forgotten when the opener that was looked at turns out to be old', async () => {
  const on = disk(await enrolledEntry());
  const looks: Record<string, (w: Window, old: Opener) => Promise<unknown>> = {
    'before a door': (w) => w.header.dropStaleKey(w.storage, ACCOUNT, ENTRY),
    'before a write': (w, old) => assert.rejects(w.header.stillOpenedBy(w.storage, ACCOUNT, ENTRY, old), /locked again/),
  };
  for (const [name, look] of Object.entries(looks)) {
    const there = disk(on.now());
    const a = windowOver(there);
    await openByTouch(a, LAPTOP);
    const old = must(a.session.grantedOpener(ACCOUNT, ENTRY));
    await removeAll(windowOver(there));

    const looked = look(a, old); // it reads the values now, and meanwhile:
    a.session.forgetAllPins();
    a.session.grantPin(ACCOUNT, ENTRY, PIN, a.session.pinEpoch());
    await looked;

    assert.equal(a.session.grantedOpener(ACCOUNT, ENTRY), PIN, `${name}: the newer opening was forgotten`);
  }
});

test('taking the protection off with the key counts a kept version from before the key, also when no live value is left', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  await openByTouch(w, LAPTOP);
  const key = must(w.session.grantedOpener(ACCOUNT, ENTRY));
  await Promise.all([w.storage.setNotes(ACCOUNT, ENTRY, undefined), w.storage.deletePassword(ACCOUNT, ENTRY)]);

  const result = await w.pin.unprotectEntity(w.storage, ACCOUNT, ENTRY, key);

  assert.equal(result.foreignKept, 1);
  assert.equal((await textsIn(on.now())).kept[0], 'older pw', 'the kept version no longer opens with its PIN');
});

// ---- two windows ----

/** The same right after `w` has kept what the entry was: a save, whose first step that is, goes on with its values. */
function onceKept(w: Window, other: () => Promise<unknown>): void {
  const record = w.storage.recordRevision.bind(w.storage);
  w.storage.recordRevision = async (...given) => {
    await record(...given);
    await other();
  };
}

/** Everything the entry is now, but for its kept versions. */
async function standing(on: Disk): Promise<string> {
  const { notes, password } = await heldIn(on.now());
  const { updatedAt: _when, ...node } = must(windowOver(disk(on.now())).storage.getNode(ACCOUNT, ENTRY));
  return JSON.stringify({ notes, password, node });
}

test('an Edit that clears values deletes none and leaves the entry as it is when the vault locks, or another window changes the protection, before it writes', async () => {
  const there: Record<string, (w: Window, on: Disk) => Promise<unknown>> = {
    'a lock': (w) => Promise.resolve(w.session.forgetAllPins()),
    'the authenticator removed': (_w, on) => removeAll(windowOver(on)),
    'the protection removed': async (_w, on) => {
      const other = windowOver(on);
      await other.pin.unprotectEntity(other.storage, ACCOUNT, ENTRY, PIN);
      await other.storage.updateDetailsFields(ACCOUNT, ENTRY, { pinProtected: undefined });
    },
  };
  const edit = async (w: Window, whileSaving: () => void): Promise<void> => {
    await openByTouch(w, LAPTOP);
    w.form.answer = ({ initial }) => {
      whileSaving();
      return { details: { ...must(initial), name: 'renamed' }, clearPassword: true, newNotes: undefined, dependsOnColors: [] } as never;
    };
    await w.edit.editNode(ACCOUNT, must(w.storage.getNode(ACCOUNT, ENTRY)), w.storage, () => undefined);
  };
  const undisturbed = disk(await enrolledEntry());
  await edit(windowOver(undisturbed), () => undefined);
  const saved = JSON.parse(await standing(undisturbed)) as { notes?: string; password?: string; node: { name: string } };
  assert.deepEqual([saved.notes, saved.password, saved.node.name], [undefined, undefined, 'renamed'], 'the save itself does not work');

  for (const [name, happens] of Object.entries(there)) {
    for (const [moment, at] of [['before its first write', meanwhile], ['once the old version is kept', onceKept]] as const) {
      const on = disk(await enrolledEntry());
      const w = windowOver(on);
      let expected = '';
      const kept = (await heldIn(on.now())).kept.length;

      await edit(w, () => at(w, async () => {
        await happens(w, on);
        expected = await standing(on);
      }));

      assert.equal(await standing(on), expected, `${name}, ${moment}: the save changed the entry`);
      assert.match(w.said(), /Saving .*prod-db.* stopped part-way: .*(locked again|was changed)/, `${name}, ${moment}: nothing was said`);
      assert.equal((await heldIn(on.now())).kept.length, kept + (at === onceKept ? 1 : 0), `${name}, ${moment}: a refused save kept a version`);
    }
  }
});

/** Run `other` right before `w` takes the write lease for the first time: after it prepared, before it writes. */
function meanwhile(w: Window, other: () => Promise<void>): void {
  const run = w.storage.writes.run.bind(w.storage.writes);
  let first = true;
  w.storage.writes.run = async (work) => {
    if (first) {
      first = false;
      await other();
    }
    return run(work);
  };
}

test('a value another window saves while a run prepares is not lost: add, remove, remove the protection, restore', async () => {
  const runs: Record<string, (w: Window) => Promise<unknown>> = {
    add: async (w) => w.openers.addAuthenticator(w.storage, await typed(w), STICK),
    remove: async (w) => w.openers.removeAuthenticators(w.storage, await typed(w)),
    'remove the protection': (w) => w.pin.unprotectEntity(w.storage, ACCOUNT, ENTRY, PIN),
    restore: (w) => w.restore.restoreVersion(w.storage, ACCOUNT, ENTRY, asVersion({ password: 'older pw', notes: 'older note' }), PIN),
  };
  await Promise.all(Object.entries(runs).map(async ([name, run]) => {
    const on = disk(await enrolledEntry());
    const w = windowOver(on);
    const other = windowOver(on);
    meanwhile(w, () => savedByOldVersion(other, 'setNotes', 'saved meanwhile'));

    await run(w);

    const texts = await textsIn(on.now());
    assert.ok([texts.notes, ...texts.kept].includes('saved meanwhile'), `${name}: what the other window saved is gone`);
    const held = await heldIn(on.now());
    assert.equal(name === 'remove' ? wrapOf(held.notes) : '', name === 'remove' ? wrapOf(held.password) : '', 'a value is left under another key');
  }));
});

// ---- the door ----

test('a touch opens during the wait after wrong PINs, counts nothing and ends the wait; it opens the one entry that was asked for', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  await w.storage.addNode(ACCOUNT, { id: 'e2', name: 'not-mine', type: 'entity', parentId: null, details: credential('e2') });
  await w.storage.setPassword(ACCOUNT, 'e2', stored(must((await heldIn(on.now())).password))); // the same authenticator, another entry
  for (let i = 0; i < 5; i += 1) {
    w.attempts.noteWrong(ACCOUNT, ENTRY, Date.now());
  }
  assert.equal((await openByPin(w)).kind, 'refused', 'the PIN is not taken during the wait');

  assert.match(JSON.stringify(await openByTouch(w, STICK)), /"refused".*does not open this entry/, 'an authenticator the entry does not have');
  assert.ok(w.attempts.cooldownMs(ACCOUNT, ENTRY, Date.now()) > 0, 'a touch of another key ended the wait');
  assert.equal((await openByTouch(w, LAPTOP)).kind, 'in');

  assert.equal(w.attempts.cooldownMs(ACCOUNT, ENTRY, Date.now()), 0);
  assert.equal(typeof w.session.grantedOpener(ACCOUNT, ENTRY), 'object');
  assert.equal(w.session.grantedOpener(ACCOUNT, 'e2'), undefined, 'one touch opened a second entry');
});

test('a lock while the authenticator is asked opens nothing and remembers nothing; a lock later zeroes the key, and nothing can be sealed under the zeroes', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);

  const locked = await w.admission.admit(w.storage, ACCOUNT, ENTRY, touch(w, LAPTOP, ENTRY, () => w.session.forgetAllPins()));
  assert.equal(locked.kind, 'refused');
  assert.equal(w.session.grantedOpener(ACCOUNT, ENTRY), undefined);

  // The PIN has opened the entry, and its key is being made from it: about a second.
  const getPassword = w.storage.getPassword.bind(w.storage);
  w.storage.getPassword = (...given) => {
    (typeof w.session.grantedOpener(ACCOUNT, ENTRY) === 'string' ? w.session.forgetAllPins : (): void => undefined)();
    return getPassword(...given);
  };
  assert.match(JSON.stringify(await openByPin(w)), /"refused".*vaults were locked/, 'the door said it is open after a lock');
  const reported: string[] = [];
  const words = { waited: 'this form', nothing: 'Nothing was saved.', again: 'Again.', purpose: 'save it' };
  assert.equal(await w.sealing.pinAtWrite(w.storage, { ...AT, ask: () => Promise.resolve(PIN) }, words, (reason) => reported.push(reason)), undefined);
  assert.match(reported.join(), /vaults were locked/, 'a save was dropped after a lock and nothing was said');
  w.storage.getPassword = getPassword;
  // The door itself sees that another window forgot everything, and then asks: that is no lock during the question.
  let looks = 0;
  const looking = w.session.lookBeforeGrants(() => ((looks += 1) === 1 ? w.session.forgetAllPins() : undefined));
  assert.equal((await openByPin(w)).kind, 'in', 'the right PIN was refused for what came before it was asked');
  looking.dispose();
  w.session.forgetAllPins();

  await openByTouch(w, LAPTOP);
  const key = w.session.grantedOpener(ACCOUNT, ENTRY);
  const writer = await savingWriter(w);
  w.session.forgetAllPins();
  assert.throws(() => (typeof key === 'object' ? key.text() : ''), /locked again/);
  await assert.rejects(writer.setNotes(ACCOUNT, ENTRY, 'after the lock'), /locked again/);

  const during = await typed(w);
  w.session.forgetAllPins();
  on.copies.length = 0;
  assert.equal((await w.openers.addAuthenticator(w.storage, during, STICK)).kind, 'interrupted');
  assert.equal((await w.openers.checkTypedPin(w.storage, AT, PIN, w.session.pinEpoch() - 1)).kind, 'interrupted', 'a ceremony would follow a lock');
  const waiting = await typed(w);
  await removeAll(windowOver(on));
  on.copies.length = 0;
  assert.match(JSON.stringify(await w.openers.addAuthenticator(w.storage, waiting, LAPTOP)), /"refused".*changed in another window/);
  assert.equal(on.copies.length, 0, 'an authenticator was added after the lock, or after another window took all of them away');
});

test('a removal of the protection that a lock overtook opens nothing: no wrong PIN is counted, and nothing is changed', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  const since = w.session.pinEpoch();
  w.session.forgetAllPins();
  const writes = on.copies.length;
  for (let i = 1; i < w.attempts.FREE_TRIES; i += 1) {
    w.attempts.noteWrong(ACCOUNT, ENTRY, Date.now());
  }
  await assert.rejects(w.pin.unprotectEntity(w.storage, ACCOUNT, ENTRY, 'not the pin', { since }), /locked/);
  assert.equal(on.copies.length, writes);
  assert.equal(w.attempts.cooldownMs(ACCOUNT, ENTRY, Date.now()), 0, 'a wrong PIN was counted');

  // By a touch, and a key this window does not remember, so the lock does not reach the key itself.
  const key = must(await w.openers.releasedKey(w.storage, ACCOUNT, ENTRY, LAPTOP.credentialId, LAPTOP.prfSecret));
  const getPassword = w.storage.getPassword.bind(w.storage);
  for (const lockAt of [1, 2, 3, 4]) {
    let reads = 0;
    w.storage.getPassword = async (...given) => {
      reads += 1;
      const value = await getPassword(...given);
      (reads === lockAt ? w.session.forgetAllPins : (): void => undefined)();
      return value;
    };
    await assert.rejects(w.pin.unprotectEntity(w.storage, ACCOUNT, ENTRY, key, { since: w.session.pinEpoch() }), /locked/, `a lock during reading ${lockAt}`);
    assert.equal(on.copies.length, writes, `written although the lock came during reading ${lockAt}`);
  }
});

test('a value that is being opened with the key when the vault locks is not handed out after the lock', async () => {
  const wrap = lockOf(await lockSecret('any', ACCOUNT, '2468')).wrap as never;
  const key = new EntryKey(Buffer.alloc(32, 7), { wrap }, 0);
  const read = readSecret(stored(await lockWithEntryKey('hunter2', key)));
  assert.ok(read.kind === 'locked');
  assert.equal(await unlockWithEntryKey(read.envelope, key), 'hunter2', 'precondition: the key opens it');

  const opening = unlockWithEntryKey(read.envelope, key);
  key.forget();

  await assert.rejects(opening, EntryKeyForgotten);
});

test('a lock after a save, a restore or a removal was prepared with the key stops it; one in the middle of the writing leaves one header', async () => {
  const version = asVersion({ notes: 'late', password: 'late too' });
  const uses: Record<string, (w: Window, key: Opener) => Promise<unknown>> = {
    save: async (w) => (await savingWriter(w)).setNotes(ACCOUNT, ENTRY, 'late'),
    restore: (w, key) => w.restore.restoreVersion(w.storage, ACCOUNT, ENTRY, version, key),
    unprotect: (w, key) => w.pin.unprotectEntity(w.storage, ACCOUNT, ENTRY, key),
  };
  const opened = async (): Promise<{ on: Disk; w: Window; key: Opener }> => {
    const on = disk(await enrolledEntry());
    const w = windowOver(on);
    await openByTouch(w, LAPTOP);
    return { on, w, key: must(w.session.grantedOpener(ACCOUNT, ENTRY)) };
  };
  for (const [name, use] of Object.entries(uses)) {
    const { on, w, key } = await opened();
    meanwhile(w, () => Promise.resolve(w.session.forgetAllPins()));
    on.copies.length = 0;
    await assert.rejects(use(w, key), /locked again/, name);
    assert.equal(on.copies.length, 0, `${name}: something was stored after the lock`);
  }

  // A restore reads the entry three times before its first write: whose key it is, what to change, what to record.
  for (const lockAt of [1, 2, 3]) {
    const { on, w, key } = await opened();
    const getPassword = w.storage.getPassword.bind(w.storage);
    let reads = 0;
    w.storage.getPassword = async (...given) => {
      reads += 1;
      const value = await getPassword(...given);
      (reads === lockAt ? w.session.forgetAllPins : (): void => undefined)();
      return value;
    };
    on.copies.length = 0;
    await assert.rejects(uses.restore(w, key), /locked again/, `a lock during reading ${lockAt}`);
    assert.equal(on.copies.length, 0, `a restore was written although the lock came during reading ${lockAt}`);
  }

  const { on, w, key } = await opened();
  await add(windowOver(on), STICK);
  const setNotes = w.storage.setNotes.bind(w.storage);
  w.storage.setNotes = (...given) => {
    w.session.forgetAllPins();
    return setNotes(...given);
  };
  await w.restore.restoreVersion(w.storage, ACCOUNT, ENTRY, version, key);
  assertOneHeader(await heldIn(on.now()), [LAPTOP.credentialId, STICK.credentialId]);
});

test('the typed PIN is a guess that is counted, and an entry it does not open whole is refused by name', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  const wrong = await w.openers.checkTypedPin(w.storage, AT, 'nope', w.session.pinEpoch());
  assert.equal(wrong.kind, 'wrong');
  for (let i = 0; i < 4; i += 1) {
    w.attempts.noteWrong(ACCOUNT, ENTRY, Date.now());
  }
  assert.equal((await w.openers.checkTypedPin(w.storage, AT, PIN, 0)).kind, 'cooling', 'the wrong PIN was not counted');
  w.attempts.forgetAllAttempts();

  await w.writer.writerForNew(w.storage, ACCOUNT, 'scratch', { kind: 'pin', pin: 'another' }).setNotes(ACCOUNT, 'scratch', 'x');
  await w.storage.setPassword(ACCOUNT, ENTRY, must(await w.storage.getNotes(ACCOUNT, 'scratch')));
  const two = await w.openers.checkTypedPin(w.storage, AT, PIN, w.session.pinEpoch());
  assert.match(two.kind === 'refused' ? two.reason : two.kind, /does not open every value of "prod-db": password went under another PIN/);
});

test('an authenticator opens only beside the PIN wrap it was added to: one of another entry, or a replaced wrap, opens nothing', async () => {
  const other = disk(await protectedEntry());
  await add(windowOver(other), LAPTOP);
  const theirs = await heldIn(other.now());
  const forgeries: Record<string, (raw: string) => string> = {
    'the wrap of another entry': (raw) => JSON.stringify({ v: 1, lock: { ...lockOf(raw), wrap: lockOf(theirs.password).wrap } }),
    'the value and authenticator of another entry': (raw) => JSON.stringify({ v: 1, lock: { ...lockOf(theirs.password), wrap: lockOf(raw).wrap } }),
  };
  for (const [name, forged] of Object.entries(forgeries)) {
    const w = windowOver(disk(await enrolledEntry()));
    for (const slot of ['Notes', 'Password'] as const) {
      await w.storage[`set${slot}`](ACCOUNT, ENTRY, stored(forged(must(carried(await w.storage[`get${slot}`](ACCOUNT, ENTRY))))));
    }
    assert.equal((await openByTouch(w, LAPTOP)).kind, 'refused', name);
  }
});

test('an authenticator belongs to one entry: the whole values of another entry with the same PIN and authenticator open here by the PIN alone, and adding one gives the entry a key of its own', async () => {
  const saved = await enrolledEntry();
  const w = windowOver(disk(saved));
  const own = await heldIn(saved);
  const wrap = wrapOf(own.password);
  await w.storage.addNode(ACCOUNT, { id: 'e2', name: 'other-db', type: 'entity', parentId: null, details: { ...credential('e2'), pinProtected: true } });
  for (const slot of ['Notes', 'Password'] as const) {
    await w.storage[`set${slot}`](ACCOUNT, 'e2', await w.storage[`get${slot}`](ACCOUNT, ENTRY));
  }
  assert.equal((await w.admission.admit(w.storage, ACCOUNT, 'e2', touch(w, LAPTOP, 'e2'))).kind, 'refused', 'a touch for one entry opened the values of another');

  const at = { accountId: ACCOUNT, entityId: 'e2', entryName: 'other-db' };
  const checked = await w.openers.checkTypedPin(w.storage, at, PIN, w.session.pinEpoch());
  const done = await w.openers.addAuthenticator(w.storage, checked.kind === 'checked' ? checked.typed : assert.fail(checked.reason), STICK);
  assert.deepEqual(done, { kind: 'done', dropped: [LAPTOP.label] }, 'the authenticator of the other entry is named, to be added again');
  const now = must(carried(await w.storage.getPassword(ACCOUNT, 'e2')));
  assert.deepEqual([idsOf(now), wrapOf(now) === wrap, await withPin(now)], [[STICK.credentialId], false, 'hunter2']);
  w.session.forgetPin(ACCOUNT, 'e2');
  assert.equal((await w.admission.admit(w.storage, ACCOUNT, 'e2', touch(w, STICK, 'e2'))).kind, 'in');
  assert.equal((await openByTouch(w, LAPTOP)).kind, 'in', 'the entry it was added to still opens');
});

test('an authenticator whose stored item was changed or is damaged is not kept in silence: the next one gets a new key, and it is named to be added again', async () => {
  const changes: Record<string, object> = { 'another label': { label: 'renamed' }, 'another ciphertext': { data: 'AAAA' }, 'no tag': { tag: undefined }, 'one more field': { added: true }, 'a kind of a later version': { kind: 'later', label: 'from later' } };
  for (const [name, change] of Object.entries(changes)) {
    const w = windowOver(disk(await enrolledEntry()));
    const before = wrapOf(carried(await w.storage.getPassword(ACCOUNT, ENTRY)));
    for (const slot of ['Notes', 'Password'] as const) {
      const lock = lockOf(carried(await w.storage[`get${slot}`](ACCOUNT, ENTRY)));
      const [item] = must(lock.keyWraps);
      await w.storage[`set${slot}`](ACCOUNT, ENTRY, stored(JSON.stringify({ v: 1, lock: { ...lock, keyWraps: [{ ...item, ...change }] } })));
    }
    assert.deepEqual(await add(w, STICK), ['label' in change ? change.label : LAPTOP.label], name);
    const now = must(carried(await w.storage.getPassword(ACCOUNT, ENTRY)));
    assert.deepEqual([idsOf(now), wrapOf(now) === before, await withPin(now)], [[STICK.credentialId], false, 'hunter2'], name);
  }
});

test('an authenticator that released less than a whole secret is not added, and opens nothing', async () => {
  const on = disk(await enrolledEntry());
  const w = windowOver(on);
  on.copies.length = 0;
  for (const prfSecret of [Buffer.alloc(0), LAPTOP.prfSecret.subarray(0, 31)]) {
    await assert.rejects(add(w, { ...STICK, prfSecret }), /did not release/);
    assert.equal(await w.openers.releasedKey(w.storage, ACCOUNT, ENTRY, LAPTOP.credentialId, prfSecret), undefined);
  }
  assert.equal(on.copies.length, 0);
});

// ---- sync ----

test('two computers change the entry at once, whichever syncs first: the notes and the password of both are live or a kept version afterwards, and open with the PIN', async () => {
  const edit = async (w: Window, text: string): Promise<void> => {
    await openByPin(w);
    await (await savingWriter(w)).setNotes(ACCOUNT, ENTRY, text);
    await w.storage.updateNodeFields(ACCOUNT, ENTRY, {});
  };
  const pairs: Record<string, [Promise<Saved>, (w: Window) => Promise<unknown>, (w: Window) => Promise<unknown>]> = {
    'remove against an edit': [enrolledEntry(), removeAll, (w) => edit(w, 'edited there')],
    'add against an edit': [protectedEntry(), (w) => add(w, LAPTOP), (w) => edit(w, 'edited there')],
    'two adds': [protectedEntry(), (w) => add(w, LAPTOP), (w) => add(w, STICK)],
  };
  for (const [name, [start, here, there]] of Object.entries(pairs)) {
    const a = disk(await start);
    const b = disk(onAnotherComputer(await start));
    await here(windowOver(a));
    await there(windowOver(b));
    const sides = [await heldIn(a.now()), await heldIn(b.now())];
    for (const [first, second] of [[a, b], [b, a]]) {
      const one = disk(first.now());
      const two = disk(second.now());
      await synced(one, two); // `one` takes what `two` uploaded, then `two` takes the result
      await synced(two, one);

      const everywhere = [await textsIn(one.now()), await textsIn(two.now())].flatMap((texts) => [texts.notes, texts.password, ...texts.kept]);
      for (const side of sides) {
        assert.ok(everywhere.includes(await withPin(must(side.notes))), `${name}: the notes of one computer are gone`);
        assert.ok(everywhere.includes(await withPin(must(side.password))), `${name}: the password of one computer is gone`);
      }
    }
  }
});

test('an upload taken in the middle of an add or a removal does not stay on another computer once the finished entry is uploaded', async () => {
  const runs: [Promise<Saved>, (w: Window) => Promise<unknown>, string[]][] = [
    [enrolledEntry(), removeAll, []],
    [protectedEntry(), (w) => add(w, LAPTOP), ['notebook']],
  ];
  for (const [start, run, ids] of runs) {
    const here = disk(await start);
    await run(windowOver(here));
    for (const [at, copy] of here.copies.entries()) {
      const there = disk(onAnotherComputer(await start));
      await synced(there, disk(copy));
      await synced(there, here);
      assert.deepEqual([idsOf((await heldIn(there.now())).notes), idsOf((await heldIn(there.now())).password)], [ids, ids], `uploaded after write ${at + 1}`);
    }
  }
});

test('a cleared value that a sync brings back has the authenticators of the entry as it is now, never those that were removed', async () => {
  for (const [change, ids] of [[removeAll, []], [() => Promise.resolve(), ['notebook']]] as const) {
    const here = disk(await enrolledEntry());
    const w = windowOver(here);
    await w.storage.updateNodeFields(ACCOUNT, ENTRY, {});
    await w.storage.deletePassword(ACCOUNT, ENTRY);
    await change(w);
    await synced(here, disk(onAnotherComputer(await enrolledEntry())));
    const { password } = await heldIn(here.now());
    assert.equal(await withPin(must(password)), 'hunter2');
    assert.deepEqual(idsOf(password), ids);
  }
});

test('a side that lost with its authenticator is kept once, however often the apply fails', async () => {
  const mine = disk(await enrolledEntry());
  const theirs = disk(onAnotherComputer(await enrolledEntry()));
  for (const [on, text] of [[mine, 'mine'], [theirs, 'theirs']] as const) {
    const w = windowOver(on);
    await openByPin(w);
    await (await savingWriter(w)).setNotes(ACCOUNT, ENTRY, text);
    await w.storage.updateNodeFields(ACCOUNT, ENTRY, (node) => ({ ...node, updatedAt: text === 'mine' ? 1 : 2 }));
  }
  const w = windowOver(mine);
  const [local, remote] = [await w.storage.getSnapshot(ACCOUNT), await windowOver(theirs).storage.getSnapshot(ACCOUNT)];
  const { merged } = mergeProfiles(local, remote, Date.now());
  for (const failed of [1, 2]) {
    assert.equal((await keepProtectionLosers(w.storage, ACCOUNT, local, remote, merged, failed)).length, 1);
  }
  assert.deepEqual([...(await textsIn(mine.now())).kept].sort(), ['hunter2', 'mine', 'older pw']);
});

test('where a fingerprint was removed and another computer\'s later edit brings it back, that computer is told so by name, whichever syncs first', async () => {
  const removed = disk(await enrolledEntry());
  await removeAll(windowOver(removed));
  const another = disk(removed.now());
  await add(windowOver(another), STICK);
  const edited = disk(onAnotherComputer(await enrolledEntry()));
  const w = windowOver(edited);
  await openByPin(w);
  await (await savingWriter(w)).setNotes(ACCOUNT, ENTRY, 'edited there');
  await w.storage.updateNodeFields(ACCOUNT, ENTRY, (node) => ({ ...node, updatedAt: Date.now() + 60_000 }));

  for (const [computer, editedFirst] of [[removed, false], [removed, true], [another, false]] as const) { // `another`: the person added a different key after the removal
    const [here, there] = [disk(computer.now()), disk(edited.now())];
    if (editedFirst) {
      await synced(there, here);
    }
    const said = await synced(here, there);
    assert.deepEqual(idsOf((await heldIn(here.now())).notes), ['notebook'], 'the fingerprint did not come back, so there is nothing to say');
    assert.deepEqual(said.map(({ won }) => won), ['authenticator-back'], `the edited computer synced first: ${editedFirst}`);
    assert.match(conflictNotice(said[0]), /prod-db.* has a fingerprint or a security key again.*Run Remove Fingerprints and Security Keys/);
  }
});

/** One sync on `mine` with `theirs` as the uploaded copy, as `syncManager` runs it: the losers recorded, then the merge applied. */
async function synced(mine: Disk, theirs: Disk): Promise<ProtectionConflict[]> {
  const w = windowOver(mine);
  const local = await w.storage.getSnapshot(ACCOUNT);
  const remote = await windowOver(theirs).storage.getSnapshot(ACCOUNT);
  const { merged } = mergeProfiles(local, remote, Date.now());
  const said = await keepProtectionLosers(w.storage, ACCOUNT, local, remote, merged);
  await w.storage.applySnapshot(ACCOUNT, merged);
  assert.ok(!JSON.stringify((await heldIn(mine.now())).kept).includes('keyWraps'), 'the side that lost was kept with its authenticator');
  return said;
}

// ---- the PIN ----

test('the PIN is in nothing that is stored, uploaded, exported or said, and an open entry with an authenticator is remembered by its key instead', async () => {
  const first = await protectedEntry();
  const again = disk(first);
  const v = windowOver(again);
  await v.pin.protectEntity(v.storage, ACCOUNT, ENTRY, PIN);
  await openByPin(v);
  await add(v, LAPTOP);
  assert.equal(typeof v.session.grantedOpener(ACCOUNT, ENTRY), 'object', 'the PIN is still remembered after the entry got a key of its own');
  v.session.forgetPin(ACCOUNT, ENTRY);
  await openByPin(v);
  assert.equal(typeof v.session.grantedOpener(ACCOUNT, ENTRY), 'object', 'the PIN is remembered for an entry that has a key of its own');
  await (await savingWriter(v)).setNotes(ACCOUNT, ENTRY, 'edited');
  const uploaded = await v.storage.getSnapshot(ACCOUNT);
  await v.storage.applySnapshot(ACCOUNT, uploaded);
  await removeAll(v);
  const said = [v.said(), JSON.stringify(uploaded), JSON.stringify(await v.storage.exportBundle(ACCOUNT))];
  const everything = [everWritten({ ...again, copies: [first, ...again.copies] }), ...said].join('\n');
  assert.ok(everything.includes('keyWraps') && everything.includes('"lock'), 'the scan reads what was written');
  for (const form of [PIN, Buffer.from(PIN).toString('base64').replace(/=+$/, ''), Buffer.from(PIN).toString('hex')]) {
    assert.ok(!everything.includes(form), 'the PIN was written somewhere');
  }
});
